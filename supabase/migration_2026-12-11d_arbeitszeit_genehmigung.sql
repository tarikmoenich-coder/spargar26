-- ============================================================================
-- Migration 2026-12-11d: Genehmigte Zeiträume für längere Tagesarbeitszeit
-- (Vorschlag #14)
--
-- Nutzer 2026-12-11: Ohne Genehmigung gilt höchstens 10 Stunden je Tag. Die
-- Behörde genehmigt auf Antrag z.B. vom 1.4. bis 30.7. bis zu 12 Stunden -
-- nur in diesem Zeitraum darf das Stundenmonitoring 12 Stunden zulassen,
-- davor und danach prüft es auf 10.
--
--   arbeitszeit_genehmigung   Zeitraum, Höchststunden, optional nur ein
--                             Bereich (LW/VT; leer = alle), Aktenzeichen, Notiz
--   work_entries_ueber_grenze Stundeneinträge über der am Tag geltenden
--                             Grenze (10, in genehmigten Zeiträumen deren
--                             Höchststunden). security_invoker: es gelten
--                             die Rechte des Nutzers auf Stunden/Personal.
--
-- Rechte: lesen jeder aktive Nutzer (keine Personendaten), anlegen/ändern/
-- löschen nur mit controlling:S. Ohne Login nichts.
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- ============================================================================

create table if not exists public.arbeitszeit_genehmigung (
  id bigint generated always as identity primary key,
  von date not null,
  bis date not null,
  max_stunden numeric(4,2) not null default 12 check (max_stunden > 10 and max_stunden <= 24),
  bereich text check (bereich in ('LW', 'VT')),   -- null = alle Bereiche
  aktenzeichen text,
  notiz text,
  erstellt_von uuid default auth.uid() references public.profiles (id) on delete set null,
  erstellt_am timestamptz not null default now(),
  constraint arbeitszeit_genehmigung_zeitraum check (bis >= von)
);

alter table public.arbeitszeit_genehmigung enable row level security;

drop policy if exists "az_genehmigung_lesen" on public.arbeitszeit_genehmigung;
create policy "az_genehmigung_lesen" on public.arbeitszeit_genehmigung for select to authenticated
  using ((select public.hat_aktive_rolle()));

drop policy if exists "az_genehmigung_schreiben" on public.arbeitszeit_genehmigung;
create policy "az_genehmigung_schreiben" on public.arbeitszeit_genehmigung for all to authenticated
  using ((select public.darf_any(array['controlling:S'])))
  with check ((select public.darf_any(array['controlling:S'])));

revoke all on public.arbeitszeit_genehmigung from anon;
grant select, insert, update, delete on public.arbeitszeit_genehmigung to authenticated;

create or replace view public.work_entries_ueber_grenze
with (security_invoker = true) as
select w.id, w.employee_id, w.datum, w.stunden, w.version, w.markierung, w.notiz,
       e.personal_nr, e.name, e.vorname, e.bereich,
       g.grenze
  from public.work_entries w
  join public.employees e on e.id = w.employee_id
  cross join lateral (
    select coalesce(max(a.max_stunden), 10) as grenze
      from public.arbeitszeit_genehmigung a
     where w.datum between a.von and a.bis
       and (a.bereich is null or a.bereich = e.bereich)
  ) g
 where w.stunden > g.grenze;

revoke all on public.work_entries_ueber_grenze from anon;
grant select on public.work_entries_ueber_grenze to authenticated;
