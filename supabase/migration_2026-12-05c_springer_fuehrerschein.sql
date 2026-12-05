-- ============================================================================
-- Migration 2026-12-05c: Führerschein der Springer an die Vertriebsplanung
--
-- Nutzer 2026-12-05: "Führerschein kommt nicht mit beim Springer". In der
-- Landwirtschaft steht der Führerschein meist als Dokument (Führerschein-
-- Kopie mit Klassen) in der Personalakte - die ist für Vertriebsplaner
-- (Bereichs-Grenze) nicht sichtbar. vt_springer() meldet deshalb jetzt
-- "hat Führerschein", wenn der Haken gesetzt ist ODER eine Führerschein-
-- Kopie mit Klassen vorliegt. Weitergegeben wird nur ja/nein, kein Dokument.
--
-- Nur diese eine Funktion; wiederholbar.
-- ============================================================================

create or replace function public.vt_springer()
returns table (id uuid, personal_nr text, name text, vorname text, aktiv boolean, fuehrerschein_b boolean, geschlecht text, bereich text)
language sql stable security definer
set search_path = public
as $$
  select e.id, e.personal_nr, e.name, e.vorname, e.aktiv,
         coalesce(e.fuehrerschein_b, false) or exists (
           select 1 from employee_documents d
            where d.employee_id = e.id
              and d.kategorie = 'Führerschein Kopie'
              and cardinality(coalesce(d.fuehrerschein_kategorien, '{}')) > 0),
         e.geschlecht::text, e.bereich
    from employees e
   where e.springer and e.bereich <> 'VT'
     and public.vt_darf(false)
$$;
revoke all on function public.vt_springer() from public, anon;
grant execute on function public.vt_springer() to authenticated;

-- Kontrolle: Springer mit Führerschein
select count(*) filter (where f.hat_fs) as mit_fuehrerschein, count(*) as springer
  from public.employees e
  cross join lateral (select coalesce(e.fuehrerschein_b, false) or exists (
           select 1 from public.employee_documents d
            where d.employee_id = e.id and d.kategorie = 'Führerschein Kopie'
              and cardinality(coalesce(d.fuehrerschein_kategorien, '{}')) > 0) as hat_fs) f
 where e.springer and e.bereich <> 'VT';
