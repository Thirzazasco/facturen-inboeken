-- Regels van het concept in BC (momentopname), voor orderfacturen waarvan de regels in BC worden aangevuld
-- (Ontvangstregels ophalen). De app toont ze alleen; n8n ververst ze wanneer de documentdetailpagina opent.
create table if not exists facturen.bc_regels (
  id uuid primary key default gen_random_uuid(),
  factuur_id uuid not null references facturen.facturen(id) on delete cascade,
  volgorde int not null,
  regeltype text,            -- BC lineType: Comment, Account, Item, Charge, ...
  nummer text,               -- lineObjectNumber
  omschrijving text,
  aantal numeric,
  prijs numeric,
  korting_pct numeric,
  bedrag_excl numeric,
  btw_pct numeric,
  btw_code text,
  bijgewerkt_op timestamptz not null default now()
);
create index if not exists bc_regels_factuur_idx on facturen.bc_regels (factuur_id, volgorde);

alter table facturen.bc_regels enable row level security;
drop policy if exists "lezen" on facturen.bc_regels;
create policy "lezen" on facturen.bc_regels for select to authenticated using (facturen.mag_lezen());
-- Geen insert/update/delete-policies: alleen de service role (n8n) schrijft, via bc_regels_vervangen.
grant select on facturen.bc_regels to authenticated;

-- Vervangt de momentopname van een factuur door de regels uit BC. Alleen service role.
create or replace function facturen.bc_regels_vervangen(p_factuur uuid, p_regels jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n int := 0;
begin
  if not exists (select 1 from facturen.facturen where id = p_factuur and bc_document_id is not null) then
    raise exception 'Factuur % heeft geen concept in BC', p_factuur;
  end if;
  delete from facturen.bc_regels where factuur_id = p_factuur;
  insert into facturen.bc_regels (factuur_id, volgorde, regeltype, nummer, omschrijving, aantal, prijs, korting_pct, bedrag_excl, btw_pct, btw_code)
  select p_factuur,
         (row_number() over (order by coalesce((r->>'sequence')::bigint, 0)))::int,
         nullif(r->>'lineType',''),
         nullif(r->>'lineObjectNumber',''),
         nullif(r->>'description',''),
         nullif(r->>'quantity','')::numeric,
         nullif(r->>'unitCost','')::numeric,
         nullif(r->>'discountPercent','')::numeric,
         nullif(r->>'amountExcludingTax','')::numeric,
         nullif(r->>'taxPercent','')::numeric,
         nullif(r->>'taxCode','')
  from jsonb_array_elements(coalesce(p_regels, '[]'::jsonb)) r;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function facturen.bc_regels_vervangen(uuid, jsonb) from public, anon, authenticated;
grant execute on function facturen.bc_regels_vervangen(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
