-- Facturen met inkooporder: de regels komen in BC uit de ontvangst (Ontvangstregels ophalen).
-- Daarom nooit automatisch een grootboekrekening op de regels zetten als het inkoopordernummer gevuld is.

create or replace function facturen.factuurregel_codering() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f facturen.facturen;
  v record;
begin
  if new.grootboekrekening is null then
    select * into f from facturen.facturen where id = new.factuur_id;
    if coalesce(btrim(f.inkoopordernummer), '') = '' and f.bc_bedrijf is not null and f.bc_crediteur_nr is not null then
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
  if coalesce(btrim(f.inkoopordernummer), '') <> '' then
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
