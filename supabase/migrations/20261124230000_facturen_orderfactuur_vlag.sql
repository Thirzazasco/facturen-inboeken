-- Orderfactuur niet meer afleiden uit "inkoopordernummer gevuld" (de AI vult daar ook referenties van de leverancier in),
-- maar uit een patroon per administratie, met een vinkje van de beoordelaar dat voorrang heeft.
-- Nummerformaten uit BC (24-11): Zasco PO26-0266, Dutch Agro DPO26-0001, Agropa APO26-0049.

alter table facturen.bedrijven add column if not exists inkooporder_patroon text;
comment on column facturen.bedrijven.inkooporder_patroon is 'Reguliere expressie (Postgres/JS, hoofdletterongevoelig) waaraan een inkoopordernummer van deze administratie voldoet.';
update facturen.bedrijven set inkooporder_patroon = '^P[O0][0-9]{2}-[0-9]{4}$' where code = 'zasco';
update facturen.bedrijven set inkooporder_patroon = '^DPO[0-9]{2}-[0-9]{4}$' where code = 'dutchagro';
update facturen.bedrijven set inkooporder_patroon = '^APO[0-9]{2}-[0-9]{4}$' where code = 'agropa';

alter table facturen.facturen add column if not exists via_inkooporder boolean;
comment on column facturen.facturen.via_inkooporder is 'Keuze van de beoordelaar: factuur met inkooporder (regels uit de ontvangst in BC). Null = automatisch uit inkoopordernummer + patroon van de administratie.';

create or replace function facturen.is_orderfactuur(p_bedrijf text, p_ordernr text, p_vlag boolean)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    p_vlag,
    exists (
      select 1 from facturen.bedrijven b
      where b.code = p_bedrijf
        and b.inkooporder_patroon is not null
        and btrim(coalesce(p_ordernr, '')) ~* b.inkooporder_patroon
    )
  );
$$;
grant execute on function facturen.is_orderfactuur(text, text, boolean) to authenticated, service_role;

create or replace function facturen.factuurregel_codering() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f facturen.facturen;
  v record;
begin
  if new.grootboekrekening is null then
    select * into f from facturen.facturen where id = new.factuur_id;
    if not facturen.is_orderfactuur(f.bc_bedrijf, f.inkoopordernummer, f.via_inkooporder)
       and f.bc_bedrijf is not null and f.bc_crediteur_nr is not null then
      select * into v from facturen.codering_voorstel(f.bc_bedrijf, f.bc_crediteur_nr) limit 1;
      if v.rekening is not null then
        new.grootboekrekening := v.rekening;
        new.voorstel_grootboek := v.rekening;
        new.voorstel_modus := v.modus;
        new.bron_codering := 'historie';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function facturen.codering_toepassen(p_factuur uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  f facturen.facturen;
  v record;
  n int := 0;
begin
  if not (facturen.mag_wijzigen() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'Geen rechten';
  end if;
  select * into f from facturen.facturen where id = p_factuur;
  if not found or f.status <> 'te_controleren' or f.bc_bedrijf is null or f.bc_crediteur_nr is null then
    return 0;
  end if;
  -- Orderfactuur: geen grootboek op de regels (zou naast de ontvangst dubbel boeken).
  if facturen.is_orderfactuur(f.bc_bedrijf, f.inkoopordernummer, f.via_inkooporder) then
    return 0;
  end if;
  select * into v from facturen.codering_voorstel(f.bc_bedrijf, f.bc_crediteur_nr) limit 1;
  if v.rekening is null then return 0; end if;
  update facturen.factuurregels r set
    grootboekrekening = v.rekening, voorstel_grootboek = v.rekening, voorstel_modus = v.modus, bron_codering = 'historie'
  where r.factuur_id = p_factuur and r.grootboekrekening is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function facturen.codering_toepassen(uuid) from public, anon;
grant execute on function facturen.codering_toepassen(uuid) to authenticated, service_role;
