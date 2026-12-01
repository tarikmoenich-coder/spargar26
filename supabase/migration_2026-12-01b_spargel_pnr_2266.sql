-- ============================================================================
-- Migration 2026-12-01b: Spargelprämien 2026 - falsche Personalnummer
--
-- In der Excel "Spargelprämien 2026" stand bei Florin-Daniel Rezmives die
-- Personalnummer 2266; in der App wird er unter 2048 geführt (Nutzer
-- 2026-12-01). Die importierten Zeilen mit 2266 hatten deshalb keine Person.
-- Hier werden sie ihm zugeordnet und die Personalnummer auf 2048 gesetzt.
-- Ursprüngliche Excel-Nummer: 2266.
--
-- Ein DO-Block: prüft vorher, dass 2048 genau eine Person ist und
-- Rezmives heißt; sonst wird nichts geändert. Wiederholbar.
-- ============================================================================

do $$
declare
  v_id uuid;
  v_name text;
  v_anz int;
  v_doppelt int;
begin
  select count(*) into v_anz from public.employees where personal_nr = '2048';
  if v_anz <> 1 then
    raise exception 'Personalnummer 2048: % Personen gefunden, erwartet genau 1', v_anz;
  end if;
  select id, name || ', ' || vorname into v_id, v_name from public.employees where personal_nr = '2048';
  if v_name not ilike '%rezmives%' then
    raise exception 'Personalnummer 2048 ist "%", nicht Rezmives - abgebrochen', v_name;
  end if;

  -- Hat 2048 schon Spargelzeilen am selben Tag und Feld? Dann nicht still
  -- zusammenlegen, sondern abbrechen und nachsehen.
  select count(*) into v_doppelt
    from public.spargel_tag a
    join public.spargel_tag b on b.datum = a.datum and b.employee_id = v_id
                             and b.feld_id is not distinct from a.feld_id
   where a.personal_nr = '2266' and a.employee_id is null and a.gruppe is null;
  if v_doppelt > 0 then
    raise exception '% Zeilen: 2048 hat am selben Tag/Feld schon Spargeldaten - abgebrochen', v_doppelt;
  end if;

  update public.spargel_tag
     set employee_id = v_id, personal_nr = '2048'
   where personal_nr = '2266' and employee_id is null and gruppe is null;
  get diagnostics v_anz = row_count;
  raise notice '% Zeilen % zugeordnet', v_anz, v_name;
end $$;

-- Kontrolle: 2266 offen = 0, Zeilen/kg/Prämie jetzt bei 2048
select
  (select count(*) from public.spargel_tag where personal_nr = '2266' and employee_id is null) as offen_2266,
  count(*) as tage_2048, sum(kg) as kg_2048, round(sum(praemie), 2) as praemie_2048
  from public.spargel_praemie_tag
 where personal_nr = '2048' and saison_jahr = 2026;
