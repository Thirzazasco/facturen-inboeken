-- Deel A: Veiligheidsinstellingen (aan/uit per controle) + IBAN-blokkade leest de schakelaar

create table if not exists facturen.veiligheidsinstellingen (
  sleutel               text primary key,
  naam                  text not null,
  omschrijving          text not null,
  aan                   boolean not null default true,
  volgorde              int not null default 0,
  bijgewerkt_op         timestamptz,
  bijgewerkt_door_naam  text,
  reden                 text
);

create table if not exists facturen.veiligheidsinstellingen_log (
  id          bigint generated always as identity primary key,
  sleutel     text not null,
  aan         boolean not null,
  reden       text,
  door_naam   text,
  tijdstip    timestamptz not null default now()
);

alter table facturen.veiligheidsinstellingen enable row level security;
alter table facturen.veiligheidsinstellingen_log enable row level security;
drop policy if exists lezen on facturen.veiligheidsinstellingen;
drop policy if exists lezen on facturen.veiligheidsinstellingen_log;
create policy lezen on facturen.veiligheidsinstellingen for select to authenticated using (facturen.mag_lezen());
create policy lezen on facturen.veiligheidsinstellingen_log for select to authenticated using (facturen.mag_lezen());
revoke all on facturen.veiligheidsinstellingen, facturen.veiligheidsinstellingen_log from anon, authenticated;
grant select on facturen.veiligheidsinstellingen, facturen.veiligheidsinstellingen_log to authenticated;
grant all on facturen.veiligheidsinstellingen, facturen.veiligheidsinstellingen_log to service_role;

insert into facturen.veiligheidsinstellingen (sleutel, naam, omschrijving, volgorde) values
  ('iban_controle', 'IBAN-controle',
   'Een IBAN op de factuur dat afwijkt van het bekende IBAN van de leverancier, of ongeldig is, blokkeert Verwerken tot een gebruiker het vrijgeeft met telefonische bevestiging.', 1),
  ('duplicaat_nummer', 'Dubbele factuur (zelfde nummer)',
   'Hetzelfde factuurnummer van dezelfde leverancier (hoofdletters, streepjes en voorloopnullen tellen niet mee) blokkeert Verwerken tot een gebruiker het vrijgeeft met een reden.', 2),
  ('duplicaat_bijna', 'Bijna-duplicaat (waarschuwing)',
   'Waarschuwing bij een bijna gelijke factuur: zelfde leverancier en bedrag met een factuurdatum binnen 3 dagen, of hetzelfde nummer op de cijfers na. Blokkeert niet.', 3)
on conflict (sleutel) do nothing;

create or replace function facturen.veiligheid_aan(p_sleutel text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select v.aan from facturen.veiligheidsinstellingen v where v.sleutel = p_sleutel), true);
$$;

create or replace function facturen.veiligheid_zetten(p_sleutel text, p_aan boolean, p_reden text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_naam text;
begin
  if not facturen.is_beheerder() then raise exception 'Alleen een beheerder mag veiligheidsinstellingen wijzigen'; end if;
  if not exists (select 1 from facturen.veiligheidsinstellingen where sleutel = p_sleutel) then
    raise exception 'Onbekende veiligheidsinstelling';
  end if;
  if not p_aan and coalesce(trim(p_reden), '') = '' then
    raise exception 'Geef een reden op om een controle uit te zetten';
  end if;
  select r.naam into v_naam from facturen.route_ontvangers r where r.user_id = auth.uid();
  update facturen.veiligheidsinstellingen
     set aan = p_aan, bijgewerkt_op = now(), bijgewerkt_door_naam = v_naam, reden = nullif(trim(p_reden), '')
   where sleutel = p_sleutel;
  insert into facturen.veiligheidsinstellingen_log (sleutel, aan, reden, door_naam)
  values (p_sleutel, p_aan, nullif(trim(p_reden), ''), v_naam);
end $$;

revoke all on function facturen.veiligheid_zetten(text, boolean, text) from public, anon;
grant execute on function facturen.veiligheid_zetten(text, boolean, text) to authenticated;

-- De IBAN-blokkade geldt alleen als de controle aan staat
create or replace function facturen.iban_blokkade()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'goedgekeurd' and old.status is distinct from 'goedgekeurd'
     and new.iban_status in ('afwijkend', 'ongeldig')
     and facturen.veiligheid_aan('iban_controle') then
    raise exception 'IBAN-controle: het IBAN op deze factuur is % (bekend IBAN: %). Geef de IBAN-wijziging eerst vrij.',
      case new.iban_status when 'ongeldig' then 'ongeldig' else 'afwijkend' end,
      coalesce(new.iban_referentie, 'onbekend');
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
