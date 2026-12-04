-- ============================================================================
-- Migration 2026-12-04b: Google-Zugang + Sende-Protokoll (Google-Abgleich Stufe 2/3)
--
-- Nutzer 2026-12-04: Google hat den API-Zugang freigegeben (Projekt
-- 962981829939). Die App verbindet sich einmal mit dem Google-Konto, das
-- Inhaber der Unternehmensprofile ist.
--
--   google_zugang         genau eine Zeile: dauerhafter Google-Zugang,
--                         VERSCHLÜSSELT (AES-256-GCM, Schlüssel nur in der
--                         Vercel-Umgebung abgeleitet) - ohne den Server-
--                         Schlüssel und das Client-Geheimnis wertlos.
--                         Kein Änderungsprotokoll-Trigger (kein Schlüssel-
--                         material ins audit_log).
--   vt_google_protokoll   jedes Senden / jeder Probelauf an Google je Stand
--
-- Rechte: Zugang lesen = Vertriebsplanung (zum Senden nötig, verschlüsselt),
-- verbinden / trennen = nur Admin. Protokoll wie die Vertriebstabellen.
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

create table if not exists public.google_zugang (
  id smallint primary key default 1 check (id = 1),
  token_verschluesselt text not null,
  konto text,
  verbunden_am timestamptz not null default now(),
  verbunden_von uuid references public.profiles (id) on delete set null default auth.uid()
);

alter table public.google_zugang enable row level security;
drop policy if exists "google_zugang_lesen" on public.google_zugang;
create policy "google_zugang_lesen" on public.google_zugang for select to authenticated
  using ((select public.is_admin()) or (select public.vt_darf(false)));
drop policy if exists "google_zugang_pflegen" on public.google_zugang;
create policy "google_zugang_pflegen" on public.google_zugang for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
revoke all on public.google_zugang from anon;
grant select, insert, update, delete on public.google_zugang to authenticated;

create table if not exists public.vt_google_protokoll (
  id bigint generated always as identity primary key,
  stand_id bigint references public.vt_stand (id) on delete cascade,
  zeitpunkt timestamptz not null default now(),
  von uuid references public.profiles (id) on delete set null default auth.uid(),
  probelauf boolean not null default false,
  ok boolean not null,
  meldung text,
  gesendet jsonb
);
create index if not exists idx_vt_google_protokoll_stand on public.vt_google_protokoll (stand_id, zeitpunkt desc);

alter table public.vt_google_protokoll enable row level security;
drop policy if exists "vt_lesen" on public.vt_google_protokoll;
create policy "vt_lesen" on public.vt_google_protokoll for select to authenticated
  using ((select public.vt_darf(false)));
drop policy if exists "vt_schreiben" on public.vt_google_protokoll;
create policy "vt_schreiben" on public.vt_google_protokoll for insert to authenticated
  with check ((select public.vt_darf(true)));
revoke all on public.vt_google_protokoll from anon;
grant select, insert on public.vt_google_protokoll to authenticated;
