-- Vertrieb Paket 5 (Straßenrouten), Nutzer 2026-12-03: Aus- und Einladen
-- braucht an jedem Halt ein paar Minuten, bevor das Auto weiterfährt.
-- Ausladezeit je Stand in Minuten, Startwert 15 für alle (Nutzer-Vorgabe).
-- Die Ankunftszeiten (Touren, Grundplan) rechnen: Abfahrt Hof + Fahrzeit
-- + Ausladezeit aller vorherigen Halte.
-- Schreiben wie die übrigen Standdaten über die bestehenden Policies auf
-- vt_stand; keine neuen Rechte.

alter table public.vt_stand
  add column if not exists ausladen_min smallint not null default 15;

alter table public.vt_stand
  drop constraint if exists vt_stand_ausladen_min_check;

alter table public.vt_stand
  add constraint vt_stand_ausladen_min_check check (ausladen_min between 0 and 120);
