-- Extra regelkolommen zoals in de Blue10-regelgrid: regeltype, korting en artikelnummer.
alter table facturen.factuurregels
  add column if not exists regeltype text not null default 'grootboek',
  add column if not exists korting_pct numeric,
  add column if not exists artikel_nr text;

alter table facturen.factuurregels drop constraint if exists factuurregels_regeltype_check;
alter table facturen.factuurregels
  add constraint factuurregels_regeltype_check check (regeltype in ('grootboek', 'artikel', 'opmerking'));

alter table facturen.factuurregels drop constraint if exists factuurregels_korting_check;
alter table facturen.factuurregels
  add constraint factuurregels_korting_check check (korting_pct is null or (korting_pct >= 0 and korting_pct <= 100));

-- Automatisch coderen alleen voor grootboekregels.
create or replace function facturen.factuurregel_codering()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  f facturen.facturen;
  v record;
begin
  if new.grootboekrekening is null and new.regeltype = 'grootboek' then
    select * into f from facturen.facturen where id = new.factuur_id;
    if f.bc_bedrijf is not null and f.bc_crediteur_nr is not null then
      select * into v from facturen.codering_voorstel(f.bc_bedrijf, f.bc_crediteur_nr) limit 1;
      if v.rekening is not null then
        new.grootboekrekening := v.rekening;
        new.voorstel_grootboek := v.rekening;
        new.voorstel_modus := v.modus;
        new.bron_codering := 'historie';
      end if;
    end if;
  end if;
  return new;
end $function$;

create or replace function facturen.codering_toepassen(p_factuur uuid)
returns integer language plpgsql security definer set search_path to '' as $function$
declare
  f facturen.facturen;
  v record;
  n int := 0;
begin
  if not (facturen.mag_wijzigen() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'Geen rechten';
  end if;
  select * into f from facturen.facturen where id = p_factuur;
  if not found or f.status <> 'te_controleren' or f.bc_bedrijf is null or f.bc_crediteur_nr is null then
    return 0;
  end if;
  select * into v from facturen.codering_voorstel(f.bc_bedrijf, f.bc_crediteur_nr) limit 1;
  if v.rekening is null then return 0; end if;
  update facturen.factuurregels r set
    grootboekrekening = v.rekening, voorstel_grootboek = v.rekening, voorstel_modus = v.modus, bron_codering = 'historie'
  where r.factuur_id = p_factuur and r.grootboekrekening is null and r.regeltype = 'grootboek';
  get diagnostics n = row_count;
  return n;
end $function$;

notify pgrst, 'reload schema';
