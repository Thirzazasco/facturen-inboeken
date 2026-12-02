-- Betaalstatus uit BC (crediteurpost niet meer open). Gevuld door de n8n-workflow Betaalstatus sync.
alter table facturen.facturen add column if not exists betaald_op timestamptz;
alter table facturen.facturen add column if not exists betaalstatus_gecontroleerd_op timestamptz;
comment on column facturen.facturen.betaald_op is 'Moment waarop de sync zag dat de crediteurpost in BC gesloten (betaald/vereffend) is';
comment on column facturen.facturen.betaalstatus_gecontroleerd_op is 'Laatste keer dat de sync de betaalstatus in BC controleerde';
notify pgrst, 'reload schema';
