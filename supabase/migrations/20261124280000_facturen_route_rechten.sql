-- Toegangsrechten op de tabellen van de route en het gebruikersbeheer (RLS bepaalt daarbovenop wie wat mag).
grant select, insert, update, delete on facturen.route_ontvangers to authenticated;
grant select on facturen.route_acties to authenticated;
grant select, insert, delete on facturen.groepsleden to authenticated;
grant select, insert, delete on facturen.bedrijfsrechten to authenticated;

grant all on facturen.route_ontvangers, facturen.route_acties, facturen.groepsleden, facturen.bedrijfsrechten to service_role;
grant usage, select on all sequences in schema facturen to service_role;

notify pgrst, 'reload schema';
