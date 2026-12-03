-- ============================================================================
-- Migration 2026-12-03c: Vertrieb Paket 6 - Hütten Auf- und Abbau
-- (docs/vertrieb-anregungen-plan.md, Nutzer 2026-12-03 "Hört sich mega gut an").
--
--  1. Recht "vertrieb.huetten" (lesen / schreiben). Rollen mit Vertriebsplanung
--     bekommen es in derselben Stufe. Für den Logistik-Mitarbeiter legt der
--     Admin eine eigene Rolle an, die nur dieses Recht hat (Bereich Vertrieb).
--  2. vt_huetten_darf(): wie vt_darf(), aber Hütten-Recht ODER Vertriebsplanung.
--  3. vt_huette_einsatz: je Stand + Saison ein Aufbau und ein Abbau - geplanter
--     Tag, Reihenfolge, erledigt (Aufbau nur MIT Foto), Vermieter informiert
--     (wann + wer).
--  4. Der Logistik-Mitarbeiter darf Stände (Name, Adresse, Position) und die
--     Stand-Saison (Eröffnung) lesen, sonst nichts aus der Planung.
--  5. Foto-Speicher "vertrieb-fotos" (nicht öffentlich).
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole führt einzeln aus).
-- ============================================================================

-- 1) Recht ---------------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('vertrieb.huetten', 'Vertrieb', 'Hütten Auf-/Abbau',
        'Auf- und Abbau der Verkaufshütten planen und erledigen (mit Foto), Vermieter informiert',
        false, false, 39)
on conflict (id) do nothing;

update public.rolle
   set rechte = rechte || jsonb_build_object('vertrieb.huetten', rechte ->> 'vertrieb.planung')
 where not alle_rechte and rechte ? 'vertrieb.planung' and not (rechte ? 'vertrieb.huetten');

-- 2) Rechteprüfung ----------------------------------------------------------------------
create or replace function public.vt_huetten_darf(p_schreiben boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select darf_any(a) and 'VT' = any (bereiche_fuer(a))
  from (select case when p_schreiben then array['vertrieb.huetten:S', 'vertrieb.planung:S']
                    else array['vertrieb.huetten:L', 'vertrieb.planung:L'] end as a) x;
$$;
revoke all on function public.vt_huetten_darf(boolean) from public;
revoke all on function public.vt_huetten_darf(boolean) from anon;
grant execute on function public.vt_huetten_darf(boolean) to authenticated;

-- 3) Einsätze -------------------------------------------------------------------------
create table if not exists public.vt_huette_einsatz (
  id bigint generated always as identity primary key,
  stand_id bigint not null references public.vt_stand (id) on delete cascade,
  saison_jahr int not null check (saison_jahr between 2000 and 2100),
  art text not null check (art in ('aufbau', 'abbau')),
  datum date not null,
  reihenfolge int not null default 0,
  erledigt_am timestamptz,
  erledigt_von uuid default null references public.profiles (id) on delete set null,
  foto_pfad text,
  notiz text,
  vermieter_informiert_am timestamptz,
  vermieter_informiert_von uuid references public.profiles (id) on delete set null,
  geaendert_am timestamptz not null default now(),
  constraint vt_huette_einsatz_eindeutig unique (stand_id, saison_jahr, art),
  -- Nutzer-Vorgabe: Aufbau nur mit Foto
  constraint vt_huette_einsatz_aufbau_foto check (art <> 'aufbau' or erledigt_am is null or foto_pfad is not null)
);
create index if not exists idx_vt_huette_einsatz_datum on public.vt_huette_einsatz (datum);

alter table public.vt_huette_einsatz enable row level security;
drop policy if exists "vt_huetten_lesen" on public.vt_huette_einsatz;
create policy "vt_huetten_lesen" on public.vt_huette_einsatz for select to authenticated
  using ((select public.vt_huetten_darf(false)));
drop policy if exists "vt_huetten_pflegen" on public.vt_huette_einsatz;
create policy "vt_huetten_pflegen" on public.vt_huette_einsatz for all to authenticated
  using ((select public.vt_huetten_darf(true)))
  with check ((select public.vt_huetten_darf(true)));
revoke all on public.vt_huette_einsatz from anon;
grant select, insert, update, delete on public.vt_huette_einsatz to authenticated;
drop trigger if exists trg_audit_vt_huette_einsatz on public.vt_huette_einsatz;
create trigger trg_audit_vt_huette_einsatz after insert or update or delete on public.vt_huette_einsatz
  for each row execute function public.write_audit_log();

-- 4) Stände und Stand-Saison für die Hütten-Seite lesbar ------------------------------------
drop policy if exists "vt_huetten_lesen" on public.vt_stand;
create policy "vt_huetten_lesen" on public.vt_stand for select to authenticated
  using ((select public.vt_huetten_darf(false)));
drop policy if exists "vt_huetten_lesen" on public.vt_stand_saison;
create policy "vt_huetten_lesen" on public.vt_stand_saison for select to authenticated
  using ((select public.vt_huetten_darf(false)));

-- Hof-Position (Start der Route) auch für das Hütten-Recht
create or replace function public.vt_hof_area()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select g.area
    from fahrzeug_geofence g
   where g.ist_hof
     and g.area is not null
     and (public.is_admin()
          or public.darf_any(array['vertrieb.planung:L', 'vertrieb.planung:S', 'vertrieb.huetten:L',
                                   'fahrzeuge.stammdaten:L', 'fahrzeuge.uebersicht:L']))
   order by g.traccar_geofence_id
   limit 1
$$;

-- 5) Fotos (nur Ordner huetten/ - Kontrollfotos regelt Migration 2026-12-03d) ------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('vertrieb-fotos', 'vertrieb-fotos', false)
on conflict (id) do nothing;

drop policy if exists "vertrieb_fotos_lesen" on storage.objects;
create policy "vertrieb_fotos_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'vertrieb-fotos' and name like 'huetten/%' and (select public.vt_huetten_darf(false)));
drop policy if exists "vertrieb_fotos_hochladen" on storage.objects;
create policy "vertrieb_fotos_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'vertrieb-fotos' and name like 'huetten/%' and (select public.vt_huetten_darf(true)));
drop policy if exists "vertrieb_fotos_loeschen" on storage.objects;
create policy "vertrieb_fotos_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'vertrieb-fotos' and name like 'huetten/%' and (select public.vt_huetten_darf(true)));
