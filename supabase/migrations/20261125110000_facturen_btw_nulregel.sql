-- Ontbreekt in de btw-regels van een uitgelezen factuur het 0%-tarief ("Geen", vrijgesteld, verlegd), dan sluiten de
-- btw-regels niet aan op het totaal. Aanleiding: AH-factuur met 26,40 excl. aan regels met btw "Geen".
-- Vul dan automatisch een 0%-regel aan voor het verschil, maar alleen als de totalen van de factuur zelf kloppen
-- (excl. + btw = incl.) en er nog geen 0%-regel is.

create or replace function facturen.btw_nulregel_aanvullen(p_factuur uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  f facturen.facturen;
  v_aantal int;
  v_som numeric;
  v_max int;
  v_verschil numeric;
begin
  select * into f from facturen.facturen where id = p_factuur;
  if not found or f.totaal_excl is null or f.totaal_incl is null then return; end if;

  select count(*), coalesce(sum(bedrag_excl), 0), coalesce(max(regelnr), 0)
    into v_aantal, v_som, v_max
    from facturen.btwregels where factuur_id = p_factuur;
  if v_aantal = 0 then return; end if;

  if exists (select 1 from facturen.btwregels where factuur_id = p_factuur and coalesce(btw_pct, 0) = 0) then
    return;
  end if;

  v_verschil := round(f.totaal_excl - v_som, 2);
  if v_verschil <= 0 then return; end if;

  -- Totalen van de factuur moeten zelf kloppen, anders is het geen ontbrekende 0%-regel maar een uitleesfout.
  if abs(f.totaal_incl - f.totaal_excl - coalesce(f.totaal_btw, 0)) > 0.02 then return; end if;

  insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
  values (p_factuur, v_max + 1, 0, v_verschil, 0);
end $$;

revoke all on function facturen.btw_nulregel_aanvullen(uuid) from public;

-- Mail-facturen: na facturen_btwregels (die de btw-regels maakt; triggers lopen op alfabetische volgorde).
create or replace function facturen.btwregels_nul_trigger()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform facturen.btw_nulregel_aanvullen(new.id);
  return new;
end $$;

revoke all on function facturen.btwregels_nul_trigger() from public;

drop trigger if exists facturen_btwregels_nul on facturen.facturen;
create trigger facturen_btwregels_nul
  after insert on facturen.facturen
  for each row execute function facturen.btwregels_nul_trigger();

-- Handmatige uploads: aan het einde van uitlezing_toepassen.
do $mig$
declare
  v_def text;
  v_oud constant text := $s$return 'ok';$s$;
  v_nieuw constant text := $s$perform facturen.btw_nulregel_aanvullen(f.id);
  return 'ok';$s$;
begin
  select pg_get_functiondef('facturen.uitlezing_toepassen(uuid,jsonb,jsonb,jsonb)'::regprocedure) into v_def;
  if position(v_oud in v_def) = 0 or v_def like '%btw_nulregel_aanvullen%' then
    raise exception 'uitlezing_toepassen: aanpassing niet toegepast (regel niet gevonden of al uitgevoerd)';
  end if;
  execute replace(v_def, v_oud, v_nieuw);
end $mig$;
