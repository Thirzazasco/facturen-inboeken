-- Na "Verwerken" maakt n8n een concept-inkoopfactuur in Business Central.
--  * extra BC-velden op facturen (document-id, omgeving, claim tegen dubbel verwerken, info)
--  * historie van een factuur (uit het logboek) als functie voor de detailpagina
--  * twee acties voor een mislukte BC-aanmaak: opnieuw proberen / terug naar valideren
--    (de gewone RLS laat een gebruiker een goedgekeurde factuur niet meer aanpassen)

-- 1. Kolommen ---------------------------------------------------------------------------
alter table facturen.facturen
  add column if not exists bc_document_id uuid,          -- id van het concept in BC API v2.0
  add column if not exists bc_omgeving text,             -- BC-omgeving waarin het concept staat (Test / Production)
  add column if not exists bc_aangemaakt_op timestamptz, -- moment waarop n8n het concept aanmaakte
  add column if not exists bc_bezig_sinds timestamptz,   -- claim van n8n; voorkomt dubbel aanmaken
  add column if not exists bc_info text;                 -- bv. "1 regel zonder grootboek, regels afmaken in BC"

create index if not exists facturen_bc_document_idx on facturen.facturen (bc_document_nr) where bc_document_nr is not null;

-- 2. Historie ---------------------------------------------------------------------------
-- Eén rij per stap, afgeleid uit het logboek. door = naam/e-mail van de gebruiker, anders 'SYSTEM' (n8n).
create or replace function facturen.historie(p_factuur uuid)
returns table (tijdstip timestamptz, actie text, door text, opmerking text)
language sql stable
set search_path = ''
as $$
  with stappen as (
    select
      l.tijdstip,
      l.door as door_id,
      l.actie as logactie,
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
        when coalesce(l.nieuw ->> 'bc_fout', '') <> '' and l.nieuw ->> 'bc_fout' is distinct from l.oud ->> 'bc_fout' then
          'Fout bij aanmaken in boekhoudsysteem'
        when coalesce(l.oud ->> 'bc_fout', '') <> '' and coalesce(l.nieuw ->> 'bc_fout', '') = '' then
          'Opnieuw aangeboden aan boekhoudsysteem'
        else null
      end as label
    from facturen.logboek l
    where l.factuur_id = p_factuur and l.tabel = 'facturen'
  )
  select
    s.tijdstip,
    s.label,
    coalesce(g.naam, g.email, case when s.door_id is null then 'SYSTEM' else 'onbekend' end),
    case
      when s.label = 'Afgewezen' then s.nieuw ->> 'afwijsreden'
      when s.label = 'Fout bij aanmaken in boekhoudsysteem' then s.nieuw ->> 'bc_fout'
      when s.label = 'Gevalideerd' then nullif(trim(s.nieuw ->> 'opmerking'), '')
      when s.label = 'Opgeslagen in boekhoudsysteem' then s.nieuw ->> 'bc_document_nr'
    end
  from stappen s
  left join facturen.gebruikers g on g.user_id = s.door_id
  where s.label is not null
  order by s.tijdstip desc;
$$;

revoke execute on function facturen.historie(uuid) from public, anon;
grant execute on function facturen.historie(uuid) to authenticated, service_role;

-- 3. Mislukte BC-aanmaak ----------------------------------------------------------------
-- Opnieuw proberen: n8n pakt de factuur bij de volgende run weer op.
create or replace function facturen.bc_opnieuw(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not facturen.mag_wijzigen() then
    raise exception 'Geen rechten';
  end if;
  update facturen.facturen
     set bc_fout = null, bc_bezig_sinds = null
   where id = p_id and status = 'goedgekeurd' and bc_document_id is null;
  if not found then
    raise exception 'Deze factuur kan niet opnieuw worden aangeboden';
  end if;
end $$;

-- Terug naar valideren zolang er nog géén concept in BC staat.
create or replace function facturen.bc_terug_naar_valideren(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not facturen.mag_wijzigen() then
    raise exception 'Geen rechten';
  end if;
  update facturen.facturen
     set status = 'te_controleren', bc_fout = null, bc_bezig_sinds = null
   where id = p_id and status = 'goedgekeurd' and bc_document_id is null;
  if not found then
    raise exception 'Er staat al een concept in het boekhoudsysteem of de factuur is niet goedgekeurd';
  end if;
end $$;

revoke execute on function facturen.bc_opnieuw(uuid), facturen.bc_terug_naar_valideren(uuid) from public, anon;
grant execute on function facturen.bc_opnieuw(uuid), facturen.bc_terug_naar_valideren(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
