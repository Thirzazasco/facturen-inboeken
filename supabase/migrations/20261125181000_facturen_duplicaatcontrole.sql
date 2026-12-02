-- Deel B: Duplicaatcontrole (zelfde nummer = blokkerend, bijna-duplicaat = waarschuwing)

alter table facturen.facturen
  add column if not exists dubbel_status text check (dubbel_status in ('geen', 'nummer', 'bijna')),
  add column if not exists dubbel_van uuid,
  add column if not exists dubbel_info text,
  add column if not exists dubbel_vrijgegeven_door uuid,
  add column if not exists dubbel_vrijgegeven_op timestamptz,
  add column if not exists dubbel_vrijgave_reden text;

create or replace function facturen.factuurnummer_normaliseren(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '^0+', ''), '');
$$;

create or replace function facturen.factuurnummer_cijfers(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^0+', ''), '');
$$;

create or replace function facturen.dubbel_beoordeling(
  p_id uuid, p_bedrijf text, p_crediteur text, p_nummer text,
  p_creditnota boolean, p_totaal numeric, p_datum date)
returns table (status text, van uuid, info text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_n text := facturen.factuurnummer_normaliseren(p_nummer);
  v_c text := facturen.factuurnummer_cijfers(p_nummer);
  g record;
begin
  if p_bedrijf is null or p_crediteur is null then
    return query select 'geen'::text, null::uuid, null::text; return;
  end if;

  if v_n is not null then
    select f.id, f.factuurnummer, f.status::text as st into g
      from facturen.facturen f
     where f.id <> p_id and f.bc_bedrijf = p_bedrijf and f.bc_crediteur_nr = p_crediteur
       and f.status not in ('afgewezen', 'geen_factuur')
       and coalesce(f.is_creditnota, false) = coalesce(p_creditnota, false)
       and facturen.factuurnummer_normaliseren(f.factuurnummer) = v_n
       and (p_datum is null or f.factuurdatum is null or abs(f.factuurdatum - p_datum) <= 400)
     order by f.aangemaakt_op limit 1;
    if found then
      return query select 'nummer'::text, g.id,
        ('Factuurnummer ' || g.factuurnummer || ' bestaat al voor deze leverancier (status ' || g.st || ')')::text;
      return;
    end if;
  end if;

  select f.id, f.factuurnummer, f.status::text as st into g
    from facturen.facturen f
   where f.id <> p_id and f.bc_bedrijf = p_bedrijf and f.bc_crediteur_nr = p_crediteur
     and f.status not in ('afgewezen', 'geen_factuur')
     and coalesce(f.is_creditnota, false) = coalesce(p_creditnota, false)
     and (
       (p_totaal is not null and p_totaal <> 0 and f.totaal_incl is not null
          and abs(f.totaal_incl - p_totaal) < 0.005
          and p_datum is not null and f.factuurdatum is not null
          and abs(f.factuurdatum - p_datum) <= 3)
       or (v_c is not null and length(v_c) >= 3 and facturen.factuurnummer_cijfers(f.factuurnummer) = v_c)
     )
   order by f.aangemaakt_op limit 1;
  if found then
    return query select 'bijna'::text, g.id,
      ('Lijkt op factuur ' || coalesce(g.factuurnummer, '(zonder nummer)') || ' van dezelfde leverancier (status ' || g.st || ')')::text;
    return;
  end if;

  return query select 'geen'::text, null::uuid, null::text;
end $$;

create or replace function facturen.dubbel_beoordelen_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_vrijgave boolean := coalesce(current_setting('facturen.dubbel_vrijgave', true), '') = '1';
begin
  if not v_vrijgave then
    if tg_op = 'UPDATE' then
      new.dubbel_vrijgegeven_door := old.dubbel_vrijgegeven_door;
      new.dubbel_vrijgegeven_op := old.dubbel_vrijgegeven_op;
      new.dubbel_vrijgave_reden := old.dubbel_vrijgave_reden;
      if facturen.factuurnummer_normaliseren(new.factuurnummer) is distinct from facturen.factuurnummer_normaliseren(old.factuurnummer)
         or new.bc_crediteur_nr is distinct from old.bc_crediteur_nr
         or new.bc_bedrijf is distinct from old.bc_bedrijf
         or new.totaal_incl is distinct from old.totaal_incl
         or new.is_creditnota is distinct from old.is_creditnota then
        new.dubbel_vrijgegeven_door := null;
        new.dubbel_vrijgegeven_op := null;
        new.dubbel_vrijgave_reden := null;
      end if;
    else
      new.dubbel_vrijgegeven_door := null;
      new.dubbel_vrijgegeven_op := null;
      new.dubbel_vrijgave_reden := null;
    end if;
  end if;

  if new.status in ('ontvangen', 'te_controleren') then
    select * into v from facturen.dubbel_beoordeling(
      new.id, new.bc_bedrijf, new.bc_crediteur_nr, new.factuurnummer,
      new.is_creditnota, new.totaal_incl, new.factuurdatum);
    new.dubbel_status := v.status;
    new.dubbel_van := v.van;
    new.dubbel_info := v.info;
  end if;
  return new;
end $$;

drop trigger if exists facturen_dubbel_beoordelen on facturen.facturen;
create trigger facturen_dubbel_beoordelen
  before insert or update on facturen.facturen
  for each row execute function facturen.dubbel_beoordelen_trigger();

create or replace function facturen.dubbel_blokkade()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'goedgekeurd' and old.status is distinct from 'goedgekeurd'
     and new.dubbel_status = 'nummer' and new.dubbel_vrijgegeven_op is null
     and facturen.veiligheid_aan('duplicaat_nummer') then
    raise exception 'Dubbele factuur: %. Geef de factuur eerst vrij met een reden of wijs hem af.', coalesce(new.dubbel_info, 'zelfde factuurnummer');
  end if;
  return new;
end $$;

drop trigger if exists facturen_dubbel_blokkade on facturen.facturen;
create trigger facturen_dubbel_blokkade
  before update of status on facturen.facturen
  for each row execute function facturen.dubbel_blokkade();

create or replace function facturen.dubbel_vrijgeven(p_factuur uuid, p_reden text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not facturen.mag_wijzigen() then raise exception 'Geen rechten'; end if;
  if coalesce(trim(p_reden), '') = '' then
    raise exception 'Vul een reden in waarom dit geen dubbele factuur is';
  end if;
  perform set_config('facturen.dubbel_vrijgave', '1', true);
  update facturen.facturen
     set dubbel_vrijgegeven_door = auth.uid(),
         dubbel_vrijgegeven_op = now(),
         dubbel_vrijgave_reden = trim(p_reden)
   where id = p_factuur and status = 'te_controleren' and dubbel_status in ('nummer', 'bijna');
  perform set_config('facturen.dubbel_vrijgave', '', true);
  if not found then
    raise exception 'Voor deze factuur is geen duplicaatmelding om vrij te geven';
  end if;
end $$;

revoke all on function facturen.dubbel_vrijgeven(uuid, text) from public, anon;
grant execute on function facturen.dubbel_vrijgeven(uuid, text) to authenticated;

create or replace view facturen.dubbel_meldingen with (security_invoker = true) as
select f.id, f.bc_bedrijf, f.bc_crediteur_nr, f.leverancier_naam, f.factuurnummer, f.status,
       f.dubbel_status, f.dubbel_van, f.dubbel_info, f.dubbel_vrijgegeven_op, f.dubbel_vrijgave_reden,
       f.aangemaakt_op
  from facturen.facturen f
 where f.dubbel_status in ('nummer', 'bijna');
grant select on facturen.dubbel_meldingen to authenticated;

-- Bestaande facturen die nog gevalideerd moeten worden opnieuw beoordelen
update facturen.facturen set dubbel_status = null where status in ('ontvangen', 'te_controleren');

notify pgrst, 'reload schema';
