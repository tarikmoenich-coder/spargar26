-- ============================================================================
-- Migration 2026-12-04d: Wetter je Verkaufsstand
--
-- Nutzer 2026-12-04: verkaufsrelevante Wetterdaten an den Ständen. Der
-- wetter-poller holt die DWD-MOSMIX-Vorhersage jetzt auch für jeden aktiven
-- Stand mit Koordinaten (nächster Vorhersagepunkt) und trägt die Zuordnung
-- hier ein - genau wie wetter_feld für die Felder. Die Vorhersagestunden
-- selbst stehen weiter in wetter_stunde (gemeinsam für Felder und Stände).
--
--   wetter_stand       Stand -> Vorhersagepunkt (füllt nur der Poller)
--   vt_stand_wetter()  liefert Vertrieb (Lesen) ODER Wetter-Recht die
--                      Vorhersagestunden der Stand-Vorhersagepunkte - der
--                      Vertrieb braucht dafür kein eigenes Wetter-Recht.
--                      Gibt nur DWD-Werte und Stationsnamen heraus.
--
-- Der wetter-poller läuft auch ohne diese Migration weiter (meldet dann nur,
-- dass wetter_stand fehlt). Jede Anweisung einzeln wiederholbar.
-- ============================================================================

create table if not exists public.wetter_stand (
  stand_id bigint primary key references public.vt_stand (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  station_id text references public.wetter_station (id) on delete set null,
  entfernung_km numeric(6, 1),
  aktualisiert timestamptz not null default now()
);

alter table public.wetter_stand enable row level security;
revoke all on public.wetter_stand from anon;
grant select on public.wetter_stand to authenticated;
revoke insert, update, delete on public.wetter_stand from authenticated;
drop policy if exists wetter_stand_lesen on public.wetter_stand;
create policy wetter_stand_lesen on public.wetter_stand for select to authenticated
  using ((select public.vt_darf(false)) or (select public.darf('wetter:L')));

-- Vorhersage für die Stände: ein jsonb (keine 1000-Zeilen-Grenze),
-- Stunden ab jetzt für höchstens p_tage Tage.
create or replace function public.vt_stand_wetter(p_tage int default 7)
returns jsonb language plpgsql stable security definer
set search_path = public
as $$
declare
  v_bis timestamptz := now() + make_interval(days => least(greatest(coalesce(p_tage, 7), 1), 10));
begin
  if auth.uid() is null or not (vt_darf(false) or darf('wetter:L')) then
    return null;
  end if;
  return jsonb_build_object(
    'stationen', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'ausgabe', w.ausgabe) order by w.name)
      from wetter_station w
      where w.id in (select station_id from wetter_stand where station_id is not null)
    ), '[]'::jsonb),
    'stunden', coalesce((
      select jsonb_agg(jsonb_build_object(
        'station_id', h.station_id, 'zeit', h.zeit, 't2m', h.t2m, 'regen_mm', h.regen_mm,
        'regen_wahrsch', h.regen_wahrsch, 'sonne_min', h.sonne_min, 'wolken_proz', h.wolken_proz,
        'wind_ms', h.wind_ms, 'boeen_ms', h.boeen_ms, 'ww', h.ww
      ) order by h.station_id, h.zeit)
      from wetter_stunde h
      where h.station_id in (select station_id from wetter_stand where station_id is not null)
        and h.zeit > now() and h.zeit <= v_bis
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.vt_stand_wetter(int) from public, anon;
grant execute on function public.vt_stand_wetter(int) to authenticated;

-- Kontrolle
select (select count(*) from public.wetter_stand) as staende_mit_wetter,
       has_function_privilege('anon', 'public.vt_stand_wetter(int)', 'execute') as anon_darf_aufrufen;
