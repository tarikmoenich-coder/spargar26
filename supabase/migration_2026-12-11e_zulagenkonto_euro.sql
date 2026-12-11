-- ============================================================================
-- Migration 2026-12-11e: Zulagenkonto - feste Euro-Beträge (Vorschlag #13)
--
-- Nutzer 2026-12-11: Das Stundenkonto heißt "Zulagenkonto". Neben Stunden
-- (wie bisher) können feste Euro-Beträge gebucht werden, die 1:1 in der
-- Zulage bei "Lohn" landen - für beide Bereiche. Eigenes Recht, getrennt vom
-- Stundenkonto ("darf nicht automatisch jeder, der das Stundenkonto
-- bearbeiten kann").
--
--  1. Recht lohn.zulagen (Katalog). Keine Rolle bekommt es automatisch -
--     Admin/Geschäftsführer haben alle Rechte, sonst unter Einstellungen →
--     Rollen vergeben.
--  2. Tabelle zulagenkonto_euro: Datum (bestimmt Monat und Saison), Betrag
--     (negativ = Korrektur), Pflicht-Begründung. Schreiben NUR über
--     zulagenkonto_euro_buchen() - kein Ändern/Löschen, Korrektur per
--     Gegenbuchung (nachvollziehbar, Änderungsprotokoll).
--  3. Hilfsfunktion monat_gesperrt(person, datum) - bisher ohne Bereich;
--     Migration 2026-12-11f (Monatsabschluss je Bereich) ersetzt nur sie.
--  4. Lohnberechnung: season_summary (Brutto + Zulage der Saison) und
--     season_summary_monat (Zulage des Monats) zählen die Euro-Beträge dazu.
--     Gezielter Einbau in den LIVE-Text der Sichten (Stand 2026-12-11), mit
--     Nachweis: vor dem Umstellen wird geprüft, dass sich ohne Euro-
--     Buchungen KEINE Zeile ändert - sonst Abbruch, nichts geändert.
--     Abrechnen (saison_abrechnen_batch) bleibt unverändert: Euro-Beträge
--     sind schon feste Beträge, es gibt nichts umzurechnen; eine Buchung
--     nach dem Abrechnen erscheint wie jede andere Änderung als Abweichung.
--  5. Korrektur zu 2026-12-11b: personal_keine_dublette ohne Fremdschlüssel
--     auf employees - das Zusammenführen hängt sonst die Paare um und kann
--     an der Reihenfolge-Prüfung scheitern.
--
-- Rechte: ohne Login nichts; lesen mit lohn.zulagen / Lohnübersicht /
-- Controlling (je Bereich), buchen nur mit lohn.zulagen:S.
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole); Schritt 4 ist
-- ein einziger DO-Block.
-- ============================================================================

-- 1) Recht -----------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('lohn.zulagen', 'Lohn', 'Zulagenkonto (Euro)', 'Feste Euro-Beträge als Zulage buchen (Brutto)', false, false, 26)
on conflict (id) do nothing;

-- 2) Tabelle ----------------------------------------------------------------------
create table if not exists public.zulagenkonto_euro (
  id bigint generated always as identity primary key,
  employee_id uuid not null references public.employees (id),
  saison_jahr int not null,
  datum date not null,
  betrag numeric(10,2) not null check (betrag <> 0 and abs(betrag) <= 100000),
  grund text not null check (length(trim(grund)) > 0),
  erstellt_von uuid default auth.uid() references public.profiles (id) on delete set null,
  erstellt_am timestamptz not null default now(),
  constraint zulagenkonto_euro_saison check (saison_jahr = extract(year from datum)::int)
);
create index if not exists idx_zulagenkonto_euro_person on public.zulagenkonto_euro (employee_id, saison_jahr);

alter table public.zulagenkonto_euro enable row level security;

drop policy if exists "zulagenkonto_euro_lesen" on public.zulagenkonto_euro;
create policy "zulagenkonto_euro_lesen" on public.zulagenkonto_euro for select to authenticated
  using ((select public.darf_any(array['lohn.zulagen:L', 'lohn.uebersicht:L', 'controlling:L']))
         and public.darf_mitarbeiter(employee_id));

revoke all on public.zulagenkonto_euro from anon;
revoke insert, update, delete on public.zulagenkonto_euro from authenticated;
grant select on public.zulagenkonto_euro to authenticated;

drop trigger if exists trg_audit_zulagenkonto_euro on public.zulagenkonto_euro;
create trigger trg_audit_zulagenkonto_euro after insert or update or delete on public.zulagenkonto_euro
  for each row execute function public.write_audit_log();

-- 3) Monat gesperrt? (Monatsabschluss) --------------------------------------------
create or replace function public.monat_gesperrt(p_employee_id uuid, p_datum date)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from periods p
     where p.saison_jahr = extract(year from p_datum)::int
       and p.monat = extract(month from p_datum)::int
       and p.gesperrt = true
  )
$$;
revoke all on function public.monat_gesperrt(uuid, date) from public, anon;
grant execute on function public.monat_gesperrt(uuid, date) to authenticated;

create or replace function public.zulagenkonto_euro_buchen(p_employee_id uuid, p_datum date, p_betrag numeric, p_grund text)
returns bigint
language plpgsql security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if auth.uid() is null or not public.darf_any(array['lohn.zulagen:S']) then
    raise exception 'Keine Berechtigung für Euro-Buchungen im Zulagenkonto';
  end if;
  if not darf_mitarbeiter(p_employee_id) then
    raise exception 'Keine Berechtigung für diese Person (anderer Bereich)';
  end if;
  if p_datum is null then
    raise exception 'Bitte ein Datum angeben - es bestimmt den Monat der Zulage';
  end if;
  if p_betrag is null or p_betrag = 0 then
    raise exception 'Bitte einen Betrag ungleich 0 angeben';
  end if;
  if round(p_betrag, 2) <> p_betrag then
    raise exception 'Bitte den Betrag auf ganze Cent angeben';
  end if;
  if p_grund is null or length(trim(p_grund)) = 0 then
    raise exception 'Bitte eine Begründung angeben';
  end if;
  if public.monat_gesperrt(p_employee_id, p_datum) then
    raise exception 'Der Monat %/% ist abgeschlossen - keine Buchung mehr möglich. Bitte den Monat zuerst wieder öffnen.',
      extract(month from p_datum)::int, extract(year from p_datum)::int;
  end if;

  insert into zulagenkonto_euro (employee_id, saison_jahr, datum, betrag, grund)
  values (p_employee_id, extract(year from p_datum)::int, p_datum, p_betrag, trim(p_grund))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.zulagenkonto_euro_buchen(uuid, date, numeric, text) from public, anon;
grant execute on function public.zulagenkonto_euro_buchen(uuid, date, numeric, text) to authenticated;

-- 4) Lohnberechnung (ein Block, mit Nachweis) -------------------------------------
do $$
declare
  v_ss text := rtrim(rtrim(pg_get_viewdef('public.season_summary'::regclass, false)), ';');
  v_sm text := rtrim(rtrim(pg_get_viewdef('public.season_summary_monat'::regclass, false)), ';');
  v_ss_opt text[] := (select reloptions from pg_class where oid = 'public.season_summary'::regclass);
  v_sm_opt text[] := (select reloptions from pg_class where oid = 'public.season_summary_monat'::regclass);
  v_ss_neu text;
  v_sm_neu text;
  v_admin uuid;
  v_alt text;
  v_neu text;
  v_zeilen bigint;
  v_zeilen_m bigint;
begin
  if v_ss like '%zulagenkonto_euro%' and v_sm like '%zulagenkonto_euro%' then
    raise notice 'Lohnberechnung enthält das Zulagenkonto (Euro) schon - nichts zu tun.';
    return;
  end if;

  -- Saison: Zulage + Brutto -------------------------------------------------------
  if (length(v_ss) - length(replace(v_ss, ', 2)) AS bruttolohn', ''))) / length(', 2)) AS bruttolohn') <> 1
     or (length(v_ss) - length(replace(v_ss, ', 2)) AS stundenkonto_auszahlung_betrag', ''))) / length(', 2)) AS stundenkonto_auszahlung_betrag') <> 1
     or (length(v_ss) - length(replace(v_ss, 'sk ON (true))', ''))) / length('sk ON (true))') <> 1 then
    raise exception 'season_summary: erwartete Stellen nicht gefunden - nichts geändert, bitte Claude melden';
  end if;
  v_ss_neu := replace(v_ss, ', 2)) AS bruttolohn', ', 2)) + COALESCE(zeu.euro, (0)::numeric) AS bruttolohn');
  v_ss_neu := replace(v_ss_neu, ', 2)) AS stundenkonto_auszahlung_betrag',
                                ', 2)) + COALESCE(zeu.euro, (0)::numeric) AS stundenkonto_auszahlung_betrag');
  v_ss_neu := replace(v_ss_neu, 'sk ON (true))',
    'sk ON (true)) LEFT JOIN LATERAL (SELECT sum(ze.betrag) AS euro FROM zulagenkonto_euro ze '
    || 'WHERE ze.employee_id = e.id AND ze.saison_jahr = we.saison_jahr) zeu ON (true)');

  -- Monat: Zulage des Monats -----------------------------------------------------
  if (length(v_sm) - length(replace(v_sm, ', 2) AS stundenkonto_betrag', ''))) / length(', 2) AS stundenkonto_betrag') <> 1
     or (length(v_sm) - length(replace(v_sm, '), m AS (', ''))) / length('), m AS (') <> 1
     or (length(v_sm) - length(replace(v_sm, 'COALESCE(we.employee_id, sk.employee_id) AS employee_id', ''))) / length('COALESCE(we.employee_id, sk.employee_id) AS employee_id') <> 1
     or (length(v_sm) - length(replace(v_sm, 'COALESCE(we.saison_jahr, sk.saison_jahr) AS saison_jahr', ''))) / length('COALESCE(we.saison_jahr, sk.saison_jahr) AS saison_jahr') <> 1
     or (length(v_sm) - length(replace(v_sm, 'COALESCE(we.monat, sk.monat) AS monat', ''))) / length('COALESCE(we.monat, sk.monat) AS monat') <> 1
     or (length(v_sm) - length(replace(v_sm, 'sk.stunden AS sk_stunden', ''))) / length('sk.stunden AS sk_stunden') <> 1
     or (length(v_sm) - length(replace(v_sm, '(sk.monat = we.monat))))', ''))) / length('(sk.monat = we.monat))))') <> 1 then
    raise exception 'season_summary_monat: erwartete Stellen nicht gefunden - nichts geändert, bitte Claude melden';
  end if;
  v_sm_neu := replace(v_sm, '), m AS (',
    '), ze AS (SELECT z.employee_id, z.saison_jahr, (EXTRACT(month FROM z.datum))::integer AS monat, sum(z.betrag) AS euro '
    || 'FROM zulagenkonto_euro z GROUP BY z.employee_id, z.saison_jahr, (EXTRACT(month FROM z.datum)) '
    || 'HAVING (sum(z.betrag) <> (0)::numeric)), m AS (');
  v_sm_neu := replace(v_sm_neu, 'COALESCE(we.employee_id, sk.employee_id) AS employee_id',
                                'COALESCE(we.employee_id, sk.employee_id, ze.employee_id) AS employee_id');
  v_sm_neu := replace(v_sm_neu, 'COALESCE(we.saison_jahr, sk.saison_jahr) AS saison_jahr',
                                'COALESCE(we.saison_jahr, sk.saison_jahr, ze.saison_jahr) AS saison_jahr');
  v_sm_neu := replace(v_sm_neu, 'COALESCE(we.monat, sk.monat) AS monat',
                                'COALESCE(we.monat, sk.monat, ze.monat) AS monat');
  v_sm_neu := replace(v_sm_neu, 'sk.stunden AS sk_stunden', 'sk.stunden AS sk_stunden, ze.euro AS ze_euro');
  v_sm_neu := replace(v_sm_neu, '(sk.monat = we.monat))))',
    '(sk.monat = we.monat)))) FULL JOIN ze ON ((ze.employee_id = COALESCE(we.employee_id, sk.employee_id)) '
    || 'AND (ze.saison_jahr = COALESCE(we.saison_jahr, sk.saison_jahr)) AND (ze.monat = COALESCE(we.monat, sk.monat)))');
  v_sm_neu := replace(v_sm_neu, ', 2) AS stundenkonto_betrag', ', 2) + COALESCE(m.ze_euro, (0)::numeric) AS stundenkonto_betrag');

  -- Nachweis: als ein Admin rechnen (die Sichten zeigen nur mit Lohn-Rechten
  -- Zeilen), alt und neu müssen ohne Euro-Buchungen identisch sein.
  select r.profile_id into v_admin from profil_rechte r where r.admin limit 1;
  if v_admin is null then
    raise exception 'Kein Admin-Profil für den Nachweis gefunden - nichts geändert, bitte Claude melden';
  end if;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  if exists (select 1 from zulagenkonto_euro) then
    raise exception 'zulagenkonto_euro enthält schon Buchungen - Nachweis nicht möglich, bitte Claude melden';
  end if;

  select count(*), md5(coalesce(string_agg(t::text, '|' order by t::text), '')) into v_zeilen, v_alt from public.season_summary t;
  execute format('select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) from (%s) t', '|', '', v_ss_neu) into v_neu;
  if v_alt is distinct from v_neu then
    raise exception 'Saison-Lohnübersicht würde sich ändern - Lohnberechnung NICHT umgestellt, bitte Claude melden';
  end if;
  select count(*), md5(coalesce(string_agg(t::text, '|' order by t::text), '')) into v_zeilen_m, v_alt from public.season_summary_monat t;
  execute format('select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) from (%s) t', '|', '', v_sm_neu) into v_neu;
  if v_alt is distinct from v_neu then
    raise exception 'Monats-Lohnübersicht würde sich ändern - Lohnberechnung NICHT umgestellt, bitte Claude melden';
  end if;
  if v_zeilen = 0 then
    raise exception 'Nachweis ohne Zeilen (Admin sieht nichts?) - nichts geändert, bitte Claude melden';
  end if;

  execute 'create or replace view public.season_summary as ' || v_ss_neu;
  if v_ss_opt is not null then
    execute format('alter view public.season_summary set (%s)', array_to_string(v_ss_opt, ', '));
  end if;
  execute 'create or replace view public.season_summary_monat as ' || v_sm_neu;
  if v_sm_opt is not null then
    execute format('alter view public.season_summary_monat set (%s)', array_to_string(v_sm_opt, ', '));
  end if;

  raise notice 'Lohnberechnung umgestellt - Nachweis: % Saison-Zeilen und % Monats-Zeilen unverändert.', v_zeilen, v_zeilen_m;
end $$;

-- 5) Korrektur zu 2026-12-11b ------------------------------------------------------
alter table if exists public.personal_keine_dublette drop constraint if exists personal_keine_dublette_employee_a_fkey;
alter table if exists public.personal_keine_dublette drop constraint if exists personal_keine_dublette_employee_b_fkey;
