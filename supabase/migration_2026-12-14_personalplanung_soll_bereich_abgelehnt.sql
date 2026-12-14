-- ============================================================================
-- Migration 2026-12-14: Personalplanung - Soll je Herkunft × Einsatzbereich
-- und Status "abgelehnt".
--
-- Nutzer-Vorgabe 2026-12-14:
--   1. Soll-Zahl je Einsatzbereich, getrennt je Herkunft (Vermittler), damit
--      Soll und Ist je Bereich vergleichbar sind -> Tabelle
--      personal_soll_bereich. Das Herkunft-Soll (unterkunft_herkunft_plan.
--      soll_anzahl, nutzt auch die Bettenplanung) ist dann die SUMME der
--      Bereichszeilen und wird per Trigger mitgeführt. Ohne Bereichszeilen
--      bleibt das Herkunft-Soll wie bisher direkt einstellbar.
--   2. Status 'abgelehnt' statt nur Löschen: die Person bleibt in der Liste
--      (ausgegraut), zählt nirgends mit und erscheint im Excel für den
--      Vermittler unter "Nicht berücksichtigt". Die Personalnummer wird wie
--      bei 'storniert' frei. Grund nur intern (abgelehnt_grund).
--
-- Rechte (Stand Rechte-Katalog 2026-11-28):
--   personal_soll_bereich lesen:    personal.planung, unterkunft.planung
--                                   oder controlling (je :L)
--   personal_soll_bereich schreiben: personal.planung:S oder
--                                   unterkunft.planung:S
--   anon bekommt nichts. Der Summen-Trigger läuft als security definer,
--   damit jemand mit nur personal.planung:S das Herkunft-Soll über die
--   Bereichszeilen mitpflegen kann (es ist dieselbe Zahl).
--
-- In der Supabase SQL-Konsole ausführen (ein Zug). Voll wiederholbar.
-- Voraussetzung: migration_2026-11-28_rechte_katalog.sql (darf_any)
-- ============================================================================

-- 1) Status 'abgelehnt' ------------------------------------------------------
alter table public.personal_kandidaten
  add column if not exists abgelehnt_grund text,
  add column if not exists abgelehnt_am timestamptz;

alter table public.personal_kandidaten
  drop constraint if exists personal_kandidaten_status_check;
alter table public.personal_kandidaten
  add constraint personal_kandidaten_status_check
  check (status in ('geplant', 'anreiseliste', 'storniert', 'abgelehnt'));

-- Personalnummer gilt nur für aktive Planungen - storniert UND abgelehnt
-- geben sie frei. (Platzhalter können ohnehin nur 'geplant' sein, siehe
-- personal_kandidaten_platzhalter_check - also nicht ablehnbar.)
drop index if exists public.personal_kandidaten_personal_nr_aktiv_key;
create unique index personal_kandidaten_personal_nr_aktiv_key
  on public.personal_kandidaten (personal_nr)
  where status not in ('storniert', 'abgelehnt');

-- abgelehnt_am automatisch; beim Zurücknehmen Datum und Grund leeren.
create or replace function public.personal_kandidaten_abgelehnt_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'abgelehnt' then
    if tg_op = 'INSERT' or old.status is distinct from 'abgelehnt' then
      new.abgelehnt_am := now();
    end if;
  else
    new.abgelehnt_am := null;
    new.abgelehnt_grund := null;
  end if;
  return new;
end;
$$;
revoke all on function public.personal_kandidaten_abgelehnt_stempel() from public, anon;

drop trigger if exists trg_personal_kandidaten_abgelehnt on public.personal_kandidaten;
create trigger trg_personal_kandidaten_abgelehnt
  before insert or update of status, abgelehnt_grund on public.personal_kandidaten
  for each row execute function public.personal_kandidaten_abgelehnt_stempel();

-- 2) Soll je Herkunft × Einsatzbereich ---------------------------------------
create table if not exists public.personal_soll_bereich (
  -- nur für das Änderungsprotokoll (write_audit_log nimmt 'id')
  id uuid not null default gen_random_uuid() unique,
  saison_jahr int not null,
  herkunft text not null references public.herkuenfte (wert) on delete restrict,
  einsatzbereich text not null
    references public.einsatzbereiche (wert) on update cascade on delete cascade,
  soll_anzahl int not null default 0 check (soll_anzahl >= 0),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  primary key (saison_jahr, herkunft, einsatzbereich)
);

alter table public.personal_soll_bereich enable row level security;
revoke all on public.personal_soll_bereich from anon, public;
grant select, insert, update, delete on public.personal_soll_bereich to authenticated;
grant all on public.personal_soll_bereich to service_role;

drop policy if exists "personal_soll_bereich_select" on public.personal_soll_bereich;
create policy "personal_soll_bereich_select" on public.personal_soll_bereich
  for select to authenticated
  using ((select public.darf_any(array['personal.planung:L', 'unterkunft.planung:L', 'controlling:L'])));
drop policy if exists "personal_soll_bereich_write" on public.personal_soll_bereich;
create policy "personal_soll_bereich_write" on public.personal_soll_bereich
  for all to authenticated
  using ((select public.darf_any(array['personal.planung:S', 'unterkunft.planung:S'])))
  with check ((select public.darf_any(array['personal.planung:S', 'unterkunft.planung:S'])));

drop trigger if exists trg_personal_soll_bereich_updated_at on public.personal_soll_bereich;
create trigger trg_personal_soll_bereich_updated_at
  before update on public.personal_soll_bereich
  for each row execute function public.set_updated_at();

drop trigger if exists trg_audit_personal_soll_bereich on public.personal_soll_bereich;
create trigger trg_audit_personal_soll_bereich
  after insert or update or delete on public.personal_soll_bereich
  for each row execute function public.write_audit_log();

-- Herkunft-Soll = Summe der Bereichszeilen. Fallen alle Bereichszeilen weg
-- (z.B. Einsatzbereich gelöscht), bleibt der letzte Wert stehen.
create or replace function public.personal_soll_bereich_summe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jahr int;
  v_herkunft text;
  v_summe int;
begin
  for v_jahr, v_herkunft in
    select x.j, x.h from (
      select new.saison_jahr as j, new.herkunft as h where tg_op <> 'DELETE'
      union
      select old.saison_jahr, old.herkunft where tg_op <> 'INSERT'
    ) x
  loop
    select sum(soll_anzahl)::int into v_summe
      from personal_soll_bereich
     where saison_jahr = v_jahr and herkunft = v_herkunft;
    if v_summe is not null then
      insert into unterkunft_herkunft_plan (saison_jahr, herkunft, soll_anzahl, updated_by)
      values (v_jahr, v_herkunft, v_summe,
              (select id from profiles where id = auth.uid()))
      on conflict (saison_jahr, herkunft) do update
        set soll_anzahl = excluded.soll_anzahl,
            updated_by = excluded.updated_by,
            updated_at = now()
        where unterkunft_herkunft_plan.soll_anzahl is distinct from excluded.soll_anzahl;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.personal_soll_bereich_summe() from public, anon, authenticated;

drop trigger if exists trg_personal_soll_bereich_summe on public.personal_soll_bereich;
create trigger trg_personal_soll_bereich_summe
  after insert or update or delete on public.personal_soll_bereich
  for each row execute function public.personal_soll_bereich_summe();

-- Gibt es Bereichszeilen, kann das Herkunft-Soll nicht mehr abweichend
-- gesetzt werden (auch nicht über die Bettenplanung) - es bleibt die Summe.
create or replace function public.unterkunft_herkunft_plan_soll_summe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_summe int;
begin
  select sum(soll_anzahl)::int into v_summe
    from personal_soll_bereich
   where saison_jahr = new.saison_jahr and herkunft = new.herkunft;
  if v_summe is not null then
    new.soll_anzahl := v_summe;
  end if;
  return new;
end;
$$;
revoke all on function public.unterkunft_herkunft_plan_soll_summe() from public, anon, authenticated;

drop trigger if exists trg_unterkunft_herkunft_plan_soll_summe on public.unterkunft_herkunft_plan;
create trigger trg_unterkunft_herkunft_plan_soll_summe
  before insert or update on public.unterkunft_herkunft_plan
  for each row execute function public.unterkunft_herkunft_plan_soll_summe();

-- 3) Prüfung ------------------------------------------------------------------
select
  (select pg_get_constraintdef(oid) from pg_constraint
    where conname = 'personal_kandidaten_status_check') as status_check,
  (select pg_get_indexdef('public.personal_kandidaten_personal_nr_aktiv_key'::regclass)) as nr_index,
  (select count(*) from pg_policy where polrelid = 'public.personal_soll_bereich'::regclass) as policies_soll_bereich,
  (select count(*) from pg_trigger where tgrelid = 'public.personal_soll_bereich'::regclass and not tgisinternal) as trigger_soll_bereich,
  has_table_privilege('anon', 'public.personal_soll_bereich', 'select') as anon_darf_lesen;
