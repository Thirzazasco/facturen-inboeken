-- Blue10-functionaliteit: administraties, BC-stamgegevens (betalingscondities/-wijzen),
-- btw-regels per factuur en automatisch invullen bij binnenkomst.

-- 1. Administraties (één per postbus / BC-bedrijf) -------------------------------
create table if not exists facturen.bedrijven (
  code text primary key,                -- waarde in kolom bc_bedrijf overal
  naam text not null,                   -- weergavenaam, bv. 'Zasco B.V.'
  mailbox text unique,                  -- invoices@...
  bc_company_id uuid,                   -- id van het bedrijf in BC API v2.0
  bc_company_naam text,                 -- naam zoals in BC (voor ODataV4-urls)
  volgorde int not null default 0,
  actief boolean not null default true
);
alter table facturen.bedrijven enable row level security;
create policy "bedrijven: lezen" on facturen.bedrijven for select using (facturen.mag_lezen());
grant select on facturen.bedrijven to authenticated;

insert into facturen.bedrijven (code, naam, mailbox, volgorde) values
  ('zasco', 'Zasco B.V.', 'invoices@zasco.nl', 1),
  ('dutchagro', 'Dutch Agro Services', 'invoices@dutchagro.nl', 2),
  ('agropa', 'Agropa B.V.', 'invoices@agropa.nl', 3)
on conflict (code) do nothing;

-- Alle BC-bedrijven zoals BC ze teruggeeft (gevuld door n8n), om de koppeling te kunnen leggen.
create table if not exists facturen.bc_bedrijven (
  bc_company_id uuid primary key,
  naam text,
  weergavenaam text,
  bijgewerkt_op timestamptz not null default now()
);
alter table facturen.bc_bedrijven enable row level security;
create policy "bc_bedrijven: lezen" on facturen.bc_bedrijven for select using (facturen.mag_lezen());
grant select on facturen.bc_bedrijven to authenticated;

-- 2. Stamgegevens uit BC ---------------------------------------------------------
alter table facturen.crediteuren
  add column if not exists bc_id uuid,
  add column if not exists plaats text,
  add column if not exists betalingsconditie text,
  add column if not exists betalingswijze text,
  add column if not exists valuta text,
  add column if not exists geblokkeerd text;

create table if not exists facturen.betalingscondities (
  bc_bedrijf text not null,
  code text not null,
  omschrijving text,
  vervaldatum_berekening text,          -- BC dueDateCalculation, bv. '30D', 'CM+30D'
  bc_id uuid,
  bijgewerkt_op timestamptz not null default now(),
  primary key (bc_bedrijf, code)
);
alter table facturen.betalingscondities enable row level security;
create policy "betalingscondities: lezen" on facturen.betalingscondities for select using (facturen.mag_lezen());
grant select on facturen.betalingscondities to authenticated;

create table if not exists facturen.betalingswijzen (
  bc_bedrijf text not null,
  code text not null,
  omschrijving text,
  bc_id uuid,
  bijgewerkt_op timestamptz not null default now(),
  primary key (bc_bedrijf, code)
);
alter table facturen.betalingswijzen enable row level security;
create policy "betalingswijzen: lezen" on facturen.betalingswijzen for select using (facturen.mag_lezen());
grant select on facturen.betalingswijzen to authenticated;

-- Ingest vanuit n8n (alleen service role). Vervangt per bedrijf de volledige lijst.
create or replace function facturen.bc_ingest(p_kind text, p_bedrijf text, p_rows jsonb)
returns int
language plpgsql
security definer
set search_path to ''
as $$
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
    -- API v2.0 geeft paymentTermsId/paymentMethodId; vertalen naar code via de eerder gesynchroniseerde lijsten.
    insert into facturen.crediteuren (bc_bedrijf, bc_nr, bc_id, naam, btw_nummer, plaats,
                                      betalingsconditie, betalingswijze, valuta, geblokkeerd, bijgewerkt_op)
    select p_bedrijf, r->>'number', nullif(r->>'id','')::uuid, r->>'displayName', nullif(r->>'taxRegistrationNumber',''),
           nullif(r->>'city',''), pt.code, pm.code, nullif(r->>'currencyCode',''), nullif(trim(r->>'blocked'),''), now()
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
  else
    raise exception 'Onbekende soort %', p_kind;
  end if;
  return n;
end $$;
revoke all on function facturen.bc_ingest(text, text, jsonb) from public, anon, authenticated;
grant execute on function facturen.bc_ingest(text, text, jsonb) to service_role;

-- 3. Btw-regels per factuur (zoals Blue10: per tarief) ---------------------------
create table if not exists facturen.btwregels (
  id uuid primary key default gen_random_uuid(),
  factuur_id uuid not null references facturen.facturen(id) on delete cascade,
  regelnr int not null default 1,
  btw_pct numeric,
  bedrag_excl numeric not null default 0,
  btw_bedrag numeric not null default 0,
  aangemaakt_op timestamptz not null default now()
);
create index if not exists btwregels_factuur_idx on facturen.btwregels (factuur_id);
alter table facturen.btwregels enable row level security;
create policy "btwregels: lezen" on facturen.btwregels for select using (facturen.mag_lezen());
create policy "btwregels: toevoegen" on facturen.btwregels for insert with check (
  facturen.mag_wijzigen() and exists (select 1 from facturen.facturen f where f.id = factuur_id and f.status = 'te_controleren'));
create policy "btwregels: wijzigen" on facturen.btwregels for update using (
  facturen.mag_wijzigen() and exists (select 1 from facturen.facturen f where f.id = factuur_id and f.status = 'te_controleren'));
create policy "btwregels: verwijderen" on facturen.btwregels for delete using (
  facturen.mag_wijzigen() and exists (select 1 from facturen.facturen f where f.id = factuur_id and f.status = 'te_controleren'));
grant select, insert, update, delete on facturen.btwregels to authenticated;
create trigger btwregels_log after insert or update or delete on facturen.btwregels
  for each row execute function facturen.log_wijziging();

-- 4. Extra kopveld -------------------------------------------------------------
alter table facturen.facturen add column if not exists rapportagedatum date;

-- 5. Automatisch invullen bij binnenkomst ---------------------------------------
create or replace function facturen.mail_bedrijf()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.bc_bedrijf is null then
    select b.code into new.bc_bedrijf from facturen.bedrijven b where lower(b.mailbox) = lower(new.mailbox);
  end if;
  return new;
end $$;
create trigger mails_bedrijf before insert or update of mailbox on facturen.mails
  for each row execute function facturen.mail_bedrijf();

-- Vult bc_bedrijf, crediteur (btw-nummer → IBAN → naam), betalingsconditie/-wijze en rapportagedatum.
create or replace function facturen.factuur_aanvullen()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_btw text := upper(regexp_replace(coalesce(new.leverancier_btw, ''), '[^A-Za-z0-9]', '', 'g'));
  v_iban text := upper(regexp_replace(coalesce(new.leverancier_iban, ''), '\s', '', 'g'));
  v_cred facturen.crediteuren;
  v_dagen text;
begin
  if new.bc_bedrijf is null and new.document_id is not null then
    select m.bc_bedrijf into new.bc_bedrijf
    from facturen.documenten d join facturen.mails m on m.id = d.mail_id where d.id = new.document_id;
  end if;

  if new.rapportagedatum is null then new.rapportagedatum := new.factuurdatum; end if;

  if new.bc_crediteur_nr is null and new.bc_bedrijf is not null then
    if v_btw <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = new.bc_bedrijf and upper(regexp_replace(coalesce(c.btw_nummer,''), '[^A-Za-z0-9]', '', 'g')) = v_btw
      order by c.geblokkeerd nulls first limit 1;
    end if;
    if v_cred.bc_nr is null and v_iban <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = new.bc_bedrijf and upper(regexp_replace(coalesce(c.iban,''), '\s', '', 'g')) = v_iban
      order by c.geblokkeerd nulls first limit 1;
    end if;
    if v_cred.bc_nr is null and coalesce(new.leverancier_naam, '') <> '' then
      select * into v_cred from facturen.crediteuren c
      where c.bc_bedrijf = new.bc_bedrijf and lower(c.naam) = lower(new.leverancier_naam)
      order by c.geblokkeerd nulls first limit 1;
    end if;
    new.bc_crediteur_nr := v_cred.bc_nr;
  elsif new.bc_crediteur_nr is not null then
    select * into v_cred from facturen.crediteuren c where c.bc_bedrijf = new.bc_bedrijf and c.bc_nr = new.bc_crediteur_nr;
  end if;

  -- Betalingsconditie: als de AI-tekst al een geldige code is, laten staan. Anders standaard van de crediteur,
  -- en anders proberen te matchen op aantal dagen ('30 dagen' → conditie met berekening '30D').
  if new.bc_bedrijf is not null and not exists (
       select 1 from facturen.betalingscondities p where p.bc_bedrijf = new.bc_bedrijf and p.code = new.betalingsconditie) then
    if v_cred.betalingsconditie is not null then
      new.betalingsconditie := v_cred.betalingsconditie;
    else
      v_dagen := substring(coalesce(new.betalingsconditie, '') from '(\d+)');
      new.betalingsconditie := (select p.code from facturen.betalingscondities p
                                where p.bc_bedrijf = new.bc_bedrijf and v_dagen is not null
                                  and p.vervaldatum_berekening = v_dagen || 'D' order by p.code limit 1);
    end if;
  end if;
  if new.betalingswijze is null then new.betalingswijze := v_cred.betalingswijze; end if;

  return new;
end $$;
create trigger facturen_aanvullen before insert on facturen.facturen
  for each row execute function facturen.factuur_aanvullen();

-- Btw-regels aanmaken uit de AI-uitlezing (btw_specificatie), anders één regel uit de totalen.
create or replace function facturen.btwregels_uit_ai()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if jsonb_typeof(new.ai_ruw->'btw_specificatie') = 'array' and jsonb_array_length(new.ai_ruw->'btw_specificatie') > 0 then
    insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
    select new.id, row_number() over (), nullif(s->>'percentage','')::numeric,
           coalesce(nullif(s->>'grondslag','')::numeric, 0), coalesce(nullif(s->>'btw_bedrag','')::numeric, 0)
    from jsonb_array_elements(new.ai_ruw->'btw_specificatie') s;
  elsif new.totaal_incl is not null then
    insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
    values (new.id, 1,
            case when coalesce(new.totaal_excl, 0) <> 0 then round(coalesce(new.totaal_btw, 0) / new.totaal_excl * 100) else 0 end,
            coalesce(nullif(new.totaal_excl, 0), new.totaal_incl - coalesce(new.totaal_btw, 0)),
            coalesce(new.totaal_btw, 0));
  end if;
  return new;
end $$;
create trigger facturen_btwregels after insert on facturen.facturen
  for each row execute function facturen.btwregels_uit_ai();

-- 6. Bestaande gegevens bijwerken ---------------------------------------------------
update facturen.mails m set bc_bedrijf = b.code from facturen.bedrijven b
where m.bc_bedrijf is null and lower(b.mailbox) = lower(m.mailbox);

update facturen.facturen f set bc_bedrijf = m.bc_bedrijf, rapportagedatum = coalesce(f.rapportagedatum, f.factuurdatum)
from facturen.documenten d join facturen.mails m on m.id = d.mail_id
where d.id = f.document_id and f.bc_bedrijf is null;

insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
select f.id, s.n, nullif(s.v->>'percentage','')::numeric,
       coalesce(nullif(s.v->>'grondslag','')::numeric, 0), coalesce(nullif(s.v->>'btw_bedrag','')::numeric, 0)
from facturen.facturen f
cross join lateral jsonb_array_elements(case when jsonb_typeof(f.ai_ruw->'btw_specificatie') = 'array' then f.ai_ruw->'btw_specificatie' else '[]'::jsonb end) with ordinality s(v, n)
where not exists (select 1 from facturen.btwregels b where b.factuur_id = f.id);

insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
select f.id, 1,
       case when coalesce(f.totaal_excl, 0) <> 0 then round(coalesce(f.totaal_btw, 0) / f.totaal_excl * 100) else 0 end,
       coalesce(nullif(f.totaal_excl, 0), f.totaal_incl - coalesce(f.totaal_btw, 0)), coalesce(f.totaal_btw, 0)
from facturen.facturen f
where f.totaal_incl is not null and not exists (select 1 from facturen.btwregels b where b.factuur_id = f.id);
