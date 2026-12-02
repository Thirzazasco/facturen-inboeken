alter table facturen.factuurregels drop constraint if exists factuurregels_regeltype_check;
alter table facturen.factuurregels
  add constraint factuurregels_regeltype_check
  check (regeltype in ('grootboek', 'artikel', 'resource', 'vast_activum', 'toeslag_artikel', 'toewijzingsrekening', 'opmerking'));
notify pgrst, 'reload schema';
