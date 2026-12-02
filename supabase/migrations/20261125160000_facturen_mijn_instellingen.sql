-- Mijn instellingen: een gebruiker wijzigt zijn eigen persoonlijke gegevens (accountmenu rechtsboven in de app).
--
-- Schrijven op facturen.route_ontvangers mag alleen een beheerder (RLS, zie 20261124260000_facturen_gebruikersbeheer.sql).
-- Daarom een security definer-functie die uitsluitend de eigen rij wijzigt en uitsluitend deze velden: voornaam,
-- achternaam (en daaruit naam), afkorting (code), notificatiefrequentie en taal. Het e-mailadres blijft vast: het is de
-- koppeling met het inlogaccount (toegang_claimen). Rollen, rechten, limiet, kiesbaar en actief blijven bij de beheerder.
-- Een gewijzigde afkorting loopt door in de route-historie via de trigger route_ontvangers_hernoemd en de on update
-- cascade-verwijzingen (facturen.ligt_bij, groepsleden, bedrijfsrechten).

create or replace function facturen.mijn_instellingen_opslaan(
  p_voornaam text,
  p_achternaam text,
  p_afkorting text,
  p_notificatie text,
  p_taal text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_voor text := nullif(trim(coalesce(p_voornaam, '')), '');
  v_achter text := nullif(trim(coalesce(p_achternaam, '')), '');
  v_afk text := nullif(trim(coalesce(p_afkorting, '')), '');
begin
  if v_uid is null then
    raise exception 'Niet ingelogd';
  end if;

  select r.code into v_code
  from facturen.route_ontvangers r
  where r.user_id = v_uid and r.soort = 'persoon' and r.actief;
  if v_code is null then
    raise exception 'Er is geen actief account gevonden voor jouw inlog';
  end if;

  if v_voor is null or v_achter is null then
    raise exception 'Voornaam en achternaam zijn verplicht';
  end if;
  if v_afk is null then
    raise exception 'Afkorting is verplicht';
  end if;
  if char_length(v_afk) > 12 or v_afk ~ '\s' then
    raise exception 'De afkorting mag maximaal 12 tekens hebben en geen spaties bevatten';
  end if;
  if p_notificatie is null or p_notificatie not in ('nooit', 'dagelijks', 'werkdagen') then
    raise exception 'Onbekende notificatiefrequentie';
  end if;
  if p_taal is null or p_taal not in ('nl', 'en') then
    raise exception 'Onbekende taal';
  end if;
  if exists (
    select 1 from facturen.route_ontvangers r
    where lower(r.code) = lower(v_afk) and r.code <> v_code
  ) then
    raise exception 'De afkorting % is al in gebruik', v_afk;
  end if;

  update facturen.route_ontvangers
     set voornaam = v_voor,
         achternaam = v_achter,
         naam = v_voor || ' ' || v_achter,
         code = v_afk,
         notificatie = p_notificatie,
         taal = p_taal
   where code = v_code;
end;
$$;

revoke all on function facturen.mijn_instellingen_opslaan(text, text, text, text, text) from public, anon;
grant execute on function facturen.mijn_instellingen_opslaan(text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
