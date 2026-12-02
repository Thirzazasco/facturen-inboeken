-- Codes uit BC voor de regeltypes artikel, resource, vast activum, toeslag en toewijzingsrekening (zoekveld in de regelgrid).
create table if not exists facturen.bc_codes (
  bc_bedrijf text not null references facturen.bedrijven(code),
  soort text not null check (soort in ('artikel', 'resource', 'vast_activum', 'toeslag_artikel', 'toewijzingsrekening')),
  code text not null,
  omschrijving text,
  geblokkeerd boolean not null default false,
  bron text not null default 'bc',
  bijgewerkt_op timestamptz not null default now(),
  primary key (bc_bedrijf, soort, code)
);
alter table facturen.bc_codes enable row level security;
create policy lezen on facturen.bc_codes for select using (facturen.mag_lezen());
grant select on facturen.bc_codes to authenticated;
grant all on facturen.bc_codes to service_role;

-- facturen.bc_ingest is uitgebreid met de soort 'codes':
--   rijen {soort, code, omschrijving, geblokkeerd, bron}; vervangt per soort de codes van deze administratie.
-- De volledige functie staat in de migratie `facturen_bc_codes` in Supabase; onderstaand blok is de toevoeging
-- (vóór `elsif p_kind = 'codeerhistorie'`):
--
--   elsif p_kind = 'codes' then
--     delete from facturen.bc_codes where bc_bedrijf = p_bedrijf
--       and soort in (select distinct r->>'soort' from jsonb_array_elements(p_rows) r);
--     insert into facturen.bc_codes (bc_bedrijf, soort, code, omschrijving, geblokkeerd, bron)
--     select p_bedrijf, r->>'soort', r->>'code', nullif(r->>'omschrijving',''),
--            coalesce((r->>'geblokkeerd')::boolean, false), coalesce(nullif(r->>'bron',''), 'bc')
--     from jsonb_array_elements(p_rows) r where coalesce(r->>'code','') <> '' and coalesce(r->>'soort','') <> ''
--     on conflict (bc_bedrijf, soort, code) do update set
--       omschrijving = excluded.omschrijving, geblokkeerd = excluded.geblokkeerd, bron = excluded.bron, bijgewerkt_op = now();
--     get diagnostics n = row_count;
notify pgrst, 'reload schema';
