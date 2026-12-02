-- Automatisch grootboek invullen: rekeningschema, regels per leverancier, aanbevelingen en leren.
-- Alles in schema facturen, RLS aan op elke nieuwe tabel.

-- 1. Rekeningschema uit BC (gevuld door n8n via bc_ingest, alleen service role schrijft) --------------
create table if not exists facturen.grootboekrekeningen (
  bc_bedrijf     text not null references facturen.bedrijven (code),
  nr             text not null,
  naam           text,
  categorie      text,
  type           text,                       -- Posting, Heading, Total, Begin-Total, End-Total
  direct_posting boolean not null default true,
  geblokkeerd    boolean not null default false,
  bijgewerkt_op  timestamptz not null default now(),
  primary key (bc_bedrijf, nr)
);
alter table facturen.grootboekrekeningen enable row level security;
drop policy if exists "lezen" on facturen.grootboekrekeningen;
create policy "lezen" on facturen.grootboekrekeningen for select to authenticated using (facturen.mag_lezen());

-- 2. Codeerhistorie: bron 'bc' (geboekte facturen uit BC) of 'app' (hier goedgekeurd) ----------------
alter table facturen.codeerhistorie add column if not exists bron text not null default 'app';
create unique index if not exists codeerhistorie_uniek
  on facturen.codeerhistorie (bc_bedrijf, bc_crediteur_nr, grootboekrekening, bron);

-- 3. Goedgekeurde regels per leverancier ------------------------------------------------------------
create table if not exists facturen.codeerregels (
  bc_bedrijf        text not null references facturen.bedrijven (code),
  bc_crediteur_nr   text not null,
  grootboekrekening text,
  modus             text not null default 'voorstellen' check (modus in ('uit', 'voorstellen', 'automatisch')),
  goedgekeurd_door  uuid default auth.uid(),
  goedgekeurd_op    timestamptz not null default now(),
  primary key (bc_bedrijf, bc_crediteur_nr),
  check (modus = 'uit' or grootboekrekening is not null)
);
alter table facturen.codeerregels enable row level security;
drop policy if exists "lezen" on facturen.codeerregels;
drop policy if exists "toevoegen" on facturen.codeerregels;
drop policy if exists "wijzigen" on facturen.codeerregels;
drop policy if exists "verwijderen" on facturen.codeerregels;
create policy "lezen" on facturen.codeerregels for select to authenticated using (facturen.mag_lezen());
create policy "toevoegen" on facturen.codeerregels for insert to authenticated with check (facturen.mag_wijzigen());
create policy "wijzigen" on facturen.codeerregels for update to authenticated using (facturen.mag_wijzigen()) with check (facturen.mag_wijzigen());
create policy "verwijderen" on facturen.codeerregels for delete to authenticated using (facturen.mag_wijzigen());

-- De gekozen rekening moet bestaan, boekbaar en niet geblokkeerd zijn.
create or replace function facturen.codeerregel_controle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.goedgekeurd_door := coalesce(auth.uid(), new.goedgekeurd_door);
  new.goedgekeurd_op := now();
  if new.modus <> 'uit' and not exists (
    select 1 from facturen.grootboekrekeningen g
    where g.bc_bedrijf = new.bc_bedrijf and g.nr = new.grootboekrekening
      and g.type = 'Posting' and g.direct_posting and not g.geblokkeerd) then
    raise exception 'Grootboekrekening % bestaat niet, is geblokkeerd of niet direct boekbaar', new.grootboekrekening;
  end if;
  return new;
end $$;
drop trigger if exists codeerregels_controle on facturen.codeerregels;
create trigger codeerregels_controle before insert or update on facturen.codeerregels
  for each row execute function facturen.codeerregel_controle();

-- 4. Op de factuurregel bewaren we wat voorgesteld is (voor de statistiek 'overgenomen / gecorrigeerd') --
alter table facturen.factuurregels add column if not exists voorstel_grootboek text;
alter table facturen.factuurregels add column if not exists voorstel_modus text;

-- 5. bc_ingest uitbreiden met glAccounts en codeerhistorie ---------------------------------------
create or replace function facturen.bc_ingest(p_kind text, p_bedrijf text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $function$
declare n int := 0;
begin
  if p_kind = 'companies' then
    insert into facturen.bc_bedrijven (bc_company_id, naam, weergavenaam, bijgewerkt_op)
    select (r->>'id')::uuid, r->>'name', r->>'displayName', now() from jsonb_array_elements(p_rows) r
    on conflict (bc_company_id) do update set naam = excluded.naam, weergavenaam = excluded.weergavenaam, bijgewerkt_op = now();
    get diagnostics n = row_count;
    return n;
  end if;

  if p_bedrijf is null or not exists (select 1 from facturen.bedrijven where code = p_bedrijf) then
    raise exception 'Onbekend bedrijf %', p_bedrijf;
  end if;

  if p_kind = 'vendors' then
    insert into facturen.crediteuren (bc_bedrijf, bc_nr, bc_id, naam, btw_nummer, plaats,
                                      betalingsconditie, betalingswijze, valuta, geblokkeerd, bijgewerkt_op)
    select p_bedrijf, r->>'number', nullif(r->>'id','')::uuid, r->>'displayName', nullif(r->>'taxRegistrationNumber',''),
           nullif(r->>'city',''), pt.code, pm.code, nullif(r->>'currencyCode',''),
           nullif(nullif(trim(r->>'blocked'),''),'_x0020_'), now()
    from jsonb_array_elements(p_rows) r
    left join facturen.betalingscondities pt on pt.bc_bedrijf = p_bedrijf and pt.bc_id = nullif(r->>'paymentTermsId','')::uuid
    left join facturen.betalingswijzen pm on pm.bc_bedrijf = p_bedrijf and pm.bc_id = nullif(r->>'paymentMethodId','')::uuid
    where coalesce(r->>'number','') <> ''
    on conflict (bc_bedrijf, bc_nr) do update set
      bc_id = excluded.bc_id, naam = excluded.naam, btw_nummer = excluded.btw_nummer, plaats = excluded.plaats,
      betalingsconditie = excluded.betalingsconditie, betalingswijze = excluded.betalingswijze,
      valuta = excluded.valuta, geblokkeerd = excluded.geblokkeerd, bijgewerkt_op = now();
    get diagnostics n = row_count;
  elsif p_kind = 'paymentTerms' then
    delete from facturen.betalingscondities where bc_bedrijf = p_bedrijf;
    insert into facturen.betalingscondities (bc_bedrijf, code, omschrijving, vervaldatum_berekening, bc_id)
    select p_bedrijf, r->>'code', r->>'displayName', nullif(r->>'dueDateCalculation',''), nullif(r->>'id','')::uuid
    from jsonb_array_elements(p_rows) r where coalesce(r->>'code','') <> '';
    get diagnostics n = row_count;
  elsif p_kind = 'paymentMethods' then
    delete from facturen.betalingswijzen where bc_bedrijf = p_bedrijf;
    insert into facturen.betalingswijzen (bc_bedrijf, code, omschrijving, bc_id)
    select p_bedrijf, r->>'code', r->>'displayName', nullif(r->>'id','')::uuid
    from jsonb_array_elements(p_rows) r where coalesce(r->>'code','') <> '';
    get diagnostics n = row_count;
  elsif p_kind = 'glAccounts' then
    insert into facturen.grootboekrekeningen (bc_bedrijf, nr, naam, categorie, type, direct_posting, geblokkeerd, bijgewerkt_op)
    select p_bedrijf, r->>'number', r->>'displayName', nullif(r->>'category',''), nullif(r->>'accountType',''),
           coalesce((r->>'directPosting')::boolean, false), coalesce((r->>'blocked')::boolean, false), now()
    from jsonb_array_elements(p_rows) r where coalesce(r->>'number','') <> ''
    on conflict (bc_bedrijf, nr) do update set
      naam = excluded.naam, categorie = excluded.categorie, type = excluded.type,
      direct_posting = excluded.direct_posting, geblokkeerd = excluded.geblokkeerd, bijgewerkt_op = now();
    get diagnostics n = row_count;
  elsif p_kind = 'codeerhistorie' then
    -- rijen: {crediteur, rekening, aantal, laatst}; vervangt de BC-historie van deze administratie.
    delete from facturen.codeerhistorie where bc_bedrijf = p_bedrijf and bron = 'bc';
    -- hier goedgekeurde regels staan na een maand ook in BC; dan niet dubbel tellen
    delete from facturen.codeerhistorie where bc_bedrijf = p_bedrijf and bron = 'app' and laatst_gebruikt < current_date - 30;
    insert into facturen.codeerhistorie (bc_bedrijf, bc_crediteur_nr, grootboekrekening, aantal_keer, laatst_gebruikt, bron)
    select p_bedrijf, r->>'crediteur', r->>'rekening', (r->>'aantal')::int, nullif(r->>'laatst','')::date, 'bc'
    from jsonb_array_elements(p_rows) r
    where coalesce(r->>'crediteur','') <> '' and coalesce(r->>'rekening','') <> ''
    on conflict (bc_bedrijf, bc_crediteur_nr, grootboekrekening, bron) do update set
      aantal_keer = facturen.codeerhistorie.aantal_keer + excluded.aantal_keer,
      laatst_gebruikt = greatest(facturen.codeerhistorie.laatst_gebruikt, excluded.laatst_gebruikt);
    get diagnostics n = row_count;
  else
    raise exception 'Onbekende soort %', p_kind;
  end if;
  return n;
end $function$;

-- 6. Voorstel opzoeken, voorinvullen en leren -----------------------------------------------------------
create or replace function facturen.codering_voorstel(p_bedrijf text, p_crediteur text)
returns table (rekening text, modus text)
language sql stable security definer set search_path = '' as $$
  select r.grootboekrekening, r.modus
  from facturen.codeerregels r
  join facturen.grootboekrekeningen g on g.bc_bedrijf = r.bc_bedrijf and g.nr = r.grootboekrekening
  where r.bc_bedrijf = p_bedrijf and r.bc_crediteur_nr = p_crediteur
    and r.modus in ('voorstellen', 'automatisch')
    and g.type = 'Posting' and g.direct_posting and not g.geblokkeerd
$$;
revoke all on function facturen.codering_voorstel(text, text) from public, anon, authenticated;
grant execute on function facturen.codering_voorstel(text, text) to service_role;

-- Nieuwe regel zonder grootboek: meteen voorinvullen als de leverancier al bekend is (mail- en uploadpad).
create or replace function facturen.factuurregel_codering() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f facturen.facturen;
  v record;
begin
  if new.grootboekrekening is null then
    select * into f from facturen.facturen where id = new.factuur_id;
    if f.bc_bedrijf is not null and f.bc_crediteur_nr is not null then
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
drop trigger if exists factuurregels_codering on facturen.factuurregels;
create trigger factuurregels_codering before insert on facturen.factuurregels
  for each row execute function facturen.factuurregel_codering();

-- Aanroepen door de app nadat de beoordelaar een leverancier heeft gekozen; geeft het aantal ingevulde regels.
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

-- Leren: bij goedkeuren telt elke gebruikte rekening mee in de historie.
create or replace function facturen.codering_leren() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'goedgekeurd' and old.status is distinct from 'goedgekeurd'
     and new.bc_bedrijf is not null and new.bc_crediteur_nr is not null then
    insert into facturen.codeerhistorie (bc_bedrijf, bc_crediteur_nr, grootboekrekening, aantal_keer, laatst_gebruikt, bron)
    select new.bc_bedrijf, new.bc_crediteur_nr, r.grootboekrekening, count(*), current_date, 'app'
    from facturen.factuurregels r
    where r.factuur_id = new.id and r.grootboekrekening is not null
    group by r.grootboekrekening
    on conflict (bc_bedrijf, bc_crediteur_nr, grootboekrekening, bron) do update set
      aantal_keer = facturen.codeerhistorie.aantal_keer + excluded.aantal_keer,
      laatst_gebruikt = excluded.laatst_gebruikt;
  end if;
  return new;
end $$;
drop trigger if exists facturen_codering_leren on facturen.facturen;
create trigger facturen_codering_leren after update of status on facturen.facturen
  for each row execute function facturen.codering_leren();

-- 7. Aanbevelingen per leverancier (voor de pagina Codering) -------------------------------------------
create or replace view facturen.codering_aanbevelingen with (security_invoker = true) as
with h as (
  select bc_bedrijf, bc_crediteur_nr, grootboekrekening, sum(aantal_keer)::int as n, max(laatst_gebruikt) as laatst
  from facturen.codeerhistorie
  where grootboekrekening is not null
  group by 1, 2, 3
),
t as (
  select bc_bedrijf, bc_crediteur_nr, sum(n)::int as totaal, count(*)::int as aantal_rekeningen
  from h group by 1, 2
),
top as (
  select distinct on (bc_bedrijf, bc_crediteur_nr) *
  from h order by bc_bedrijf, bc_crediteur_nr, n desc, laatst desc nulls last
)
select
  top.bc_bedrijf,
  top.bc_crediteur_nr,
  c.naam as crediteur_naam,
  top.grootboekrekening as aanbevolen,
  g.naam as rekening_naam,
  (g.nr is not null and g.type = 'Posting' and g.direct_posting and not g.geblokkeerd) as geldig,
  top.n as aantal_top,
  t.totaal,
  round(top.n::numeric / t.totaal, 2) as aandeel,
  t.aantal_rekeningen,
  top.laatst as laatst_gebruikt,
  case
    when coalesce(c.naam, '') ~* '(eenmalig|zasco|dutch agro|agropa)' then 'negeren'
    when t.totaal >= 3 and top.n::numeric / t.totaal >= 0.8 then 'zeker'
    when t.totaal >= 3 then 'twijfel'
    else 'weinig'
  end as zekerheid,
  r.modus as ingesteld_modus,
  r.grootboekrekening as ingesteld_rekening,
  r.goedgekeurd_op,
  coalesce(fb.overgenomen, 0) as overgenomen,
  coalesce(fb.gecorrigeerd, 0) as gecorrigeerd
from top
join t using (bc_bedrijf, bc_crediteur_nr)
left join facturen.crediteuren c on c.bc_bedrijf = top.bc_bedrijf and c.bc_nr = top.bc_crediteur_nr
left join facturen.grootboekrekeningen g on g.bc_bedrijf = top.bc_bedrijf and g.nr = top.grootboekrekening
left join facturen.codeerregels r on r.bc_bedrijf = top.bc_bedrijf and r.bc_crediteur_nr = top.bc_crediteur_nr
left join lateral (
  select count(*) filter (where x.grootboekrekening = x.voorstel_grootboek)::int as overgenomen,
         count(*) filter (where x.grootboekrekening is distinct from x.voorstel_grootboek)::int as gecorrigeerd
  from (
    select fr.grootboekrekening, fr.voorstel_grootboek
    from facturen.factuurregels fr
    join facturen.facturen f on f.id = fr.factuur_id
    where f.bc_bedrijf = top.bc_bedrijf and f.bc_crediteur_nr = top.bc_crediteur_nr
      and fr.voorstel_grootboek is not null and f.status in ('goedgekeurd', 'in_bc', 'geboekt')
    order by f.beoordeeld_op desc nulls last
    limit 10
  ) x
) fb on true;

-- Voorstellen die al ingesteld zijn maar waar de historie niets meer van bevat, blijven via codeerregels bestaan.
grant select on facturen.codering_aanbevelingen to authenticated;

notify pgrst, 'reload schema';
