-- Handmatig een inkoopfactuur toevoegen in de app, gekoppeld aan een administratie.
--  * documenten krijgen een bron (mail/upload), administratie en wie het heeft geüpload.
--  * Gebruikers met rol `crediteuren` mogen uploaden naar storage-map `handmatig/` en daarvoor een
--    document + een (lege) factuur in `te_controleren` aanmaken.

-- 1. Kolommen ---------------------------------------------------------------------------
alter table facturen.documenten
  add column if not exists bron text not null default 'mail',
  add column if not exists bc_bedrijf text references facturen.bedrijven (code),
  add column if not exists geupload_door uuid references auth.users (id) default auth.uid();

alter table facturen.documenten drop constraint if exists documenten_bron_check;
alter table facturen.documenten add constraint documenten_bron_check check (bron in ('mail', 'upload'));

create index if not exists documenten_bc_bedrijf_idx on facturen.documenten (bc_bedrijf);
create index if not exists documenten_geupload_door_idx on facturen.documenten (geupload_door);

-- Bestaande documenten: administratie overnemen van de mail.
update facturen.documenten d set bc_bedrijf = m.bc_bedrijf
from facturen.mails m where m.id = d.mail_id and d.bc_bedrijf is null;

-- 2. Rechten documenten -----------------------------------------------------------------
grant insert on facturen.documenten to authenticated;

drop policy if exists "uploaden" on facturen.documenten;
create policy "uploaden" on facturen.documenten
  for insert to authenticated
  with check (
    facturen.mag_wijzigen()
    and bron = 'upload'
    and mail_id is null
    and bc_bedrijf is not null
    and storage_pad like 'handmatig/%'
    and geupload_door = (select auth.uid())
  );

-- 3. Rechten facturen: een geüploade inkoopfactuur wordt een (lege) factuur in te_controleren ----
grant insert (id, document_id, status, bc_bedrijf, uitgelezen_met) on facturen.facturen to authenticated;

drop policy if exists "uploaden" on facturen.facturen;
create policy "uploaden" on facturen.facturen
  for insert to authenticated
  with check (
    facturen.mag_wijzigen()
    and status = 'te_controleren'
    and bc_bedrijf is not null
    and exists (
      select 1 from facturen.documenten d
      where d.id = document_id and d.bron = 'upload' and d.bc_bedrijf = facturen.bc_bedrijf)
  );

-- 4. Opslag: uploaden naar facturen/handmatig/... ----------------------------------------
drop policy if exists "facturen bucket uploaden" on storage.objects;
create policy "facturen bucket uploaden" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'facturen'
    and (storage.foldername(name))[1] = 'handmatig'
    and facturen.mag_wijzigen()
  );

notify pgrst, 'reload schema';
