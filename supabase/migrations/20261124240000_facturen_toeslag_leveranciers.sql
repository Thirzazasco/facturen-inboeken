-- Leveranciers waarvan de regels altijd een Toeslag (artikel) zijn (bv. transport): de app zet de regels van een nieuwe factuur
-- van deze leverancier om naar één Toeslag-regel met deze code. De toewijzing aan ontvangsten doet de inkoopadministratie in BC.

create table if not exists facturen.toeslag_leveranciers (
  bc_bedrijf text not null,
  bc_crediteur_nr text not null,
  toeslag_code text not null,
  samenvoegen boolean not null default true,
  aangemaakt_op timestamptz not null default now(),
  aangemaakt_door uuid default auth.uid(),
  primary key (bc_bedrijf, bc_crediteur_nr)
);
comment on table facturen.toeslag_leveranciers is 'Leveranciers waarvan de factuurregels een Toeslag (artikel) met vaste code zijn; samenvoegen = alle regels tot één regel per btw-percentage.';

alter table facturen.toeslag_leveranciers enable row level security;
drop policy if exists "lezen" on facturen.toeslag_leveranciers;
drop policy if exists "toevoegen" on facturen.toeslag_leveranciers;
drop policy if exists "wijzigen" on facturen.toeslag_leveranciers;
drop policy if exists "verwijderen" on facturen.toeslag_leveranciers;
create policy "lezen" on facturen.toeslag_leveranciers for select to authenticated using (facturen.mag_lezen());
create policy "toevoegen" on facturen.toeslag_leveranciers for insert to authenticated with check (facturen.mag_wijzigen());
create policy "wijzigen" on facturen.toeslag_leveranciers for update to authenticated using (facturen.mag_wijzigen()) with check (facturen.mag_wijzigen());
create policy "verwijderen" on facturen.toeslag_leveranciers for delete to authenticated using (facturen.mag_wijzigen());
grant select, insert, update, delete on facturen.toeslag_leveranciers to authenticated;
grant select on facturen.toeslag_leveranciers to service_role;
