-- Nieuwe tabellen kregen geen rechten voor de app (permission denied for table grootboekrekeningen).
-- RLS bepaalt daarna wie wat mag.
grant select on facturen.grootboekrekeningen to authenticated;
grant select, insert, update, delete on facturen.codeerregels to authenticated;
grant all on facturen.grootboekrekeningen, facturen.codeerregels to service_role;
notify pgrst, 'reload schema';
