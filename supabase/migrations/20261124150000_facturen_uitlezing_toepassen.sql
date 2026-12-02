-- Handmatig toegevoegde facturen automatisch laten uitlezen (n8n + GPT-4o).
-- n8n leest het bestand uit en roept deze functie aan. De functie vult de al bestaande (lege) factuur
-- ALLEEN waar een veld nog leeg is, zodat wat de beoordelaar al zelf heeft ingevuld blijft staan.
-- Daarna dezelfde aanvullingen als bij mail-facturen: crediteur-match, betalingsconditie/-wijze,
-- rapportagedatum, factuurregels, btw-regels en controles.
--
-- (Dit bestand bevat de eindversie; in Supabase is dit als twee migraties toegepast:
-- facturen_uitlezing_toepassen en facturen_uitlezing_toepassen_fout.)
-- uitgelezen_met doorloopt bij een upload: 'handmatig' (net toegevoegd) → 'bezig' (n8n heeft hem opgepakt)
-- → 'gpt-4o' (voorgevuld) of 'handmatig_mislukt' (uitlezen mislukt; zelf invullen).

create or replace function facturen.uitlezing_toepassen(
  p_factuur uuid,
  p_data jsonb,
  p_regels jsonb,
  p_controles jsonb
)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  f facturen.facturen;
  v_btw text;
  v_iban text;
  v_cred facturen.crediteuren;
  v_dagen text;
begin
  select * into f from facturen.facturen where id = p_factuur for update;
  if not found then
    raise exception 'Factuur % bestaat niet', p_factuur;
  end if;
  if f.status <> 'te_controleren' then
    return 'overgeslagen: status is ' || f.status::text;
  end if;

  -- Uitlezen mislukt (n8n meldt een fout): markeren zodat de beoordelaar het zelf invult, niet opnieuw proberen.
  if p_data ? 'fout' then
    update facturen.facturen set uitgelezen_met = 'handmatig_mislukt' where id = f.id;
    delete from facturen.controles where factuur_id = f.id;
    insert into facturen.controles (factuur_id, naam, ok, detail)
    values (f.id, 'Automatisch uitlezen', false, left(p_data->>'fout', 300));
    return 'mislukt: ' || left(p_data->>'fout', 300);
  end if;

  begin
  -- 1. Alleen lege velden vullen ---------------------------------------------------------
  f.leverancier_naam := coalesce(nullif(f.leverancier_naam, ''), nullif(p_data->>'leverancier_naam', ''));
  f.leverancier_btw  := coalesce(nullif(f.leverancier_btw, ''),  nullif(p_data->>'leverancier_btw', ''));
  f.leverancier_kvk  := coalesce(nullif(f.leverancier_kvk, ''),  nullif(p_data->>'leverancier_kvk', ''));
  f.leverancier_iban := coalesce(nullif(f.leverancier_iban, ''), nullif(p_data->>'leverancier_iban', ''));
  f.factuurnummer    := coalesce(nullif(f.factuurnummer, ''),    nullif(p_data->>'factuurnummer', ''));
  f.factuurdatum     := coalesce(f.factuurdatum, nullif(p_data->>'factuurdatum', '')::date);
  f.vervaldatum      := coalesce(f.vervaldatum,  nullif(p_data->>'vervaldatum', '')::date);
  f.totaal_excl      := coalesce(f.totaal_excl,  nullif(p_data->>'totaal_excl', '')::numeric);
  f.totaal_btw       := coalesce(f.totaal_btw,   nullif(p_data->>'totaal_btw', '')::numeric);
  f.totaal_incl      := coalesce(f.totaal_incl,  nullif(p_data->>'totaal_incl', '')::numeric);
  f.omschrijving     := coalesce(nullif(f.omschrijving, ''),     nullif(p_data->>'omschrijving', ''));
  f.pakbonnummer     := coalesce(nullif(f.pakbonnummer, ''),     nullif(p_data->>'pakbonnummer', ''));
  f.inkoopordernummer := coalesce(nullif(f.inkoopordernummer, ''), nullif(p_data->>'inkoopordernummer', ''));
  f.betalingsconditie := coalesce(nullif(f.betalingsconditie, ''), nullif(p_data->>'betalingsconditie', ''));
  -- valuta en creditnota hebben een standaardwaarde: alleen overnemen als ze nog op de standaard staan
  if coalesce(f.valuta, 'EUR') = 'EUR' and coalesce(p_data->>'valuta', '') <> '' then
    f.valuta := p_data->>'valuta';
  end if;
  if f.is_creditnota = false and (p_data->>'is_creditnota')::boolean is true then
    f.is_creditnota := true;
  end if;
  f.zekerheid := nullif(p_data->>'zekerheid', '')::numeric;
  f.ai_ruw := p_data->'ai_ruw';
  f.uitgelezen_met := coalesce(nullif(p_data->>'uitgelezen_met', ''), 'gpt-4o');
  if f.rapportagedatum is null then f.rapportagedatum := f.factuurdatum; end if;

  -- 2. Crediteur (btw-nummer → IBAN → exacte naam), conditie en wijze --------------------
  v_btw  := upper(regexp_replace(coalesce(f.leverancier_btw, ''), '[^A-Za-z0-9]', '', 'g'));
  v_iban := upper(regexp_replace(coalesce(f.leverancier_iban, ''), '\s', '', 'g'));

  if f.bc_crediteur_nr is null and f.bc_bedrijf is not null then
    if v_btw <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = f.bc_bedrijf
        and upper(regexp_replace(coalesce(c.btw_nummer, ''), '[^A-Za-z0-9]', '', 'g')) = v_btw
      order by c.geblokkeerd nulls first limit 1;
    end if;
    if v_cred.bc_nr is null and v_iban <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = f.bc_bedrijf
        and upper(regexp_replace(coalesce(c.iban, ''), '\s', '', 'g')) = v_iban
      order by c.geblokkeerd nulls first limit 1;
    end if;
    if v_cred.bc_nr is null and coalesce(f.leverancier_naam, '') <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = f.bc_bedrijf and lower(c.naam) = lower(f.leverancier_naam)
      order by c.geblokkeerd nulls first limit 1;
    end if;
    f.bc_crediteur_nr := v_cred.bc_nr;
  elsif f.bc_crediteur_nr is not null then
    select * into v_cred from facturen.crediteuren c
    where c.bc_bedrijf = f.bc_bedrijf and c.bc_nr = f.bc_crediteur_nr;
  end if;

  if f.bc_bedrijf is not null and not exists (
       select 1 from facturen.betalingscondities p
       where p.bc_bedrijf = f.bc_bedrijf and p.code = f.betalingsconditie) then
    if v_cred.betalingsconditie is not null then
      f.betalingsconditie := v_cred.betalingsconditie;
    else
      v_dagen := substring(coalesce(f.betalingsconditie, '') from '(\d+)');
      f.betalingsconditie := (select p.code from facturen.betalingscondities p
                              where p.bc_bedrijf = f.bc_bedrijf and v_dagen is not null
                                and p.vervaldatum_berekening = v_dagen || 'D'
                              order by p.code limit 1);
    end if;
  end if;
  if f.betalingswijze is null then f.betalingswijze := v_cred.betalingswijze; end if;

  update facturen.facturen x set
    leverancier_naam = f.leverancier_naam, leverancier_btw = f.leverancier_btw,
    leverancier_kvk = f.leverancier_kvk, leverancier_iban = f.leverancier_iban,
    factuurnummer = f.factuurnummer, factuurdatum = f.factuurdatum, vervaldatum = f.vervaldatum,
    rapportagedatum = f.rapportagedatum, valuta = f.valuta, is_creditnota = f.is_creditnota,
    totaal_excl = f.totaal_excl, totaal_btw = f.totaal_btw, totaal_incl = f.totaal_incl,
    omschrijving = f.omschrijving, pakbonnummer = f.pakbonnummer, inkoopordernummer = f.inkoopordernummer,
    betalingsconditie = f.betalingsconditie, betalingswijze = f.betalingswijze,
    bc_crediteur_nr = f.bc_crediteur_nr, zekerheid = f.zekerheid, ai_ruw = f.ai_ruw,
    uitgelezen_met = f.uitgelezen_met
  where x.id = f.id;

  -- 3. Regels, btw-regels en controles (alleen als er nog niets staat) --------------------
  if jsonb_typeof(p_regels) = 'array'
     and not exists (select 1 from facturen.factuurregels r where r.factuur_id = f.id) then
    insert into facturen.factuurregels (factuur_id, regelnr, omschrijving, aantal, prijs, bedrag_excl, btw_pct, bron_codering)
    select f.id, t.n::int, r->>'omschrijving',
           nullif(r->>'aantal', '')::numeric, nullif(r->>'prijs', '')::numeric,
           nullif(r->>'bedrag_excl', '')::numeric, nullif(r->>'btw_pct', '')::numeric, 'ai'
    from jsonb_array_elements(p_regels) with ordinality t(r, n);
  end if;

  if not exists (select 1 from facturen.btwregels b where b.factuur_id = f.id) then
    if jsonb_typeof(f.ai_ruw->'btw_specificatie') = 'array' and jsonb_array_length(f.ai_ruw->'btw_specificatie') > 0 then
      insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
      select f.id, t.n::int, nullif(s->>'percentage', '')::numeric,
             coalesce(nullif(s->>'grondslag', '')::numeric, 0), coalesce(nullif(s->>'btw_bedrag', '')::numeric, 0)
      from jsonb_array_elements(f.ai_ruw->'btw_specificatie') with ordinality t(s, n);
    elsif f.totaal_incl is not null then
      insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
      values (f.id, 1,
              case when coalesce(f.totaal_excl, 0) <> 0 then round(coalesce(f.totaal_btw, 0) / f.totaal_excl * 100) else 0 end,
              coalesce(nullif(f.totaal_excl, 0), f.totaal_incl - coalesce(f.totaal_btw, 0)),
              coalesce(f.totaal_btw, 0));
    end if;
  end if;

  if jsonb_typeof(p_controles) = 'array' then
    delete from facturen.controles where factuur_id = f.id;
    insert into facturen.controles (factuur_id, naam, ok, detail)
    select f.id, c->>'naam', coalesce((c->>'ok')::boolean, false), c->>'detail'
    from jsonb_array_elements(p_controles) c;
  end if;

  return 'ok';

  exception when others then
    -- Alles uit dit blok is teruggedraaid; de factuur blijft leeg en wordt niet opnieuw geprobeerd.
    update facturen.facturen set uitgelezen_met = 'handmatig_mislukt' where id = p_factuur;
    delete from facturen.controles where factuur_id = p_factuur;
    insert into facturen.controles (factuur_id, naam, ok, detail)
    values (p_factuur, 'Automatisch uitlezen', false, left('Voorinvullen mislukt: ' || sqlerrm, 300));
    return 'mislukt: ' || left(sqlerrm, 300);
  end;
end $$;

revoke all on function facturen.uitlezing_toepassen(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function facturen.uitlezing_toepassen(uuid, jsonb, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
