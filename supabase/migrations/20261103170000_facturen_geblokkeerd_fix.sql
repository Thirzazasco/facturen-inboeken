-- BC geeft een lege 'blocked' terug als '_x0020_' (gecodeerde spatie). Die als 'niet geblokkeerd' behandelen.
-- Ook: service role mag de nieuwe tabellen lezen/schrijven en de koppeling bedrijven ↔ BC-bedrijf.

grant select, insert, update, delete on facturen.bedrijven, facturen.bc_bedrijven, facturen.betalingscondities,
  facturen.betalingswijzen, facturen.btwregels to service_role;

update facturen.bedrijven set bc_company_id = 'f143f515-80eb-ee11-a1fd-000d3ab18a91', bc_company_naam = 'Zasco BV' where code = 'zasco';
update facturen.bedrijven set bc_company_id = '5d92a18b-7feb-ee11-a1fd-000d3ab18a91', bc_company_naam = 'Agro Services BV', naam = 'Dutch Agro Services B.V.' where code = 'dutchagro';
update facturen.bedrijven set bc_company_id = '27046d9f-7feb-ee11-a1fd-000d3ab18a91', bc_company_naam = 'Agropa BV' where code = 'agropa';

update facturen.crediteuren set geblokkeerd = null where geblokkeerd = '_x0020_' or trim(geblokkeerd) = '';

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
  else
    raise exception 'Onbekende soort %', p_kind;
  end if;
  return n;
end $$;
revoke all on function facturen.bc_ingest(text, text, jsonb) from public, anon, authenticated;
grant execute on function facturen.bc_ingest(text, text, jsonb) to service_role;

notify pgrst, 'reload schema';
