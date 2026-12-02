-- Historie: een factuur die in één keer geboekt en met betaalblokkade is vastgelegd heet "Geboekt en geblokkeerd"
-- (zoals "Geboektblokkeren" in Blue10). Zonder blokkade blijft het "Geboekt".
create or replace function facturen.historie(p_factuur uuid)
 returns table(tijdstip timestamp with time zone, actie text, door text, opmerking text, naar text)
 language sql
 stable
 set search_path to ''
as $function$
  with stappen as (
    select
      l.tijdstip,
      l.door as door_id,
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
            when 'geboekt'       then
              case when coalesce(l.nieuw ->> 'bc_blokkade', '') <> '' then 'Geboekt en geblokkeerd' else 'Geboekt' end
            when 'afgewezen'     then 'Afgewezen'
            when 'geen_factuur'  then 'Geen factuur'
            else l.nieuw ->> 'status'
          end
        when l.nieuw ->> 'iban_vrijgegeven_op' is not null
             and l.nieuw ->> 'iban_vrijgegeven_op' is distinct from l.oud ->> 'iban_vrijgegeven_op' then
          'IBAN-wijziging vrijgegeven'
        when l.nieuw ->> 'dubbel_vrijgegeven_op' is not null
             and l.nieuw ->> 'dubbel_vrijgegeven_op' is distinct from l.oud ->> 'dubbel_vrijgegeven_op' then
          'Duplicaatmelding vrijgegeven'
        when coalesce(l.nieuw ->> 'bc_boek_fout', '') <> '' and l.nieuw ->> 'bc_boek_fout' is distinct from l.oud ->> 'bc_boek_fout' then
          'Fout bij boeken in boekhoudsysteem'
        when coalesce(l.nieuw ->> 'bc_fout', '') <> '' and l.nieuw ->> 'bc_fout' is distinct from l.oud ->> 'bc_fout' then
          'Fout bij aanmaken in boekhoudsysteem'
        when coalesce(l.oud ->> 'bc_fout', '') <> '' and coalesce(l.nieuw ->> 'bc_fout', '') = '' then
          'Opnieuw aangeboden aan boekhoudsysteem'
        else null
      end as label
    from facturen.logboek l
    where l.factuur_id = p_factuur and l.tabel = 'facturen'
  ),
  systeem as (
    select
      s.tijdstip,
      s.label as actie,
      coalesce(g.naam, g.email, case when s.door_id is null then 'SYSTEM' else 'onbekend' end) as door,
      case
        when s.label = 'Afgewezen' then s.nieuw ->> 'afwijsreden'
        when s.label = 'Fout bij aanmaken in boekhoudsysteem' then s.nieuw ->> 'bc_fout'
        when s.label = 'Fout bij boeken in boekhoudsysteem' then s.nieuw ->> 'bc_boek_fout'
        when s.label = 'Gevalideerd' then nullif(trim(s.nieuw ->> 'opmerking'), '')
        when s.label = 'Opgeslagen in boekhoudsysteem' then s.nieuw ->> 'bc_document_nr'
        when s.label = 'Geboekt en geblokkeerd'
          then 'Betaalblokkade: ' || (s.nieuw ->> 'bc_blokkade')
        when s.label = 'IBAN-wijziging vrijgegeven' then
          'Nieuw IBAN ' || coalesce(s.nieuw ->> 'leverancier_iban', '') || ' (was ' || coalesce(s.nieuw ->> 'iban_referentie', 'onbekend')
          || '), telefonisch bevestigd met ' || coalesce(s.nieuw ->> 'iban_gebeld_met', '?')
          || ': ' || coalesce(s.nieuw ->> 'iban_vrijgave_notitie', '')
        when s.label = 'Duplicaatmelding vrijgegeven' then
          coalesce(s.nieuw ->> 'dubbel_info', '') || ' - reden: ' || coalesce(s.nieuw ->> 'dubbel_vrijgave_reden', '')
      end as opmerking,
      null::text as naar
    from stappen s
    left join facturen.gebruikers g on g.user_id = s.door_id
    where s.label is not null
  ),
  route as (
    select
      a.tijdstip,
      case a.actie
        when 'opsturen' then 'Opgestuurd'
        when 'goedkeuren' then 'Goedgekeurd'
        when 'terugsturen' then 'Teruggestuurd'
        when 'boeken_blokkeren' then 'Boeken en blokkeren'
        else 'Opmerking'
      end as actie,
      coalesce(a.van_code, 'onbekend') as door,
      a.opmerking,
      a.naar_code as naar
    from facturen.route_acties a
    where a.factuur_id = p_factuur
  )
  select * from (select * from systeem union all select * from route) h
  order by h.tijdstip desc;
$function$;
