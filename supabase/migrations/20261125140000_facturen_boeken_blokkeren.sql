-- Actie "Boeken en blokkeren" (zoals Blue10 "Geboektblokkeren"):
-- een gebruiker met het recht Boeken laat n8n het concept in BC definitief boeken, met betaalblokkade (veld Afwachten / On Hold).
-- n8n doet het werk (workflow "Facturen – Boeken en blokkeren in BC"), de app legt alleen het verzoek vast en
-- zet de factuur bij Inkoopadministratie. Voorlopig alleen in BC Test (afgedwongen in n8n).

-- 1. Verzoek en uitkomst op de factuur.
alter table facturen.facturen
  add column if not exists bc_boeken_verzoek_op timestamptz,
  add column if not exists bc_boeken_verzoek_door uuid,
  add column if not exists bc_boek_bezig_sinds timestamptz,
  add column if not exists bc_boek_fout text,
  add column if not exists bc_geboekt_op timestamptz,
  add column if not exists bc_blokkade text;

-- 2. Nieuwe route-actie.
alter table facturen.route_acties drop constraint if exists route_acties_actie_check;
alter table facturen.route_acties
  add constraint route_acties_actie_check
  check (actie in ('opsturen', 'goedkeuren', 'terugsturen', 'opmerking', 'boeken_blokkeren'));

-- 3. route_actie uitgebreid met boeken_blokkeren (rest ongewijzigd).
create or replace function facturen.route_actie(
  p_factuur uuid,
  p_actie text,
  p_naar text default null,
  p_opmerking text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status facturen.facturen.status%type;
  v_bedrijf text;
  v_totaal numeric;
  v_opm text := nullif(trim(coalesce(p_opmerking, '')), '');
  v_van text;
  v_naar text := nullif(trim(coalesce(p_naar, '')), '');
  v_mag boolean;
  v_limiet numeric;
  v_verzoek timestamptz;
  v_bezig timestamptz;
begin
  if not facturen.mag_lezen() then
    raise exception 'Geen toegang';
  end if;

  select f.status, f.bc_bedrijf, f.totaal_incl, f.bc_boeken_verzoek_op, f.bc_boek_bezig_sinds
    into v_status, v_bedrijf, v_totaal, v_verzoek, v_bezig
  from facturen.facturen f where f.id = p_factuur;
  if not found then
    raise exception 'Factuur niet gevonden';
  end if;
  if v_status::text not in ('goedgekeurd', 'in_bc', 'geboekt') then
    raise exception 'Opsturen kan pas na Verwerken';
  end if;
  if p_actie not in ('opsturen', 'goedkeuren', 'terugsturen', 'opmerking', 'boeken_blokkeren') then
    raise exception 'Onbekende actie %', p_actie;
  end if;

  select coalesce(o.code, g.naam, g.email) into v_van
  from facturen.gebruikers g
  left join facturen.route_ontvangers o on o.user_id = g.user_id and o.soort = 'persoon'
  where g.user_id = auth.uid()
  limit 1;

  if p_actie = 'opsturen' then
    if v_naar is null then raise exception 'Kies naar wie je de factuur opstuurt'; end if;
    if not exists (select 1 from facturen.route_ontvangers where code = v_naar and actief and kiesbaar) then
      raise exception 'Onbekende ontvanger %', v_naar;
    end if;
  elsif p_actie = 'terugsturen' then
    if v_opm is null then raise exception 'Een opmerking is verplicht bij terugsturen'; end if;
    select a.van_code into v_naar
    from facturen.route_acties a
    where a.factuur_id = p_factuur and a.actie = 'opsturen' and a.van_code is not null
      and a.van_code is distinct from v_van
    order by a.tijdstip desc, a.id desc
    limit 1;
    if v_naar is null then raise exception 'Er is niemand om naar terug te sturen'; end if;
  elsif p_actie = 'goedkeuren' then
    if v_status::text not in ('in_bc', 'geboekt') then
      raise exception 'Goedkeuren kan pas als de factuur in BC staat';
    end if;
    select o.goedkeurlimiet, coalesce(br.goedkeuren, false) into v_limiet, v_mag
    from facturen.route_ontvangers o
    left join facturen.bedrijfsrechten br on br.ontvanger_code = o.code and br.bc_bedrijf = v_bedrijf
    where o.user_id = auth.uid() and o.soort = 'persoon';
    if not coalesce(v_mag, false) then
      raise exception 'Je hebt geen recht om facturen van dit bedrijf goed te keuren';
    end if;
    if v_limiet is not null and abs(coalesce(v_totaal, 0)) > v_limiet then
      raise exception 'Het bedrag is hoger dan jouw goedkeurlimiet';
    end if;
    v_naar := coalesce(v_naar, 'INK-ADM');
  elsif p_actie = 'boeken_blokkeren' then
    if v_status::text <> 'in_bc' then
      raise exception 'Boeken kan alleen als het concept in BC staat en nog niet is geboekt';
    end if;
    if v_verzoek is not null or v_bezig is not null then
      raise exception 'Boeken is al aangevraagd; n8n is bezig';
    end if;
    select coalesce(br.boeken, false) into v_mag
    from facturen.route_ontvangers o
    left join facturen.bedrijfsrechten br on br.ontvanger_code = o.code and br.bc_bedrijf = v_bedrijf
    where o.user_id = auth.uid() and o.soort = 'persoon';
    if not coalesce(v_mag, false) then
      raise exception 'Je hebt geen recht om facturen van dit bedrijf te boeken';
    end if;
    if not exists (select 1 from facturen.route_ontvangers where code = coalesce(v_naar, 'INK-ADM') and actief) then
      raise exception 'Onbekende ontvanger %', coalesce(v_naar, 'INK-ADM');
    end if;
    v_naar := coalesce(v_naar, 'INK-ADM');
  elsif p_actie = 'opmerking' then
    if v_opm is null then raise exception 'Typ een opmerking'; end if;
    v_naar := null;
  end if;

  insert into facturen.route_acties (factuur_id, actie, van_code, naar_code, door, opmerking)
  values (p_factuur, p_actie, v_van, v_naar, auth.uid(), v_opm);

  if p_actie in ('opsturen', 'terugsturen') then
    update facturen.facturen set ligt_bij = v_naar where id = p_factuur;
  elsif p_actie = 'goedkeuren' then
    update facturen.facturen
       set ligt_bij = v_naar, goedgekeurd_door = auth.uid(), goedgekeurd_op = now()
     where id = p_factuur;
  elsif p_actie = 'boeken_blokkeren' then
    update facturen.facturen
       set ligt_bij = v_naar,
           bc_boeken_verzoek_op = now(),
           bc_boeken_verzoek_door = auth.uid(),
           bc_boek_fout = null
     where id = p_factuur;
  end if;
end;
$$;

revoke all on function facturen.route_actie(uuid, text, text, text) from public, anon;
grant execute on function facturen.route_actie(uuid, text, text, text) to authenticated;

-- 4. Historie: nieuwe route-actie en de uitkomst van n8n (geboekt met blokkade, of een fout).
create or replace function facturen.historie(p_factuur uuid)
returns table (tijdstip timestamptz, actie text, door text, opmerking text, naar text)
language sql
stable
set search_path = ''
as $$
  with stappen as (
    select
      l.tijdstip,
      l.door as door_id,
      l.oud,
      l.nieuw,
      case
        when l.actie = 'insert' then
          case when l.nieuw ->> 'uitgelezen_met' = 'handmatig' then 'Handmatig toegevoegd' else 'Geïmporteerd' end
        when l.nieuw ->> 'status' is distinct from l.oud ->> 'status' then
          case l.nieuw ->> 'status'
            when 'te_controleren' then
              case when l.oud ->> 'status' = 'ontvangen' then 'Uitgelezen' else 'Teruggezet naar valideren' end
            when 'goedgekeurd'   then 'Gevalideerd'
            when 'in_bc'         then 'Opgeslagen in boekhoudsysteem'
            when 'geboekt'       then 'Geboekt'
            when 'afgewezen'     then 'Afgewezen'
            when 'geen_factuur'  then 'Geen factuur'
            else l.nieuw ->> 'status'
          end
        when coalesce(l.nieuw ->> 'bc_boek_fout', '') <> '' and l.nieuw ->> 'bc_boek_fout' is distinct from l.oud ->> 'bc_boek_fout' then
          'Fout bij boeken in boekhoudsysteem'
        when coalesce(l.nieuw ->> 'bc_fout', '') <> '' and l.nieuw ->> 'bc_fout' is distinct from l.oud ->> 'bc_fout' then
          'Fout bij aanmaken in boekhoudsysteem'
        when coalesce(l.oud ->> 'bc_fout', '') <> '' and coalesce(l.nieuw ->> 'bc_fout', '') = '' then
          'Opnieuw aangeboden aan boekhoudsysteem'
        else null
      end as label
    from facturen.logboek l
    where l.factuur_id = p_factuur and l.tabel = 'facturen'
  ),
  systeem as (
    select
      s.tijdstip,
      s.label as actie,
      coalesce(g.naam, g.email, case when s.door_id is null then 'SYSTEM' else 'onbekend' end) as door,
      case
        when s.label = 'Afgewezen' then s.nieuw ->> 'afwijsreden'
        when s.label = 'Fout bij aanmaken in boekhoudsysteem' then s.nieuw ->> 'bc_fout'
        when s.label = 'Fout bij boeken in boekhoudsysteem' then s.nieuw ->> 'bc_boek_fout'
        when s.label = 'Gevalideerd' then nullif(trim(s.nieuw ->> 'opmerking'), '')
        when s.label = 'Opgeslagen in boekhoudsysteem' then s.nieuw ->> 'bc_document_nr'
        when s.label = 'Geboekt' and coalesce(s.nieuw ->> 'bc_blokkade', '') <> ''
          then 'Betaalblokkade: ' || (s.nieuw ->> 'bc_blokkade')
      end as opmerking,
      null::text as naar
    from stappen s
    left join facturen.gebruikers g on g.user_id = s.door_id
    where s.label is not null
  ),
  route as (
    select
      a.tijdstip,
      case a.actie
        when 'opsturen' then 'Opgestuurd'
        when 'goedkeuren' then 'Goedgekeurd'
        when 'terugsturen' then 'Teruggestuurd'
        when 'boeken_blokkeren' then 'Boeken en blokkeren'
        else 'Opmerking'
      end as actie,
      coalesce(a.van_code, 'onbekend') as door,
      a.opmerking,
      a.naar_code as naar
    from facturen.route_acties a
    where a.factuur_id = p_factuur
  )
  select * from (select * from systeem union all select * from route) h
  order by h.tijdstip desc;
$$;

grant execute on function facturen.historie(uuid) to authenticated;

notify pgrst, 'reload schema';
