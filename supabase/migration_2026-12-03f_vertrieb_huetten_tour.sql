-- ============================================================================
-- Migration 2026-12-03f: Hütten Auf-/Abbau mit mehreren Fahrzeugen
-- (Nutzer 2026-12-03: bis zu 2 Fahrzeuge fahren gleichzeitig unabhängige
-- Touren; der Logistik-Mitarbeiter plant für alle). Je Einsatz eine
-- Tour-Nummer (LKW 1, 2, ...). Bestehende Einsätze = Tour 1.
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

alter table public.vt_huette_einsatz add column if not exists tour smallint not null default 1;
alter table public.vt_huette_einsatz drop constraint if exists vt_huette_einsatz_tour_check;
alter table public.vt_huette_einsatz add constraint vt_huette_einsatz_tour_check check (tour between 1 and 4);
