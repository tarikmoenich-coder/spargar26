-- ============================================================================
-- Migration 2026-11-29: Wetter - Böen, Windrichtung und Wetterkürzel je Stunde.
--
-- Nutzer-Wunsch 2026-11-29 (7-Tage-Wetter auf der Startseite): Wind mit Böen
-- und Richtung (Folie/Vlies), Symbole auch für Gewitter und Nebel.
-- Alles aus derselben DWD-MOSMIX-Datei, die der wetter-poller schon lädt:
--   FX1 -> boeen_ms       stärkste Böe in der Stunde (m/s)
--   DD  -> wind_richtung  Windrichtung in Grad (0 = Nord, 90 = Ost)
--   ww  -> ww             signifikantes Wetter (WMO-Schlüssel 0-99,
--                         z. B. 45 Nebel, 61 Regen, 71 Schnee, 95 Gewitter)
--
-- Nur neue, leere Spalten; Leserechte gelten über die bestehende
-- Tabellen-Freigabe und Policy (wetter:L). Gefüllt werden sie ab der
-- nächsten DWD-Ausgabe (spätestens nach 6 Stunden). Der wetter-poller
-- läuft auch ohne diese Migration weiter (schreibt die Felder dann nicht).
--
-- Idempotent, in der Supabase SQL-Konsole ausführen.
-- ============================================================================

alter table public.wetter_stunde add column if not exists boeen_ms numeric(5, 2);
alter table public.wetter_stunde add column if not exists wind_richtung int;
alter table public.wetter_stunde add column if not exists ww int;

comment on column public.wetter_stunde.boeen_ms is 'DWD MOSMIX FX1: stärkste Böe in dieser Stunde, m/s';
comment on column public.wetter_stunde.wind_richtung is 'DWD MOSMIX DD: Windrichtung in Grad (0 = Nord)';
comment on column public.wetter_stunde.ww is 'DWD MOSMIX ww: signifikantes Wetter, WMO-Schlüssel 0-99';

-- Kontrolle: alle drei Spalten vorhanden?
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'wetter_stunde'
  and column_name in ('boeen_ms', 'wind_richtung', 'ww')
order by column_name;
