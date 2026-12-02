-- Splitsen: één PDF met meerdere documenten (factuur + pakbon + voorwaarden) opknippen, zoals de stap
-- Splitsen in Blue10. De app knipt de PDF in de browser in delen (paginabereiken) en uploadt elk deel
-- naar storage (map handmatig/); deze functie maakt daarna van elk deel een eigen document + factuur.
--  * Een deel dat een factuur is, wordt een factuur in `te_controleren` met `uitgelezen_met = 'handmatig'`;
--    de n8n-workflow voor handmatige uploads leest het daarna uit en vult de velden voor.
--  * Een deel dat geen factuur is (pakbon, voorwaarden), wordt direct `geen_factuur`.
--  * De oorspronkelijke factuur wordt `geen_factuur` met `gesplitst_op` gevuld (label "Gesplitst").
-- Alleen zolang de factuur nog `te_controleren` is.

-- 1. Kolommen ---------------------------------------------------------------------------
alter table facturen.documenten
  add column if not exists gesplitst_van uuid references facturen.documenten (id) on delete set null,
  add column if not exists paginas text;                -- bv. '1-2' of '3,5'

create index if not exists documenten_gesplitst_van_idx on facturen.documenten (gesplitst_van);

alter table facturen.facturen
  add column if not exists gesplitst_op timestamptz;

-- 2. Functie ----------------------------------------------------------------------------
-- p_delen: [{ "document_id": uuid, "bestandsnaam": text, "storage_pad": text, "sha256": text,
--             "paginas": text, "is_factuur": boolean }, ...] (minstens 2 delen).
-- Geeft de ids van de nieuwe facturen terug, in dezelfde volgorde als p_delen.
create or replace function facturen.document_splitsen(p_factuur uuid, p_delen jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f      facturen.facturen%rowtype;
  v_doc    facturen.documenten%rowtype;
  v_deel   jsonb;
  v_doc_id uuid;
  v_fac_id uuid;
  v_pad    text;
  v_ids    uuid[] := '{}';
begin
  if not facturen.mag_wijzigen() then
    raise exception 'Geen rechten om te splitsen';
  end if;

  if jsonb_typeof(p_delen) is distinct from 'array' or jsonb_array_length(p_delen) < 2 then
    raise exception 'Splitsen vraagt minstens 2 delen';
  end if;

  select * into v_f from facturen.facturen where id = p_factuur for update;
  if not found then
    raise exception 'Factuur niet gevonden';
  end if;
  if v_f.status <> 'te_controleren' then
    raise exception 'Splitsen kan alleen zolang de factuur nog te controleren is';
  end if;
  if v_f.bc_bedrijf is null then
    raise exception 'Kies eerst een administratie bij deze factuur';
  end if;

  select * into v_doc from facturen.documenten where id = v_f.document_id;
  if not found then
    raise exception 'Bij deze factuur hoort geen document';
  end if;

  for v_deel in select * from jsonb_array_elements(p_delen) loop
    v_doc_id := (v_deel ->> 'document_id')::uuid;
    v_pad    := v_deel ->> 'storage_pad';

    -- Het deel moet door de app onder handmatig/<administratie>/<document_id>/ zijn geüpload.
    if v_pad is null or v_pad not like ('handmatig/' || v_f.bc_bedrijf || '/' || v_doc_id::text || '/%') then
      raise exception 'Ongeldig opslagpad voor deel %', coalesce(v_deel ->> 'paginas', '?');
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'facturen' and o.name = v_pad) then
      raise exception 'Bestand voor deel % is niet geüpload', coalesce(v_deel ->> 'paginas', '?');
    end if;

    insert into facturen.documenten
      (id, mail_id, bestandsnaam, type, storage_pad, sha256, bron, bc_bedrijf, geupload_door, gesplitst_van, paginas)
    values
      (v_doc_id, null, v_deel ->> 'bestandsnaam', 'pdf', v_pad, nullif(v_deel ->> 'sha256', ''),
       'upload', v_f.bc_bedrijf, (select auth.uid()), v_doc.id, v_deel ->> 'paginas');

    v_fac_id := gen_random_uuid();
    if coalesce((v_deel ->> 'is_factuur')::boolean, true) then
      insert into facturen.facturen (id, document_id, status, bc_bedrijf, uitgelezen_met)
      values (v_fac_id, v_doc_id, 'te_controleren', v_f.bc_bedrijf, 'handmatig');
    else
      insert into facturen.facturen (id, document_id, status, bc_bedrijf)
      values (v_fac_id, v_doc_id, 'geen_factuur', v_f.bc_bedrijf);
    end if;
    v_ids := v_ids || v_fac_id;
  end loop;

  -- De oorspronkelijke factuur is nu opgeknipt; hij verdwijnt uit Valideren.
  update facturen.facturen
     set status = 'geen_factuur', gesplitst_op = now(), afwijsreden = null
   where id = v_f.id;

  return v_ids;
end $$;

revoke execute on function facturen.document_splitsen(uuid, jsonb) from public, anon;
grant execute on function facturen.document_splitsen(uuid, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
