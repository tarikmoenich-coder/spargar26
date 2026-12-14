-- ============================================================================
-- Migration 2026-12-14b: Soll je Einsatzbereich GESAMT statt je Herkunft.
--
-- Nutzer-Rückmeldung 2026-12-14 (nach migration_2026-12-14_...): die
-- Tabelle Herkunft × Einsatzbereich ist zu kompliziert. Gewünscht ist EIN
-- Soll je Einsatzbereich und Saison über alle Herkünfte - eingetragen neben
-- den Saisonzeiträumen der Einsatzbereiche.
--
--   * Neue Tabelle einsatzbereich_soll (saison_jahr, einsatzbereich,
--     soll_anzahl). Bewusst NICHT als Spalte in einsatzbereich_zeitraum:
--     dort sind von/bis Pflicht (ein Soll ohne festen Zeitraum soll gehen)
--     und das Schreibrecht hängt an den Einstellungen - das Soll ist
--     Planung (personal.planung).
--   * Vorhandene Zahlen aus personal_soll_bereich werden je Bereich
--     aufsummiert übernommen (nur wo noch kein Soll steht).
--   * Das Herkunft-Soll (unterkunft_herkunft_plan.soll_anzahl) ist wieder
--     frei einstellbar: Summen-Trigger und personal_soll_bereich entfallen.
--     Die aktuellen Herkunft-Zahlen bleiben stehen.
--
-- Rechte: lesen personal.planung / unterkunft.planung / controlling (:L),
-- schreiben personal.planung:S. anon bekommt nichts.
--
-- In der Supabase SQL-Konsole ausführen (ein Zug). Voll wiederholbar.
-- Voraussetzung: migration_2026-12-14_personalplanung_soll_bereich_abgelehnt.sql
-- ============================================================================

-- 1) Neue Tabelle -------------------------------------------------------------
create table if not exists public.einsatzbereich_soll (
  -- nur für das Änderungsprotokoll (write_audit_log nimmt 'id')
  id uuid not null default gen_random_uuid() unique,
  saison_jahr int not null,
  einsatzbereich text not null
    references public.einsatzbereiche (wert) on update cascade on delete cascade,
  soll_anzahl int not null default 0 check (soll_anzahl >= 0),
  updated_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (saison_jahr, einsatzbereich)
);

alter table public.einsatzbereich_soll enable row level security;
revoke all on public.einsatzbereich_soll from anon, public;
grant select, insert, update, delete on public.einsatzbereich_soll to authenticated;
grant all on public.einsatzbereich_soll to service_role;

drop policy if exists "einsatzbereich_soll_select" on public.einsatzbereich_soll;
create policy "einsatzbereich_soll_select" on public.einsatzbereich_soll
  for select to authenticated
  using ((select public.darf_any(array['personal.planung:L', 'unterkunft.planung:L', 'controlling:L'])));
drop policy if exists "einsatzbereich_soll_write" on public.einsatzbereich_soll;
create policy "einsatzbereich_soll_write" on public.einsatzbereich_soll
  for all to authenticated
  using ((select public.darf_any(array['personal.planung:S'])))
  with check ((select public.darf_any(array['personal.planung:S'])));

drop trigger if exists trg_einsatzbereich_soll_updated_at on public.einsatzbereich_soll;
create trigger trg_einsatzbereich_soll_updated_at
  before update on public.einsatzbereich_soll
  for each row execute function public.set_updated_at();

drop trigger if exists trg_audit_einsatzbereich_soll on public.einsatzbereich_soll;
create trigger trg_audit_einsatzbereich_soll
  after insert or update or delete on public.einsatzbereich_soll
  for each row execute function public.write_audit_log();

-- 2) Alte Zahlen übernehmen + Summen-Logik entfernen -----------------------
-- Im DO-Block, damit es auch nach dem Löschen von personal_soll_bereich
-- (zweiter Lauf) fehlerfrei durchläuft.
do $$
begin
  if to_regclass('public.personal_soll_bereich') is not null then
    insert into public.einsatzbereich_soll (saison_jahr, einsatzbereich, soll_anzahl)
    select saison_jahr, einsatzbereich, sum(soll_anzahl)::int
      from public.personal_soll_bereich
     group by 1, 2
    on conflict (saison_jahr, einsatzbereich) do nothing;

    drop trigger if exists trg_personal_soll_bereich_summe on public.personal_soll_bereich;
    drop table public.personal_soll_bereich;
  end if;
end $$;

drop trigger if exists trg_unterkunft_herkunft_plan_soll_summe on public.unterkunft_herkunft_plan;
drop function if exists public.unterkunft_herkunft_plan_soll_summe();
drop function if exists public.personal_soll_bereich_summe();

-- 3) Prüfung ------------------------------------------------------------------
select
  to_regclass('public.personal_soll_bereich') is null as alte_tabelle_weg,
  (select count(*) from pg_trigger
    where tgrelid = 'public.unterkunft_herkunft_plan'::regclass
      and tgname = 'trg_unterkunft_herkunft_plan_soll_summe') = 0 as summen_trigger_weg,
  (select count(*) from pg_policy where polrelid = 'public.einsatzbereich_soll'::regclass) as policies_soll,
  (select count(*) from public.einsatzbereich_soll) as soll_zeilen,
  has_table_privilege('anon', 'public.einsatzbereich_soll', 'select') as anon_darf_lesen;
