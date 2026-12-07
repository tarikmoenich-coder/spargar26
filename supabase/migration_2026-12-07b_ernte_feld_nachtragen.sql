-- ============================================================================
-- Migration 2026-12-07b: Feld einer Kiste nachtragen, wenn GPS erst kurz
-- NACH dem Kisten-Scan kommt
--
-- Nutzer-Vorgabe 2026-12-07: Box frisch eingeschaltet, Kiste gescannt bevor
-- die erste GPS-Position da ist -> feld_id blieb leer. Jetzt: Gibt es vor dem
-- Scan keine Position, zaehlt die ERSTE Position der Maschine innerhalb von
-- 5 Minuten NACH dem Scan.
--
-- Umsetzung: eigene Funktion, laeuft jede Minute per pg_cron (die Position
-- trifft oft erst nach der Scan-Verarbeitung ein, deshalb nachtraeglich).
-- ernte_scan_verarbeiten() bleibt unveraendert (Stand 2026-12-07).
-- Beruehrt nur Kisten der letzten 2 Tage mit maschine_id und ohne feld_id,
-- fuer die es VOR dem Scan keine Position gab (sonst haette der Processor
-- die schon genommen - eine dort leere feld_id = Maschine stand ausserhalb
-- jedes Feldes und bleibt so).
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

create or replace function ernte_kiste_feld_nachtragen()
returns integer
language plpgsql
set search_path = public
as $$
declare
  anzahl integer;
begin
  with kandidat as (
    select z.id,
      (select p.feld_id from ernte_position p
       where p.maschine_id = z.maschine_id
         and p.zeitpunkt > z.befuellt_am
         and p.zeitpunkt <= z.befuellt_am + interval '5 minutes'
       order by p.zeitpunkt asc
       limit 1) as feld_id
    from ernte_kiste_zyklus z
    where z.feld_id is null
      and z.maschine_id is not null
      and z.befuellt_am is not null
      and z.befuellt_am > now() - interval '2 days'
      and not exists (
        select 1 from ernte_position p0
        where p0.maschine_id = z.maschine_id
          and p0.zeitpunkt <= z.befuellt_am
      )
  )
  update ernte_kiste_zyklus z
  set feld_id = k.feld_id
  from kandidat k
  where z.id = k.id and k.feld_id is not null;

  get diagnostics anzahl = row_count;
  return anzahl;
end;
$$;

revoke execute on function ernte_kiste_feld_nachtragen() from public, anon, authenticated;

select cron.schedule(
  'ernte-kiste-feld-nachtragen',
  '* * * * *',
  $$ select ernte_kiste_feld_nachtragen(); $$
);

-- Kontrolle (nach einer Minute): Kiste K-003988 von heute (Scan 17:13:59,
-- erste Position 17:16:53 -> im 5-Minuten-Fenster) sollte "Hofstelle" haben.
-- select z.id, z.tag_uid, z.befuellt_am, f.bezeichnung
-- from ernte_kiste_zyklus z left join feld f on f.id = z.feld_id
-- where z.befuellt_am > now() - interval '1 day' order by z.id desc;
