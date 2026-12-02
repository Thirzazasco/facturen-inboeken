-- Routes: opsturen naar personen/groepen, goedkeuren, terugsturen en opmerkingen (zoals Blue10).
-- Alleen na Verwerken (status goedgekeurd / in_bc / geboekt). 'Goedgekeurd door' komt uit de actie Goedkeuren.

-- 1. Wie je een factuur kunt opsturen: personen (gekoppeld aan een gebruiker) en groepen/werkbakken.
create table if not exists facturen.route_ontvangers (
  code text primary key,
  naam text not null,
  soort text not null check (soort in ('persoon', 'groep')),
  user_id uuid references facturen.gebruikers (user_id) on delete set null,
  actief boolean not null default true,
  volgorde int not null default 100
);
alter table facturen.route_ontvangers enable row level security;

create policy "lezen" on facturen.route_ontvangers for select using (facturen.mag_lezen());
create policy "toevoegen" on facturen.route_ontvangers for insert with check (facturen.mag_wijzigen());
create policy "wijzigen" on facturen.route_ontvangers for update
  using (facturen.mag_wijzigen()) with check (facturen.mag_wijzigen());
create policy "verwijderen" on facturen.route_ontvangers for delete using (facturen.mag_wijzigen());

insert into facturen.route_ontvangers (code, naam, soort, volgorde) values
  ('INK-ADM', 'Inkoopadministratie', 'groep', 10),
  ('Dir', 'Directie', 'groep', 20)
on conflict (code) do nothing;

insert into facturen.route_ontvangers (code, naam, soort, user_id, volgorde)
select upper(split_part(g.email, '@', 1)), coalesce(g.naam, g.email), 'persoon', g.user_id, 50
from facturen.gebruikers g
on conflict (code) do nothing;

-- 2. Acties op een factuur (de route).
create table if not exists facturen.route_acties (
  id bigint generated always as identity primary key,
  factuur_id uuid not null references facturen.facturen (id) on delete cascade,
  tijdstip timestamptz not null default now(),
  actie text not null check (actie in ('opsturen', 'goedkeuren', 'terugsturen', 'opmerking')),
  van_code text,
  naar_code text,
  door uuid,
  opmerking text
);
create index if not exists route_acties_factuur on facturen.route_acties (factuur_id, tijdstip);
alter table facturen.route_acties enable row level security;

-- Alleen lezen voor de app; schrijven alleen via facturen.route_actie().
create policy "lezen" on facturen.route_acties for select using (facturen.mag_lezen());

-- 3. Wie er nu aan zet is en wie heeft goedgekeurd.
alter table facturen.facturen
  add column if not exists ligt_bij text references facturen.route_ontvangers (code) on update cascade,
  add column if not exists goedgekeurd_door uuid,
  add column if not exists goedgekeurd_op timestamptz;

-- 4. De acties zelf.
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
  v_opm text := nullif(trim(coalesce(p_opmerking, '')), '');
  v_van text;
  v_naar text := nullif(trim(coalesce(p_naar, '')), '');
begin
  if not facturen.mag_lezen() then
    raise exception 'Geen toegang';
  end if;

  select f.status into v_status from facturen.facturen f where f.id = p_factuur;
  if not found then
    raise exception 'Factuur niet gevonden';
  end if;
  if v_status::text not in ('goedgekeurd', 'in_bc', 'geboekt') then
    raise exception 'Opsturen kan pas na Verwerken';
  end if;
  if p_actie not in ('opsturen', 'goedkeuren', 'terugsturen', 'opmerking') then
    raise exception 'Onbekende actie %', p_actie;
  end if;

  -- Wie ben ik? Code uit de ontvangerslijst, anders de naam of het e-mailadres.
  select coalesce(o.code, g.naam, g.email) into v_van
  from facturen.gebruikers g
  left join facturen.route_ontvangers o on o.user_id = g.user_id
  where g.user_id = auth.uid()
  order by o.volgorde nulls last
  limit 1;

  if p_actie = 'opsturen' then
    if v_naar is null then raise exception 'Kies naar wie je de factuur opstuurt'; end if;
    if not exists (select 1 from facturen.route_ontvangers where code = v_naar and actief) then
      raise exception 'Onbekende ontvanger %', v_naar;
    end if;
  elsif p_actie = 'terugsturen' then
    if v_opm is null then raise exception 'Een opmerking is verplicht bij terugsturen'; end if;
    -- terug naar wie hem het laatst naar mij (of mijn werkbak) opstuurde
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
  end if;
end;
$$;

revoke all on function facturen.route_actie(uuid, text, text, text) from public, anon;
grant execute on function facturen.route_actie(uuid, text, text, text) to authenticated;

-- 5. Historie: route-acties erbij (kolom naar is nieuw; voor de rest verandert er niets).
drop function if exists facturen.historie(uuid);
create function facturen.historie(p_factuur uuid)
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
        when s.label = 'Gevalideerd' then nullif(trim(s.nieuw ->> 'opmerking'), '')
        when s.label = 'Opgeslagen in boekhoudsysteem' then s.nieuw ->> 'bc_document_nr'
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
