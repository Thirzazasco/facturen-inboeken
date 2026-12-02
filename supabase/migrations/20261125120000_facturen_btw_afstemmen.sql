-- Btw-regels van een uitgelezen factuur automatisch laten aansluiten op de totalen van de factuur.
-- 1) Ontbreekt het 0%-tarief ("Geen", vrijgesteld, verlegd): aanvullen voor het verschil in grondslag (zoals eerder).
-- 2) Afrondingsverschil: leveranciers ronden btw per regel af, dus de btw per tarief wijkt een paar cent af van
--    grondslag x percentage (AH: 9% van 112,15 = 10,09, op de factuur 10,11). Het btw-totaal van de factuur is leidend
--    (totaal incl. min totaal excl.); een verschil van hoogstens 5 cent gaat naar de btw-regel met de grootste grondslag,
--    zoals een boekhouder dat ook doet. Grotere verschillen worden niet gemaskeerd en blijven als melding staan.
-- Alleen bij een factuur waarvan de grondslagen optellen tot het totaal excl.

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
  v_btw numeric;
  v_doel numeric;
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
  if v_verschil > 0
     and not exists (select 1 from facturen.btwregels where factuur_id = p_factuur and coalesce(btw_pct, 0) = 0)
     and abs(f.totaal_incl - f.totaal_excl - coalesce(f.totaal_btw, 0)) <= 0.02 then
    insert into facturen.btwregels (factuur_id, regelnr, btw_pct, bedrag_excl, btw_bedrag)
    values (p_factuur, v_max + 1, 0, v_verschil, 0);
    v_grondslag := v_grondslag + v_verschil;
  end if;

  -- 2. Afrondingsverschil in de btw.
  if abs(v_grondslag - f.totaal_excl) > 0.01 then return; end if;
  v_doel := round(f.totaal_incl - f.totaal_excl, 2);
  select coalesce(sum(btw_bedrag), 0) into v_btw from facturen.btwregels where factuur_id = p_factuur;
  v_verschil := round(v_doel - v_btw, 2);

  if v_verschil <> 0 and abs(v_verschil) <= 0.05 then
    select id into v_regel from facturen.btwregels
     where factuur_id = p_factuur and coalesce(btw_pct, 0) > 0
     order by bedrag_excl desc, regelnr
     limit 1;
    if v_regel is not null then
      update facturen.btwregels set btw_bedrag = round(btw_bedrag + v_verschil, 2) where id = v_regel;
      v_verschil := 0;
    end if;
  end if;

  -- Sluit het nu aan, dan is het btw-totaal van de factuur ook gelijk aan de som van de regels.
  if v_verschil = 0 and f.totaal_btw is distinct from v_doel then
    update facturen.facturen set totaal_btw = v_doel where id = p_factuur;
  end if;
end $$;

revoke all on function facturen.btw_afstemmen(uuid) from public;

-- De bestaande aanroepen (trigger bij mail-facturen en uitlezing_toepassen bij uploads) gebruiken de oude naam; die doet nu hetzelfde.
create or replace function facturen.btw_nulregel_aanvullen(p_factuur uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  select facturen.btw_afstemmen(p_factuur);
$$;
