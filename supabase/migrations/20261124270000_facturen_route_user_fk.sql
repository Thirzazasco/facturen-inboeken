-- Een uitgenodigde gebruiker koppelt zich bij de eerste login (toegang_claimen). Dat zet route_ontvangers.user_id; de rij in
-- facturen.gebruikers wordt pas daarna door de trigger gemaakt. De verwijzing moet dus naar auth.users, niet naar gebruikers.
alter table facturen.route_ontvangers drop constraint if exists route_ontvangers_user_id_fkey;
alter table facturen.route_ontvangers
  add constraint route_ontvangers_user_id_fkey foreign key (user_id) references auth.users (id) on delete set null;
notify pgrst, 'reload schema';
