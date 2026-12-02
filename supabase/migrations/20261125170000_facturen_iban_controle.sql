-- Fraudepreventie: IBAN-controle per crediteur (25-11-2026)
-- Referentie-IBAN's per crediteur, beoordeling per factuur, blokkade bij afwijkend/ongeldig IBAN
-- en vrijgeven door de valideerder met telefonische bevestiging + notitie (geen tweede persoon).

-- 1. Referentie-IBAN's ---------------------------------------------------------------------------
create table if not exists facturen.crediteur_ibans (
  bc_bedrijf        text        not null,
  bc_crediteur_nr   text        not null,
  iban              text        not null check (iban = upper(iban) and iban !~ '[^A-Z0-9]'),
  bron              text        not null check (bron in ('bc', 'geleerd', 'vrijgegeven')),
  eerste_gezien_op  timestamptz not null default now(),
  factuur_id        uuid,
  vrijgegeven_door  uuid,
  primary key (bc_bedrijf, bc_crediteur_nr, iban)
);
alter table facturen.crediteur_ibans enable row level security;
drop policy if exists lezen on facturen.crediteur_ibans;
create policy lezen on facturen.crediteur_ibans for select to authenticated using (facturen.mag_lezen());
revoke all on facturen.crediteur_ibans from anon, authenticated;
grant select on facturen.crediteur_ibans to authenticated;
grant all on facturen.crediteur_ibans to service_role;

-- 2. Kolommen op facturen -------------------------------------------------------------------------
alter table facturen.facturen
  add column if not exists iban_status text
    check (iban_status in ('ok', 'geen_iban', 'geen_crediteur', 'nieuw', 'ongeldig', 'afwijkend', 'vrijgegeven')),
  add column if not exists iban_referentie text,
  add column if not exists iban_vrijgegeven_door uuid,
  add column if not exists iban_vrijgegeven_op timestamptz,
  add column if not exists iban_gebeld_met text,
  add column if not exists iban_vrijgave_notitie text;

-- 3. Hulpfuncties ---------------------------------------------------------------------------------
create or replace function facturen.iban_normaliseren(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

create or replace function facturen.iban_geldig(p text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v text := facturen.iban_normaliseren(p);
  r text;
  s text := '';
  i int;
  c text;
begin
  if v is null or v !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then return false; end if;
  r := substr(v, 5) || substr(v, 1, 4);
  for i in 1..length(r) loop
    c := substr(r, i, 1);
    s := s || case when c ~ '[A-Z]' then (ascii(c) - 55)::text else c end;
  end loop;
  return (s::numeric % 97) = 1;
end $$;

create or replace function facturen.iban_beoordeling(p_bedrijf text, p_crediteur text, p_iban text)
returns table (status text, referentie text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v text := facturen.iban_normaliseren(p_iban);
  v_ref text;
begin
  if v is null then return query select 'geen_iban'::text, null::text; return; end if;
  if not facturen.iban_geldig(v) then return query select 'ongeldig'::text, null::text; return; end if;
  if p_bedrijf is null or p_crediteur is null then
    return query select 'geen_crediteur'::text, null::text; return;
  end if;
  if exists (select 1 from facturen.crediteur_ibans ci
              where ci.bc_bedrijf = p_bedrijf and ci.bc_crediteur_nr = p_crediteur and ci.iban = v) then
    return query select 'ok'::text, v; return;
  end if;
  select ci.iban into v_ref from facturen.crediteur_ibans ci
   where ci.bc_bedrijf = p_bedrijf and ci.bc_crediteur_nr = p_crediteur
   order by (ci.bron = 'bc') desc, ci.eerste_gezien_op desc limit 1;
  if v_ref is null then return query select 'nieuw'::text, null::text;
  else return query select 'afwijkend'::text, v_ref;
  end if;
end $$;

-- 4. Beoordeling bij elke wijziging van IBAN, crediteur of administratie --------------------------
create or replace function facturen.iban_beoordelen_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_vrijgave boolean := coalesce(current_setting('facturen.iban_vrijgave', true), '') = '1';
begin
  -- De vrijgave-velden mogen alleen via iban_vrijgeven() worden gezet.
  if not v_vrijgave then
    if tg_op = 'UPDATE' then
      new.iban_vrijgegeven_door := old.iban_vrijgegeven_door;
      new.iban_vrijgegeven_op := old.iban_vrijgegeven_op;
      new.iban_gebeld_met := old.iban_gebeld_met;
      new.iban_vrijgave_notitie := old.iban_vrijgave_notitie;
      -- Een ander IBAN of een andere crediteur maakt de vrijgave ongeldig.
      if facturen.iban_normaliseren(new.leverancier_iban) is distinct from facturen.iban_normaliseren(old.leverancier_iban)
         or new.bc_crediteur_nr is distinct from old.bc_crediteur_nr
         or new.bc_bedrijf is distinct from old.bc_bedrijf then
        new.iban_vrijgegeven_door := null;
        new.iban_vrijgegeven_op := null;
        new.iban_gebeld_met := null;
        new.iban_vrijgave_notitie := null;
      end if;
    else
      new.iban_vrijgegeven_door := null;
      new.iban_vrijgegeven_op := null;
      new.iban_gebeld_met := null;
      new.iban_vrijgave_notitie := null;
    end if;
  end if;

  select * into v from facturen.iban_beoordeling(new.bc_bedrijf, new.bc_crediteur_nr, new.leverancier_iban);
  new.iban_referentie := v.referentie;
  new.iban_status := case
    when new.iban_vrijgegeven_op is not null and v.status in ('afwijkend', 'ok') then 'vrijgegeven'
    else v.status
  end;
  return new;
end $$;

drop trigger if exists facturen_iban_beoordelen on facturen.facturen;
create trigger facturen_iban_beoordelen
  before insert or update on facturen.facturen
  for each row execute function facturen.iban_beoordelen_trigger();

-- 5. Blokkade: geen status 'goedgekeurd' bij afwijkend of ongeldig IBAN -----------------------------
create or replace function facturen.iban_blokkade()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'goedgekeurd' and old.status is distinct from 'goedgekeurd'
     and new.iban_status in ('afwijkend', 'ongeldig') then
    raise exception 'IBAN-controle: het IBAN op deze factuur is % (bekend IBAN: %). Geef de IBAN-wijziging eerst vrij.',
      case new.iban_status when 'ongeldig' then 'ongeldig' else 'afwijkend' end,
      coalesce(new.iban_referentie, 'onbekend');
  end if;
  return new;
end $$;

drop trigger if exists facturen_iban_blokkade on facturen.facturen;
create trigger facturen_iban_blokkade
  before update of status on facturen.facturen
  for each row execute function facturen.iban_blokkade();

-- 6. Leren: bij goedkeuren wordt het IBAN referentie (nieuw of vrijgegeven) -----------------------
create or replace function facturen.iban_leren()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_iban text := facturen.iban_normaliseren(new.leverancier_iban);
begin
  if new.status = 'goedgekeurd' and old.status is distinct from 'goedgekeurd'
     and new.iban_status in ('nieuw', 'vrijgegeven')
     and v_iban is not null and new.bc_bedrijf is not null and new.bc_crediteur_nr is not null then
    insert into facturen.crediteur_ibans (bc_bedrijf, bc_crediteur_nr, iban, bron, factuur_id, vrijgegeven_door)
    values (new.bc_bedrijf, new.bc_crediteur_nr, v_iban,
            case when new.iban_status = 'vrijgegeven' then 'vrijgegeven' else 'geleerd' end,
            new.id, new.iban_vrijgegeven_door)
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists facturen_iban_leren on facturen.facturen;
create trigger facturen_iban_leren
  after update of status on facturen.facturen
  for each row execute function facturen.iban_leren();

-- 7. Vrijgeven door de valideerder ------------------------------------------------------------------
create or replace function facturen.iban_vrijgeven(p_factuur uuid, p_gebeld_met text, p_notitie text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not facturen.mag_wijzigen() then raise exception 'Geen rechten'; end if;
  if coalesce(trim(p_gebeld_met), '') = '' then
    raise exception 'Vul in met wie het nieuwe IBAN telefonisch is bevestigd';
  end if;
  if coalesce(trim(p_notitie), '') = '' then
    raise exception 'Vul een notitie in (bijvoorbeeld het gebruikte telefoonnummer en de reden van de wijziging)';
  end if;
  perform set_config('facturen.iban_vrijgave', '1', true);
  update facturen.facturen
     set iban_vrijgegeven_door = auth.uid(),
         iban_vrijgegeven_op = now(),
         iban_gebeld_met = trim(p_gebeld_met),
         iban_vrijgave_notitie = trim(p_notitie)
   where id = p_factuur and status = 'te_controleren' and iban_status = 'afwijkend';
  perform set_config('facturen.iban_vrijgave', '', true);
  if not found then
    raise exception 'Voor deze factuur is geen IBAN-wijziging om vrij te geven';
  end if;
end $$;

revoke all on function facturen.iban_vrijgeven(uuid, text, text) from public, anon;
grant execute on function facturen.iban_vrijgeven(uuid, text, text) to authenticated;

-- 8. Overzicht voor het dashboard (security invoker: RLS van facturen geldt) -----------------------
create or replace view facturen.iban_meldingen with (security_invoker = true) as
select f.id, f.bc_bedrijf, f.bc_crediteur_nr, f.leverancier_naam, f.factuurnummer, f.status,
       f.iban_status, f.leverancier_iban, f.iban_referentie,
       f.iban_vrijgegeven_door, f.iban_vrijgegeven_op, f.iban_gebeld_met, f.iban_vrijgave_notitie,
       f.aangemaakt_op
  from facturen.facturen f
 where f.iban_status in ('afwijkend', 'ongeldig', 'vrijgegeven');
grant select on facturen.iban_meldingen to authenticated;

-- 9. Historie: vrijgeven zichtbaar maken -------------------------------------------------------------
create or replace function facturen.historie(p_factuur uuid)
returns table (tijdstip timestamptz, actie text, door text, opmerking text, naar text)
language sql stable set search_path = '' as $function$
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
        when l.nieuw ->> 'iban_vrijgegeven_op' is not null
             and l.nieuw ->> 'iban_vrijgegeven_op' is distinct from l.oud ->> 'iban_vrijgegeven_op' then
          'IBAN-wijziging vrijgegeven'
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
        when s.label = 'IBAN-wijziging vrijgegeven' then
          'Nieuw IBAN ' || coalesce(s.nieuw ->> 'leverancier_iban', '') || ' (was ' || coalesce(s.nieuw ->> 'iban_referentie', 'onbekend')
          || '), telefonisch bevestigd met ' || coalesce(s.nieuw ->> 'iban_gebeld_met', '?')
          || ': ' || coalesce(s.nieuw ->> 'iban_vrijgave_notitie', '')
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
$function$;

-- 10. Bestaande facturen beoordelen (de trigger rekent iban_status uit) ------------------------------
update facturen.facturen set iban_status = null;

notify pgrst, 'reload schema';
