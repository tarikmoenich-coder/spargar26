-- ============================================================================
-- Migration 2027-01-02: Archiv der Wettervorhersagen für die Verkaufsstände
--
-- Plan: docs/verkaufssteuerung-plan.md (Paket 1, Abschnitt 3.2). Der
-- wetter-poller überschreibt wetter_stunde laufend und löscht alte Stunden.
-- Für die Verkaufssteuerung brauchen wir aber die Vorhersage, die abends bei
-- der Planung (ca. 22 Uhr) bekannt war. Deshalb archiviert der Poller ab jetzt
-- jede neue DWD-Ausgabe der Vorhersagepunkte, die Ständen zugeordnet sind. Er
-- speichert jeweils die ersten 48 Stunden ab der Ausgabezeit und löscht
-- nichts davon.
--
--   wetter_prognose_archiv  Station × Ausgabe × Stunde (nur Stand-Punkte)
--   wetter_prognose_stand   je Tag: welcher Stand hing an welcher Station
--                           (Stände können umziehen oder neue Punkte bekommen)
--
-- Nur der Poller schreibt (Service-Key). Lesen dürfen Vertrieb (Lesen) oder
-- das Wetter-Recht, wie bei wetter_stand. anon hat keinen Zugriff.
-- Der wetter-poller läuft auch ohne diese Migration weiter: Er meldet dann
-- nur, dass das Archiv fehlt. Jede Anweisung ist einzeln wiederholbar.
-- ============================================================================

create table if not exists public.wetter_prognose_archiv (
  station_id text not null,               -- DWD-Vorhersagepunkt (wetter_station.id), bewusst ohne FK
  ausgabe timestamptz not null,           -- DWD-Ausgabezeit (IssueTime, UTC)
  zeit timestamptz not null,              -- Ende der Stunde (UTC)
  t2m numeric(5, 2),
  regen_mm numeric(6, 2),
  regen_wahrsch int,
  sonne_min int,
  wolken_proz int,
  wind_ms numeric(5, 2),
  boeen_ms numeric(5, 2),
  ww int,
  primary key (station_id, ausgabe, zeit)
);
create index if not exists idx_wetter_prognose_archiv_zeit on public.wetter_prognose_archiv (zeit);

create table if not exists public.wetter_prognose_stand (
  datum date not null,                    -- Ortsdatum (Europe/Berlin) der Zuordnung
  stand_id bigint not null,               -- vt_stand.id, bewusst ohne FK (Archiv bleibt, auch wenn ein Stand gelöscht wird)
  station_id text not null,
  entfernung_km numeric(6, 1),
  primary key (datum, stand_id)
);

alter table public.wetter_prognose_archiv enable row level security;
alter table public.wetter_prognose_stand enable row level security;
revoke all on public.wetter_prognose_archiv, public.wetter_prognose_stand from anon;
revoke all on public.wetter_prognose_archiv, public.wetter_prognose_stand from authenticated;
grant select on public.wetter_prognose_archiv, public.wetter_prognose_stand to authenticated;

drop policy if exists wetter_prognose_archiv_lesen on public.wetter_prognose_archiv;
create policy wetter_prognose_archiv_lesen on public.wetter_prognose_archiv for select to authenticated
  using ((select public.vt_darf(false)) or (select public.darf('wetter:L')));

drop policy if exists wetter_prognose_stand_lesen on public.wetter_prognose_stand;
create policy wetter_prognose_stand_lesen on public.wetter_prognose_stand for select to authenticated
  using ((select public.vt_darf(false)) or (select public.darf('wetter:L')));
