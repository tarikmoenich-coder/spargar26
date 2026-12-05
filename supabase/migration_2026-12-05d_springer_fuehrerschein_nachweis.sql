-- ============================================================================
-- Migration 2026-12-05d: Springer - Führerschein-Haken und Nachweis getrennt
--
-- Nutzer 2026-12-05: Nachweis ist die Führerschein-Kopie in der
-- Personalakte; der Haken "Führerschein B" ist nur eine Planungsangabe, bis
-- die Kopie da ist. Die App zeigt das jetzt getrennt ("✓ Kopie" /
-- "angegeben"). vt_springer() liefert deshalb beides: fuehrerschein_b = nur
-- der Haken, fuehrerschein_nachweis = Kopie mit Klassen vorhanden (ja/nein,
-- das Dokument selbst bleibt für den Vertrieb gesperrt).
--
-- Ersetzt 2026-12-05c (wer die nicht eingespielt hat, braucht sie nicht).
-- Rückgabe ändert sich -> Funktion neu anlegen. Wiederholbar.
-- ============================================================================

drop function if exists public.vt_springer();
create function public.vt_springer()
returns table (id uuid, personal_nr text, name text, vorname text, aktiv boolean, fuehrerschein_b boolean,
               fuehrerschein_nachweis boolean, geschlecht text, bereich text)
language sql stable security definer
set search_path = public
as $$
  select e.id, e.personal_nr, e.name, e.vorname, e.aktiv, coalesce(e.fuehrerschein_b, false),
         exists (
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

-- Kontrolle (als Admin in der Konsole: vt_darf greift dort nicht, daher direkt)
select count(*) as springer,
       count(*) filter (where exists (
         select 1 from public.employee_documents d
          where d.employee_id = e.id and d.kategorie = 'Führerschein Kopie'
            and cardinality(coalesce(d.fuehrerschein_kategorien, '{}')) > 0)) as mit_kopie
  from public.employees e
 where e.springer and e.bereich <> 'VT';
