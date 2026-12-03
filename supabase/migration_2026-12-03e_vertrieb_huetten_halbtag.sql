-- ============================================================================
-- Migration 2026-12-03e: Hütten Auf-/Abbau nach Vormittag / Nachmittag
-- (Nutzer 2026-12-03: Tagesplanung des Logistik-Mitarbeiters in Vormittag und
-- Nachmittag aufteilen). Werte wie im Grundplan: 'VM' / 'NM'.
-- Bestehende Einsätze landen im Vormittag. Jede Anweisung einzeln wiederholbar.
-- ============================================================================

alter table public.vt_huette_einsatz add column if not exists halbtag text not null default 'VM';
alter table public.vt_huette_einsatz drop constraint if exists vt_huette_einsatz_halbtag_check;
alter table public.vt_huette_einsatz add constraint vt_huette_einsatz_halbtag_check check (halbtag in ('VM', 'NM'));
