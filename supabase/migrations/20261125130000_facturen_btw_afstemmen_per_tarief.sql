-- Vervolg op facturen_btw_afstemmen. Het uitlezen blijft soms de btw per tarief verkeerd lezen terwijl het totaal klopt
-- (AH: 21,66 en 10,01 in plaats van 21,56 en 10,11; samen toch 31,67). Daarom nu per tarief controleren:
-- de btw per tarief wordt berekend uit grondslag x percentage (afgerond op 2 decimalen). Komt de som daarvan binnen
-- 5 cent uit op het btw-totaal van de factuur (totaal incl. min totaal excl.), dan wordt de btw per tarief daaruit gezet
-- en gaat het restverschil (afronding per regel) naar het tarief met de grootste grondslag. Zo is de uitkomst gelijk aan
-- wat de leverancier afdrukt (AH: 21,56 en 10,11). Past het niet binnen 5 cent, dan blijven de uitgelezen bedragen staan
-- en blijft de melding in Valideren zichtbaar.

create or replace function facturen.btw_afstemmen(p_factuur uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  f facturen.facturen;
  v_aantal int;
  v_grondslag numeric;
  v_max int;
  v_verschil numeric;
  v_doel numeric;
  v_verwacht numeric;
  v_huidig numeric;
  v_afwijking numeric;
  v_regel uuid;
begin
  select * into f from facturen.facturen where id = p_factuur;
  if not found or f.totaal_excl is null or f.totaal_incl is null then return; end if;

  select count(*), coalesce(sum(bedrag_excl), 0), coalesce(max(regelnr), 0)
    into v_aantal, v_grondslag, v_max
    from facturen.btwregels where factuur_id = p_factuur;
  if v_aantal = 0 then return; end if;

  -- 1. Ontbrekend 0%-tarief.
  v_verschil := round(f.totaal_excl - v_grondslag, 2);
  -- (bij een creditnota zijn de bedragen negatief: het verschil moet hetzelfde teken hebben als het totaal)
  if abs(v_verschil) >= 0.01 and sign(v_verschil) = sign(f.totaal_excl)
     and not exists (select 1 from facturen.btwregels where factuur_id = p_factuur and coalesce(btw_pct, 0) = 0)
     and abs(f.totaal_incl - f.totaal_excl - coalesce(f.totaal_btw, 0)) <= 0.02 then
    insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
    values (p_factuur, v_max + 1, 0, v_verschil, 0);
    v_grondslag := v_grondslag + v_verschil;
  end if;

  -- 2. Btw per tarief. Alleen als de grondslagen optellen tot het totaal excl. en alle tarieven een percentage hebben.
  if abs(v_grondslag - f.totaal_excl) > 0.01 then return; end if;
  if exists (select 1 from facturen.btwregels where factuur_id = p_factuur and btw_pct is null) then return; end if;

  v_doel := round(f.totaal_incl - f.totaal_excl, 2);
  select coalesce(sum(round(coalesce(bedrag_excl, 0) * btw_pct / 100, 2)), 0),
         coalesce(sum(coalesce(btw_bedrag, 0)), 0),
         coalesce(max(abs(coalesce(btw_bedrag, 0) - round(coalesce(bedrag_excl, 0) * btw_pct / 100, 2))), 0)
    into v_verwacht, v_huidig, v_afwijking
    from facturen.btwregels where factuur_id = p_factuur;

  if abs(v_doel - v_huidig) < 0.005 and v_afwijking <= 0.03 then
    null;  -- Uitgelezen bedragen tellen op tot het btw-totaal en wijken per tarief hooguit een paar cent af van de berekening: laten staan.
  elsif abs(v_doel - v_verwacht) <= 0.05 then
    -- Berekende btw per tarief; het restverschil naar het tarief met de grootste grondslag.
    update facturen.btwregels set btw_bedrag = round(coalesce(bedrag_excl, 0) * btw_pct / 100, 2) where factuur_id = p_factuur;
    v_verschil := round(v_doel - v_verwacht, 2);
    if v_verschil <> 0 then
      select id into v_regel from facturen.btwregels
       where factuur_id = p_factuur and btw_pct > 0
       order by abs(bedrag_excl) desc, regelnr
       limit 1;
      if v_regel is null then return; end if;
      update facturen.btwregels set btw_bedrag = round(btw_bedrag + v_verschil, 2) where id = v_regel;
    end if;
  elsif abs(v_doel - v_huidig) <= 0.05 and v_doel <> v_huidig then
    -- Berekening past niet bij het totaal (veel regels met eigen afronding?): alleen het afrondingsverschil verplaatsen.
    select id into v_regel from facturen.btwregels
     where factuur_id = p_factuur and btw_pct > 0
     order by abs(bedrag_excl) desc, regelnr
     limit 1;
    if v_regel is null then return; end if;
    update facturen.btwregels set btw_bedrag = round(btw_bedrag + (v_doel - v_huidig), 2) where id = v_regel;
  elsif v_doel <> v_huidig then
    return;  -- verschil te groot: niet maskeren
  end if;

  if f.totaal_btw is distinct from v_doel then
    update facturen.facturen set totaal_btw = v_doel where id = p_factuur;
  end if;
end $$;
