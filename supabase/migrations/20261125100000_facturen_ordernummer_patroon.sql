-- Het AI-uitlezen neemt alleen een inkoopordernummer over als het in de nummerstructuur van de administratie past
-- (bedrijven.inkooporder_patroon). Referenties van de leverancier (bv. 188437824 bij Albert Heijn) blijven alleen in ai_ruw.
-- Wat de beoordelaar zelf typt, blijft ongemoeid.

create or replace function facturen.inkoopordernr_past(p_bedrijf text, p_nr text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  -- Geen administratie of geen patroon ingesteld: niets afkeuren.
  select coalesce(
    (select btrim(coalesce(p_nr, '')) ~* b.inkooporder_patroon
       from facturen.bedrijven b
      where b.code = p_bedrijf and b.inkooporder_patroon is not null),
    true);
$$;

-- Mail-facturen: bij binnenkomst (loopt na facturen_aanvullen, dat bc_bedrijf zet).
create or replace function facturen.ordernr_patroon_controle()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if nullif(btrim(coalesce(new.inkoopordernummer, '')), '') is not null
     and not facturen.inkoopordernr_past(new.bc_bedrijf, new.inkoopordernummer) then
    new.inkoopordernummer := null;
  end if;
  return new;
end $$;

revoke all on function facturen.ordernr_patroon_controle() from public;

drop trigger if exists facturen_ordernr_patroon on facturen.facturen;
create trigger facturen_ordernr_patroon
  before insert on facturen.facturen
  for each row execute function facturen.ordernr_patroon_controle();

-- Handmatige uploads: uitlezing_toepassen vult het nummer alleen als het past.
do $mig$
declare
  v_def text;
  v_oud constant text := $s$f.inkoopordernummer := coalesce(nullif(f.inkoopordernummer, ''), nullif(p_data->>'inkoopordernummer', ''));$s$;
  v_nieuw constant text := $s$f.inkoopordernummer := coalesce(nullif(f.inkoopordernummer, ''),
    case when facturen.inkoopordernr_past(f.bc_bedrijf, p_data->>'inkoopordernummer') then nullif(p_data->>'inkoopordernummer', '') end);$s$;
begin
  select pg_get_functiondef('facturen.uitlezing_toepassen(uuid,jsonb,jsonb,jsonb)'::regprocedure) into v_def;
  if position(v_oud in v_def) = 0 then
    raise exception 'uitlezing_toepassen: verwachte regel niet gevonden (is deze migratie al uitgevoerd?)';
  end if;
  execute replace(v_def, v_oud, v_nieuw);
end $mig$;
