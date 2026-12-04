-- ============================================================================
-- Migration 2026-12-04: Google-Abgleich der Stände (Öffnungszeiten)
-- (docs: Memory "Google-Business-Abgleich", Nutzer 2026-12-04).
--
-- Die App ist die einzige Quelle für Öffnungszeiten und offen/zu der Stände;
-- Google soll genau das zeigen. Bis die Google-Schnittstelle freigeschaltet
-- ist, wird von Hand übertragen - die Seite Vertrieb → Google zeigt je Stand
-- den Soll-Stand und ob er sich seit dem letzten Übertragen geändert hat.
--
--   vt_stand.google_id     Unternehmensprofil-ID des Google-Standorts
--                          (nur Ziffern), leer = noch nicht zugeordnet
--   vt_google_abgleich     je Stand der zuletzt übertragene Stand (jsonb) -
--                          Vergleich "seit dem letzten Abgleich geändert".
--                          Verlauf steht im Änderungsprotokoll (audit).
--
-- Keine Zugangsdaten in der Datenbank: Google-Schlüssel kommen später nur in
-- die Vercel-Umgebung.
-- Rechte wie die übrigen Vertriebstabellen (vt_darf).
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

alter table public.vt_stand add column if not exists google_id text;
alter table public.vt_stand drop constraint if exists vt_stand_google_id_format;
alter table public.vt_stand add constraint vt_stand_google_id_format
  check (google_id is null or google_id ~ '^[0-9]{5,30}$');
create unique index if not exists vt_stand_google_id_eindeutig
  on public.vt_stand (google_id) where google_id is not null;

create table if not exists public.vt_google_abgleich (
  id bigint generated always as identity primary key,
  stand_id bigint not null unique references public.vt_stand (id) on delete cascade,
  soll jsonb not null,
  art text not null default 'manuell' check (art in ('manuell', 'api')),
  uebertragen_am timestamptz not null default now(),
  uebertragen_von uuid references public.profiles (id) default auth.uid()
);

alter table public.vt_google_abgleich enable row level security;
drop policy if exists "vt_lesen" on public.vt_google_abgleich;
create policy "vt_lesen" on public.vt_google_abgleich for select to authenticated
  using ((select public.vt_darf(false)));
drop policy if exists "vt_pflegen" on public.vt_google_abgleich;
create policy "vt_pflegen" on public.vt_google_abgleich for all to authenticated
  using ((select public.vt_darf(true)))
  with check ((select public.vt_darf(true)));
revoke all on public.vt_google_abgleich from anon;
grant select, insert, update, delete on public.vt_google_abgleich to authenticated;
drop trigger if exists trg_audit_vt_google_abgleich on public.vt_google_abgleich;
create trigger trg_audit_vt_google_abgleich after insert or update or delete on public.vt_google_abgleich
  for each row execute function public.write_audit_log();
