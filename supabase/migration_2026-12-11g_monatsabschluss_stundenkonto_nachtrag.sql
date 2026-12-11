-- ============================================================================
-- Migration 2026-12-11g: Nachtrag zu 2026-12-11f (Monatsabschluss je Bereich)
--
-- 12-11f brach beim Umstellen von stundenkonto_buchen ab ("Monatsprüfung
-- nicht eindeutig gefunden"): die Live-Funktionen enthalten Windows-
-- Zeilenumbrüche (\r\n), die Suche erwartete \n. Nichts war geändert.
-- Hier dieselbe Umstellung, aber Leerraum/Zeilenumbrüche tolerant
-- (Muster mit \s+). Weiterhin Abbruch, wenn die Stelle nicht genau einmal
-- vorkommt. Wiederholbar (erkennt bereits umgestellte Funktionen).
-- Am Ende: Kontrollabfrage.
-- ============================================================================

do $$
declare
  v_fn regprocedure;
  v_def text;
  v_alt text;
  v_neu text;
  v_muster text;
  v_n int;
begin
  for v_fn, v_alt, v_neu in
    select 'public.stundenkonto_buchen(uuid, integer, date, numeric, text, text)'::regprocedure,
           'if exists ( select 1 from periods p where p.saison_jahr = extract(year from p_datum)::int and p.monat = extract(month from p_datum)::int and p.gesperrt = true ) then',
           'if public.monat_gesperrt(p_employee_id, p_datum) then'
    union all
    select 'public.stundenkonto_datum_setzen(bigint, date)'::regprocedure,
           'if p_datum <> v_bewegung.datum and exists ( select 1 from periods p where p.gesperrt = true and ( (p.saison_jahr = extract(year from p_datum)::int and p.monat = extract(month from p_datum)::int) or (p.saison_jahr = extract(year from v_bewegung.datum)::int and p.monat = extract(month from v_bewegung.datum)::int) ) ) then',
           'if p_datum <> v_bewegung.datum and (public.monat_gesperrt(v_bewegung.employee_id, p_datum) or public.monat_gesperrt(v_bewegung.employee_id, v_bewegung.datum)) then'
  loop
    v_def := pg_get_functiondef(v_fn);
    if position('monat_gesperrt' in v_def) > 0 then
      raise notice '% prüft schon je Bereich.', v_fn;
      continue;
    end if;
    -- Sonderzeichen maskieren, dann jeden Leerraum als \s* bzw. \s+ zulassen
    v_muster := regexp_replace(v_alt, '([().*+?\[\]{}|^$\\])', '\\\1', 'g');
    v_muster := regexp_replace(v_muster, ' ', '\\s*', 'g');
    select count(*) into v_n from regexp_matches(v_def, v_muster, 'g');
    if v_n <> 1 then
      raise exception '%: Monatsprüfung % mal gefunden (erwartet 1) - nichts geändert, bitte Claude melden', v_fn, v_n;
    end if;
    execute regexp_replace(v_def, v_muster, v_neu);
    raise notice '% umgestellt.', v_fn;
  end loop;
end $$;

-- Kontrolle: beide Zeilen sollten "true" zeigen, periods_write das neue Recht
select p.proname, pg_get_functiondef(p.oid) like '%monat_gesperrt%' as je_bereich
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('stundenkonto_buchen', 'stundenkonto_datum_setzen')
union all
select 'policy periods_write', coalesce(qual, '') like '%lohn.monatsabschluss%'
  from pg_policies where schemaname = 'public' and tablename = 'periods' and policyname = 'periods_write';
