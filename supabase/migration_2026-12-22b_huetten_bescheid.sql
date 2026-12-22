-- ============================================================================
-- Migration 2026-12-22b: Hütten-Planung – Bescheid an den Vermieter
-- (docs/standmieten-plan.md, Paket 4; Nutzer 22.12.2026).
--
--  1. vt_aufbau_vermieter_kontakte(): Name + Telefon des Vermieters, NUR für Stände
--     mit „Bescheid an: Vermieter“. Für Vertriebsplanung, Hütten-Team und Mietrecht.
--     Bankverbindung, Anschrift, Miete und Zahlungen bleiben verborgen
--     (Nutzer-Entscheidung 22.12.2026).
--  2. vt_huette_einsatz.vorbereitung_erledigt: abgehakte Vorbereitungspunkte
--     (Text der Punkte aus vt_stand.aufbau_vorbereitung).
--
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

-- 1) Kontakt des Vermieters für den Aufbau-Bescheid ----------------------------------
create or replace function public.vt_aufbau_vermieter_kontakte()
returns table (stand_id bigint, name text, telefon text)
language sql stable security definer set search_path = public as $$
  select s.id,
         case when nullif(btrim(v.firma), '') is not null and nullif(btrim(v.ansprechpartner), '') is not null
              then v.firma || ' (' || v.ansprechpartner || ')'
              else coalesce(nullif(btrim(v.firma), ''), v.ansprechpartner) end,
         coalesce(nullif(btrim(v.mobil), ''), nullif(btrim(v.telefon), ''))
    from vt_stand s
    join vt_vermieter v on v.id = s.vermieter_id
   where s.aufbau_an = 'vermieter'
     and (public.vt_huetten_darf(false) or public.vt_mieten_darf(false));
$$;
revoke all on function public.vt_aufbau_vermieter_kontakte() from public;
revoke all on function public.vt_aufbau_vermieter_kontakte() from anon;
grant execute on function public.vt_aufbau_vermieter_kontakte() to authenticated;

-- 2) Vorbereitung je Aufbau abhaken --------------------------------------------------
alter table public.vt_huette_einsatz add column if not exists vorbereitung_erledigt text[] not null default '{}';
alter table public.vt_huette_einsatz drop constraint if exists vt_huette_einsatz_vorbereitung;
alter table public.vt_huette_einsatz add constraint vt_huette_einsatz_vorbereitung
  check (cardinality(vorbereitung_erledigt) <= 20);
