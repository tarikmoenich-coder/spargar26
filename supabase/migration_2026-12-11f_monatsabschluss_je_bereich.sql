-- ============================================================================
-- Migration 2026-12-11f: Monatsabschluss je Bereich (Vorschlag #27)
--
-- Nutzer 2026-12-11: Ein abgeschlossener Monat gilt getrennt für
-- Landwirtschaft und Vertrieb; eigenes Recht "Monat abschließen" statt
-- "Einstellungen → Saisons".
--
--  1. Recht lohn.monatsabschluss. Rollen, die bisher über
--     einstellungen.saisons (schreiben) abschließen durften, bekommen es,
--     damit niemand die Funktion verliert - anpassen unter Einstellungen →
--     Rollen.
--  2. periods bekommt die Spalte bereich (LW/VT). Bestehende Sperren gelten
--     für BEIDE Bereiche (werden je Bereich kopiert). Schlüssel jetzt
--     Jahr + Monat + Bereich. Ein Block, läuft nur einmal.
--  3. monat_gesperrt(person, datum) prüft den Bereich der Person - alle
--     Sperr-Prüfungen laufen darüber:
--     - Stundenerfassung (Policies work_entries_write / _update)
--     - statuswechsel_gesperrter_monat
--     - stundenkonto_buchen / stundenkonto_datum_setzen (gezielter Einbau
--       in den LIVE-Text, Abbruch wenn die Stelle fehlt)
--     - zulagenkonto_euro_buchen (2026-12-11e, nutzt sie schon)
--  4. periods_write: nur mit lohn.monatsabschluss:S und nur für die
--     Bereiche, in denen man das Recht hat.
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- WICHTIG: danach den Code-Branch zeitnah auf main nehmen - die alte
-- Oberfläche kann ohne Bereich keinen Monat mehr abschließen.
-- ============================================================================

-- 1) Recht -----------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('lohn.monatsabschluss', 'Lohn', 'Monat abschließen', 'Monatsabschluss je Bereich setzen und wieder öffnen (sperrt Stunden/Zulagen des Monats)', false, false, 27)
on conflict (id) do nothing;

update public.rolle
   set rechte = rechte || jsonb_build_object('lohn.monatsabschluss', 'S')
 where not alle_rechte
   and rechte ->> 'einstellungen.saisons' = 'S'
   and not (rechte ? 'lohn.monatsabschluss');

-- 2) periods je Bereich (ein Block, nur einmal) -------------------------------------
alter table public.periods add column if not exists bereich text;

do $$
declare
  v_pk text;
  v_kopien int;
begin
  select string_agg(a.attname, ',' order by a.attname) into v_pk
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
   where c.conrelid = 'public.periods'::regclass and c.contype = 'p';
  if v_pk like '%bereich%' then
    raise notice 'periods ist schon je Bereich - nichts zu tun.';
    return;
  end if;

  update periods set bereich = 'LW' where bereich is null;
  alter table periods alter column bereich set not null;
  alter table periods add constraint periods_bereich_fkey foreign key (bereich) references geschaeftsbereich (kuerzel);
  alter table periods drop constraint periods_pkey;
  alter table periods add primary key (saison_jahr, monat, bereich);

  -- bestehende Sperren/Öffnungen gelten für alle Bereiche
  insert into periods (saison_jahr, monat, bereich, gesperrt, gesperrt_von, gesperrt_am,
                       entsperrt_von, entsperrt_am, entsperrt_grund)
  select p.saison_jahr, p.monat, g.kuerzel, p.gesperrt, p.gesperrt_von, p.gesperrt_am,
         p.entsperrt_von, p.entsperrt_am, p.entsperrt_grund
    from periods p cross join geschaeftsbereich g
   where p.bereich = 'LW' and g.kuerzel <> 'LW';
  get diagnostics v_kopien = row_count;
  raise notice 'periods je Bereich umgestellt - % Monatseinträge für weitere Bereiche übernommen.', v_kopien;
end $$;

-- 3) zentrale Prüfung --------------------------------------------------------------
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
       -- Person unbekannt/ohne Bereich: gesperrt, sobald irgendein Bereich gesperrt ist
       and p.bereich = coalesce((select e.bereich from employees e where e.id = p_employee_id), p.bereich)
  )
$$;
revoke all on function public.monat_gesperrt(uuid, date) from public, anon;
grant execute on function public.monat_gesperrt(uuid, date) to authenticated;

drop policy if exists "work_entries_write" on public.work_entries;
create policy "work_entries_write" on public.work_entries for insert
  with check ((select darf_any(array['erfassung.stunden:S'])) and not public.monat_gesperrt(employee_id, datum));

drop policy if exists "work_entries_update" on public.work_entries;
create policy "work_entries_update" on public.work_entries for update
  using ((select darf_any(array['erfassung.stunden:S'])) and not public.monat_gesperrt(employee_id, datum));

create or replace function public.statuswechsel_gesperrter_monat(p_employee_id uuid, p_stichtag date)
returns text
language sql stable
as $$
  select to_char(min(we.datum), 'MM/YYYY')
  from work_entries we
  where we.employee_id = p_employee_id
    and we.datum >= p_stichtag
    and public.monat_gesperrt(we.employee_id, we.datum);
$$;

do $$
declare
  v_def text;
  v_alt text;
  v_neu text;
begin
  -- stundenkonto_buchen
  v_def := pg_get_functiondef('public.stundenkonto_buchen(uuid, integer, date, numeric, text, text)'::regprocedure);
  v_alt := E'  if exists (\n    select 1 from periods p\n    where p.saison_jahr = extract(year from p_datum)::int\n      and p.monat = extract(month from p_datum)::int\n      and p.gesperrt = true\n  ) then';
  v_neu := E'  if public.monat_gesperrt(p_employee_id, p_datum) then';
  if position('monat_gesperrt' in v_def) > 0 then
    raise notice 'stundenkonto_buchen prüft schon je Bereich.';
  elsif (length(v_def) - length(replace(v_def, v_alt, ''))) / length(v_alt) <> 1 then
    raise exception 'stundenkonto_buchen: Monatsprüfung nicht eindeutig gefunden - nichts geändert, bitte Claude melden';
  else
    execute replace(v_def, v_alt, v_neu);
  end if;

  -- stundenkonto_datum_setzen
  v_def := pg_get_functiondef('public.stundenkonto_datum_setzen(bigint, date)'::regprocedure);
  v_alt := E'  if p_datum <> v_bewegung.datum and exists (\n    select 1 from periods p\n    where p.gesperrt = true\n      and (\n        (p.saison_jahr = extract(year from p_datum)::int\n          and p.monat = extract(month from p_datum)::int)\n        or (p.saison_jahr = extract(year from v_bewegung.datum)::int\n          and p.monat = extract(month from v_bewegung.datum)::int)\n      )\n  ) then';
  v_neu := E'  if p_datum <> v_bewegung.datum and (public.monat_gesperrt(v_bewegung.employee_id, p_datum)\n      or public.monat_gesperrt(v_bewegung.employee_id, v_bewegung.datum)) then';
  if position('monat_gesperrt' in v_def) > 0 then
    raise notice 'stundenkonto_datum_setzen prüft schon je Bereich.';
  elsif (length(v_def) - length(replace(v_def, v_alt, ''))) / length(v_alt) <> 1 then
    raise exception 'stundenkonto_datum_setzen: Monatsprüfung nicht eindeutig gefunden - nichts geändert, bitte Claude melden';
  else
    execute replace(v_def, v_alt, v_neu);
  end if;
end $$;

-- 4) Wer darf abschließen? ------------------------------------------------------------
drop policy if exists "periods_write" on public.periods;
create policy "periods_write" on public.periods for all
  using ((select darf_any(array['lohn.monatsabschluss:S']))
         and bereich = any ((select bereiche_fuer(array['lohn.monatsabschluss:S']))::text[]))
  with check ((select darf_any(array['lohn.monatsabschluss:S']))
              and bereich = any ((select bereiche_fuer(array['lohn.monatsabschluss:S']))::text[]));
