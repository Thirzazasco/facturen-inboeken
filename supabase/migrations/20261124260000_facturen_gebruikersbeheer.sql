-- Gebruikersbeheer naar het voorbeeld van Blue10: gebruikers en groepen met afkorting, rechten, groepsleden,
-- rechten per bedrijf en rollen. Bouwt voort op facturen.route_ontvangers (uit 20261124250000_facturen_route.sql).
--
-- Afgedwongen: actief (geen toegang als niet actief), rol Valideren (= rol crediteuren), rol Beheerder (beheerscherm),
-- Kiesbaar (alleen kiesbare personen/groepen in 'Naar'), Goedkeuren per bedrijf en de goedkeurlimiet (actie Goedkeuren).
-- Alleen opgeslagen, nog niet afgedwongen: zoekrechten, mag aanpassen/verwijderen, vertrouwelijk, valideren zonder herkend
-- bedrijf, bijlagen verwijderen, Controleren/Boeken/Valideren per bedrijf en notificatiefrequentie.

-- 1. Extra velden op gebruikers en groepen.
alter table facturen.route_ontvangers
  add column if not exists voornaam text,
  add column if not exists achternaam text,
  add column if not exists email text,
  add column if not exists taal text not null default 'nl',
  add column if not exists kiesbaar boolean not null default true,
  add column if not exists notificatie text not null default 'werkdagen',
  add column if not exists mag_aanpassen boolean not null default false,
  add column if not exists mag_verwijderen boolean not null default false,
  add column if not exists vertrouwelijk boolean not null default false,
  add column if not exists mag_zonder_herkend_bedrijf boolean not null default false,
  add column if not exists bijlagen_verwijderen text not null default 'geen',
  add column if not exists zoekrechten text not null default 'eigen_eigen',
  add column if not exists goedkeurlimiet numeric(14, 2),
  add column if not exists rollen text[] not null default '{standaard}';

alter table facturen.route_ontvangers
  add constraint route_ontvangers_notificatie check (notificatie in ('nooit', 'dagelijks', 'werkdagen')),
  add constraint route_ontvangers_bijlagen check (bijlagen_verwijderen in ('geen', 'eigen', 'alle')),
  add constraint route_ontvangers_zoekrechten
    check (zoekrechten in ('alle_alle', 'alle_eigen', 'eerder_eigen', 'eigen_eigen', 'eigen_inkooporder')),
  add constraint route_ontvangers_rollen check (rollen <@ array['standaard', 'beheerder', 'valideren', 'workflowbeheerder']::text[]);

-- 2. Wie is beheerder?
create or replace function facturen.is_beheerder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from facturen.route_ontvangers r
    where r.user_id = (select auth.uid()) and r.actief and 'beheerder' = any (r.rollen)
  );
$$;

-- Schrijven op route_ontvangers alleen nog voor beheerders (was: rol crediteuren).
drop policy if exists "toevoegen" on facturen.route_ontvangers;
drop policy if exists "wijzigen" on facturen.route_ontvangers;
drop policy if exists "verwijderen" on facturen.route_ontvangers;
create policy "toevoegen" on facturen.route_ontvangers for insert with check (facturen.is_beheerder());
create policy "wijzigen" on facturen.route_ontvangers for update
  using (facturen.is_beheerder()) with check (facturen.is_beheerder());
create policy "verwijderen" on facturen.route_ontvangers for delete using (facturen.is_beheerder());

-- 3. Groepsleden en rechten per bedrijf.
create table if not exists facturen.groepsleden (
  groep_code text not null references facturen.route_ontvangers (code) on update cascade on delete cascade,
  lid_code text not null references facturen.route_ontvangers (code) on update cascade on delete cascade,
  primary key (groep_code, lid_code),
  check (groep_code <> lid_code)
);
alter table facturen.groepsleden enable row level security;
create policy "lezen" on facturen.groepsleden for select using (facturen.mag_lezen());
create policy "toevoegen" on facturen.groepsleden for insert with check (facturen.is_beheerder());
create policy "verwijderen" on facturen.groepsleden for delete using (facturen.is_beheerder());

create table if not exists facturen.bedrijfsrechten (
  ontvanger_code text not null references facturen.route_ontvangers (code) on update cascade on delete cascade,
  bc_bedrijf text not null references facturen.bedrijven (code) on update cascade on delete cascade,
  controleren boolean not null default false,
  boeken boolean not null default false,
  goedkeuren boolean not null default false,
  valideren boolean not null default false,
  primary key (ontvanger_code, bc_bedrijf),
  -- zoals in Blue10: geen boek- en goedkeuringsrechten voor hetzelfde bedrijf
  check (not (boeken and goedkeuren))
);
alter table facturen.bedrijfsrechten enable row level security;
create policy "lezen" on facturen.bedrijfsrechten for select using (facturen.mag_lezen());
create policy "toevoegen" on facturen.bedrijfsrechten for insert with check (facturen.is_beheerder());
create policy "verwijderen" on facturen.bedrijfsrechten for delete using (facturen.is_beheerder());

-- 4. Een gewijzigde afkorting loopt door in de route-historie.
create or replace function facturen.ontvanger_hernoemd()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update facturen.route_acties set van_code = new.code where van_code = old.code;
  update facturen.route_acties set naar_code = new.code where naar_code = old.code;
  return new;
end;
$$;
drop trigger if exists route_ontvangers_hernoemd on facturen.route_ontvangers;
create trigger route_ontvangers_hernoemd after update of code on facturen.route_ontvangers
  for each row when (old.code is distinct from new.code) execute function facturen.ontvanger_hernoemd();

-- 5. Toegang (tabel gebruikers) volgt het beheerscherm: actief + rol Valideren = crediteuren, anders lezen.
create or replace function facturen.gebruiker_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.soort <> 'persoon' or new.user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and auth.uid() = new.user_id and old.user_id is not distinct from new.user_id then
    if old.actief and not new.actief then
      raise exception 'Je kunt jezelf niet op niet-actief zetten';
    end if;
    if 'beheerder' = any (old.rollen) and not ('beheerder' = any (new.rollen)) then
      raise exception 'Je kunt jezelf de rol Beheerder niet afnemen';
    end if;
  end if;
  if new.actief then
    insert into facturen.gebruikers (user_id, email, naam, rol)
    values (
      new.user_id,
      coalesce(new.email, (select u.email from auth.users u where u.id = new.user_id)),
      new.naam,
      case when 'valideren' = any (new.rollen) then 'crediteuren'::facturen.rol else 'lezen'::facturen.rol end
    )
    on conflict (user_id) do update
      set email = excluded.email, naam = excluded.naam, rol = excluded.rol;
  else
    delete from facturen.gebruikers where user_id = new.user_id;
  end if;
  return new;
end;
$$;
drop trigger if exists route_ontvangers_sync on facturen.route_ontvangers;
create trigger route_ontvangers_sync after insert or update on facturen.route_ontvangers
  for each row execute function facturen.gebruiker_sync();

-- 6. Nieuwe gebruiker: de beheerder legt naam en e-mailadres vast; bij de eerste login koppelt de app het account.
create or replace function facturen.toegang_claimen()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mail text;
begin
  if v_uid is null then return false; end if;
  if exists (select 1 from facturen.gebruikers g where g.user_id = v_uid) then return true; end if;
  select lower(u.email) into v_mail from auth.users u where u.id = v_uid;
  if v_mail is null then return false; end if;
  update facturen.route_ontvangers r
     set user_id = v_uid
   where r.soort = 'persoon' and r.actief and r.user_id is null and lower(r.email) = v_mail;
  return exists (select 1 from facturen.gebruikers g where g.user_id = v_uid);
end;
$$;
revoke all on function facturen.toegang_claimen() from public, anon;
grant execute on function facturen.toegang_claimen() to authenticated;

-- 7. Bestaande gegevens: de huidige gebruiker wordt beheerder met alle rechten; groepen krijgen hun instellingen.
update facturen.route_ontvangers r
   set voornaam = coalesce(r.voornaam, split_part(r.naam, ' ', 1)),
       email = coalesce(r.email, g.email),
       rollen = '{standaard,beheerder,valideren}',
       mag_aanpassen = true, mag_verwijderen = true, vertrouwelijk = true,
       zoekrechten = 'alle_alle'
  from facturen.gebruikers g
 where r.user_id = g.user_id;

update facturen.route_ontvangers set notificatie = 'nooit' where code = 'INK-ADM';

insert into facturen.bedrijfsrechten (ontvanger_code, bc_bedrijf, controleren, boeken, goedkeuren, valideren)
select r.code, b.code, true, false, true, true
from facturen.route_ontvangers r cross join facturen.bedrijven b
where r.soort = 'persoon' and r.user_id is not null
on conflict do nothing;

-- 8. Goedkeuren vraagt het recht Goedkeuren voor het bedrijf van de factuur en blijft binnen de goedkeurlimiet.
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
begin
  if not facturen.mag_lezen() then
    raise exception 'Geen toegang';
  end if;

  select f.status, f.bc_bedrijf, f.totaal_incl into v_status, v_bedrijf, v_totaal
  from facturen.facturen f where f.id = p_factuur;
  if not found then
    raise exception 'Factuur niet gevonden';
  end if;
  if v_status::text not in ('goedgekeurd', 'in_bc', 'geboekt') then
    raise exception 'Opsturen kan pas na Verwerken';
  end if;
  if p_actie not in ('opsturen', 'goedkeuren', 'terugsturen', 'opmerking') then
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

notify pgrst, 'reload schema';
