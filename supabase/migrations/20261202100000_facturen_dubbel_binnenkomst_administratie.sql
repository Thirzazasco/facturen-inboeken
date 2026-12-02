-- Dubbele kopie bij binnenkomst niet aanmaken + administratie uit het factuuradres (02-12)
--
-- Aanleiding: dezelfde factuur komt via twee postbussen binnen (Danielle@agropa.nl mailt naar zowel
-- invoices@agropa.nl als invoices@zasco.nl). De duplicaatcontrole werkt alleen binnen één administratie en
-- de mailworkflow legt geen sha256 vast. Daarnaast bepaalde alleen de postbus de administratie, ook als op de
-- factuur duidelijk een ander bedrijf staat.
--
-- 1. documenten: bestand_hash (MD5-eTag uit Supabase Storage, geen extra werk in n8n) en dubbel_van. Hetzelfde
--    bestand dat al bij een factuur hoort wordt bij binnenkomst gemarkeerd (documenten-rij blijft bestaan, zodat de
--    mail als bekend telt en niet opnieuw wordt opgehaald).
-- 2. facturen (before insert, eerste trigger): a) factuur van een als dubbel gemarkeerd bestand: niet aanmaken
--    (return null) en in het logboek; b) administratie uit ai_ruw.afnemer (herkenning in bedrijven), terugval op
--    de postbus; c) zelfde leverancier + factuurnummer + totaal als een bestaande factuur in een willekeurige
--    administratie (niet afgewezen / geen factuur): niet aanmaken en in het logboek.
-- Alles in een exception-blok: een fout hier mag het binnenkomen van een factuur nooit laten mislukken.

alter table facturen.documenten
  add column if not exists bestand_hash text,
  add column if not exists dubbel_van uuid;

create index if not exists documenten_bestand_hash_idx
  on facturen.documenten (bestand_hash) where bestand_hash is not null;

alter table facturen.bedrijven
  add column if not exists herkenning text[] not null default '{}';

-- Woorden in de naam van de afnemer op de factuur waaraan we het bedrijf herkennen (kleine letters).
update facturen.bedrijven set herkenning = case code
    when 'zasco' then array['zasco']
    when 'agropa' then array['agropa']
    when 'dutchagro' then array['dutch agro', 'dutchagro', 'agro services']
    else herkenning end
 where herkenning = '{}';

-- Bestaande mail-documenten vergelijkbaar maken.
update facturen.documenten d
   set bestand_hash = o.metadata->>'eTag'
  from storage.objects o
 where o.bucket_id = 'facturen' and o.name = d.storage_pad
   and d.bestand_hash is null and d.mail_id is not null;

create or replace function facturen.document_dubbel_binnenkomst()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_orig uuid;
begin
  if new.mail_id is null then return new; end if;
  begin
    select o.metadata->>'eTag' into new.bestand_hash
      from storage.objects o where o.bucket_id = 'facturen' and o.name = new.storage_pad limit 1;
    if new.bestand_hash is not null then
      -- Alleen een origineel dat ook echt een factuur heeft opgeleverd.
      select d.id into v_orig from facturen.documenten d
       where d.bestand_hash = new.bestand_hash and d.id is distinct from new.id and d.dubbel_van is null
         and exists (select 1 from facturen.facturen f where f.document_id = d.id)
       order by d.aangemaakt_op limit 1;
      new.dubbel_van := v_orig;
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;

drop trigger if exists documenten_dubbel_binnenkomst on facturen.documenten;
create trigger documenten_dubbel_binnenkomst before insert on facturen.documenten
  for each row execute function facturen.document_dubbel_binnenkomst();

create or replace function facturen.factuur_binnenkomst()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_doc facturen.documenten;
  v_orig_id uuid;
  v_afnemer text;
  v_codes text[];
  v_van text;
  v_btw text := upper(regexp_replace(coalesce(new.leverancier_btw, ''), '[^A-Za-z0-9]', '', 'g'));
  v_nr text := facturen.factuurnummer_normaliseren(new.factuurnummer);
begin
  if new.document_id is null then return new; end if;
  select * into v_doc from facturen.documenten where id = new.document_id;
  if v_doc.id is null or v_doc.mail_id is null then return new; end if;   -- uploads: niet aanraken

  -- a) zelfde bestand is al eerder binnengekomen
  begin
    if v_doc.dubbel_van is not null then
      select f.id into v_orig_id from facturen.facturen f where f.document_id = v_doc.dubbel_van limit 1;
      insert into facturen.logboek (factuur_id, tabel, actie, nieuw)
      values (v_orig_id, 'facturen', 'dubbel_overgeslagen', jsonb_build_object(
        'reden', 'zelfde bestand', 'bestandsnaam', v_doc.bestandsnaam, 'document_id', new.document_id,
        'origineel_document', v_doc.dubbel_van, 'factuurnummer', new.factuurnummer, 'leverancier', new.leverancier_naam));
      return null;
    end if;
  exception when others then
    null;
  end;

  -- b) administratie uit het factuuradres, anders de postbus
  begin
    if new.bc_bedrijf is null then
      select m.bc_bedrijf into new.bc_bedrijf from facturen.mails m where m.id = v_doc.mail_id;
    end if;
    v_afnemer := lower(btrim(coalesce(new.ai_ruw->'afnemer'->>'naam', '')));
    if v_afnemer <> '' then
      select array_agg(b.code) into v_codes from facturen.bedrijven b
       where b.actief and exists (select 1 from unnest(b.herkenning) h where h <> '' and v_afnemer like '%' || lower(h) || '%');
      if coalesce(cardinality(v_codes), 0) = 1 and v_codes[1] is distinct from new.bc_bedrijf then
        v_van := new.bc_bedrijf;
        new.bc_bedrijf := v_codes[1];
        update facturen.documenten set bc_bedrijf = v_codes[1] where id = new.document_id;
        insert into facturen.logboek (factuur_id, tabel, actie, nieuw)
        values (new.id, 'facturen', 'administratie_uit_factuur', jsonb_build_object(
          'van', v_van, 'naar', v_codes[1], 'afnemer', new.ai_ruw->'afnemer'->>'naam'));
      end if;
    end if;
  exception when others then
    null;
  end;

  -- c) dezelfde factuur (leverancier + nummer + totaal) bestaat al, in welke administratie dan ook
  begin
    if new.status = 'te_controleren' and v_nr is not null and new.totaal_incl is not null then
      select f.id into v_orig_id from facturen.facturen f
       where f.id is distinct from new.id
         and f.status not in ('afgewezen', 'geen_factuur')
         and facturen.factuurnummer_normaliseren(f.factuurnummer) = v_nr
         and f.totaal_incl = new.totaal_incl
         and coalesce(f.is_creditnota, false) = coalesce(new.is_creditnota, false)
         and ((v_btw <> '' and upper(regexp_replace(coalesce(f.leverancier_btw, ''), '[^A-Za-z0-9]', '', 'g')) = v_btw)
              or (coalesce(btrim(new.leverancier_naam), '') <> ''
                  and lower(btrim(coalesce(f.leverancier_naam, ''))) = lower(btrim(new.leverancier_naam))))
       limit 1;
      if v_orig_id is not null then
        insert into facturen.logboek (factuur_id, tabel, actie, nieuw)
        values (v_orig_id, 'facturen', 'dubbel_overgeslagen', jsonb_build_object(
          'reden', 'zelfde leverancier, factuurnummer en totaal', 'bestandsnaam', v_doc.bestandsnaam,
          'document_id', new.document_id, 'factuurnummer', new.factuurnummer,
          'leverancier', new.leverancier_naam, 'administratie', new.bc_bedrijf));
        return null;
      end if;
    end if;
  exception when others then
    null;
  end;

  return new;
end $$;

-- Naam begint met 0 zodat deze trigger vóór facturen_aanvullen draait (alfabetische volgorde):
-- die zoekt de crediteur op in de administratie die hier wordt vastgesteld.
drop trigger if exists facturen_0_binnenkomst on facturen.facturen;
create trigger facturen_0_binnenkomst before insert on facturen.facturen
  for each row execute function facturen.factuur_binnenkomst();

notify pgrst, 'reload schema';
