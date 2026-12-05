-- ============================================================================
-- Migration 2026-12-05: Tourentafel für den Bildschirm in der Logistikhalle
--
-- Nutzer 2026-12-05: Ein Fernseher in der Halle zeigt die Touren des Tages
-- "fast wie am Flughafen": Abfahrt, Tour, Ziel (Fahrer-Stand), Fahrzeug,
-- Fahrer und den Live-Status aus dem GPS (am Hof / abgefahren / am Stand /
-- zurück). Namen nur als Vorname + Initial.
--
-- Der Bildschirm meldet sich NICHT mit einem Benutzer an. Er bekommt einen
-- eigenen Anzeige-Schlüssel (in der App von einem Admin erzeugt, in der
-- Datenbank steht nur dessen Hash). Mit dem Schlüssel kann man genau eine
-- Funktion aufrufen, die nur die Tafeldaten von heute liefert:
--   - keine Telefonnummern, keine Löhne, keine Notizen, keine Abwesenheits-
--     gründe, Namen nur Vorname + erster Buchstabe des Nachnamens;
--   - kein Schreiben.
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- ============================================================================

create table if not exists public.vt_halle_zugang (
  id int primary key default 1 check (id = 1),
  schluessel_hash text,
  erstellt_am timestamptz,
  erstellt_von uuid references public.profiles (id) on delete set null
);
alter table public.vt_halle_zugang enable row level security;
-- keine Policies: Zugriff nur über die Funktionen unten
revoke all on public.vt_halle_zugang from anon, authenticated;

-- Admin: neuen Schlüssel setzen (der alte gilt sofort nicht mehr) ------------
create or replace function public.vt_halle_schluessel_setzen(p_schluessel text)
returns void language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Nur Admins können den Hallen-Bildschirm einrichten.';
  end if;
  if p_schluessel is null then
    update vt_halle_zugang set schluessel_hash = null, erstellt_am = now(), erstellt_von = auth.uid() where id = 1;
    return;
  end if;
  if length(p_schluessel) < 32 then
    raise exception 'Schlüssel zu kurz.';
  end if;
  insert into vt_halle_zugang (id, schluessel_hash, erstellt_am, erstellt_von)
  values (1, encode(sha256(convert_to(p_schluessel, 'UTF8')), 'hex'), now(), auth.uid())
  on conflict (id) do update
    set schluessel_hash = excluded.schluessel_hash, erstellt_am = excluded.erstellt_am, erstellt_von = excluded.erstellt_von;
end;
$$;
revoke all on function public.vt_halle_schluessel_setzen(text) from public, anon;
grant execute on function public.vt_halle_schluessel_setzen(text) to authenticated;

-- Admin: ist ein Schlüssel eingerichtet? (nur Zeitpunkt, nie der Hash) -------
create or replace function public.vt_halle_status()
returns jsonb language sql stable security definer
set search_path = public
as $$
  select case when public.is_admin() then
    (select jsonb_build_object('aktiv', z.schluessel_hash is not null, 'erstellt_am', z.erstellt_am)
       from vt_halle_zugang z where z.id = 1)
  end;
$$;
revoke all on function public.vt_halle_status() from public, anon;
grant execute on function public.vt_halle_status() to authenticated;

-- Bildschirm: Tafeldaten von heute ------------------------------------------
create or replace function public.vt_halle_tafel(p_schluessel text)
returns jsonb language plpgsql stable security definer
set search_path = public
as $$
declare
  v_heute date := (now() at time zone 'Europe/Berlin')::date;
  v_jahr int := extract(year from (now() at time zone 'Europe/Berlin'))::int;
  v_beginn timestamptz := (v_heute::timestamp at time zone 'Europe/Berlin');
  v_fz bigint[];
  v_emp uuid[];
begin
  if coalesce(length(p_schluessel), 0) < 32 or not exists (
    select 1 from vt_halle_zugang
     where id = 1 and schluessel_hash is not null
       and schluessel_hash = encode(sha256(convert_to(p_schluessel, 'UTF8')), 'hex')
  ) then
    return null;
  end if;

  -- Fahrzeuge der Touren (Standard + heutige Abweichung)
  select coalesce(array_agg(distinct x), '{}') into v_fz from (
    select fahrzeug_id as x from vt_tour where aktiv and fahrzeug_id is not null
    union select fahrzeug_id from vt_tour_tag where datum = v_heute and fahrzeug_id is not null
  ) f;

  -- Personen, die heute irgendwo stehen können
  select coalesce(array_agg(distinct x), '{}') into v_emp from (
    select employee_id as x from vt_grundplan where saison_jahr = v_jahr
    union select employee_id from vt_grundplan_wechsel where saison_jahr = v_jahr and employee_id is not null
    union select employee_id from vt_tag_aenderung where datum = v_heute and employee_id is not null
  ) p;

  return jsonb_build_object(
    'jetzt', now(),
    'heute', v_heute,
    'feiertage', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'datum', datum, 'name', name))
                             from vt_feiertag where datum = v_heute), '[]'),
    'staende', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', id, 'nummer', nummer, 'name', name, 'lat', lat, 'lng', lng,
                             'radius_m', radius_m, 'aktiv', aktiv, 'ausladen_min', ausladen_min))
                           from vt_stand), '[]'),
    'zeiten', coalesce((select jsonb_agg(jsonb_build_object(
                           'id', id, 'stand_id', stand_id, 'wochentag', wochentag, 'halbtag', halbtag, 'von', von, 'bis', bis))
                         from vt_stand_zeit), '[]'),
    'standSaison', coalesce((select jsonb_agg(jsonb_build_object(
                               'id', id, 'stand_id', stand_id, 'saison_jahr', saison_jahr, 'eroeffnung', eroeffnung, 'schluss', schluss))
                             from vt_stand_saison where saison_jahr = v_jahr), '[]'),
    'touren', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', id, 'tagesart', tagesart, 'nummer', nummer, 'name', name,
                          'fahrzeug_id', fahrzeug_id, 'abfahrt', abfahrt, 'aktiv', aktiv))
                        from vt_tour where aktiv), '[]'),
    'tourStaende', coalesce((select jsonb_agg(jsonb_build_object(
                               'id', ts.id, 'tour_id', ts.tour_id, 'tagesart', ts.tagesart, 'stand_id', ts.stand_id,
                               'reihenfolge', ts.reihenfolge, 'nur_ware', ts.nur_ware))
                             from vt_tour_stand ts join vt_tour t on t.id = ts.tour_id and t.aktiv), '[]'),
    'tourTage', coalesce((select jsonb_agg(jsonb_build_object(
                            'id', id, 'datum', datum, 'tour_id', tour_id, 'fahrzeug_id', fahrzeug_id, 'abfahrt', abfahrt))
                          from vt_tour_tag where datum = v_heute), '[]'),
    'grundplan', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', id, 'saison_jahr', saison_jahr, 'stand_id', stand_id, 'wochentag', wochentag,
                             'halbtag', halbtag, 'employee_id', employee_id))
                           from vt_grundplan where saison_jahr = v_jahr), '[]'),
    'wechsel', coalesce((select jsonb_agg(jsonb_build_object(
                           'id', id, 'saison_jahr', saison_jahr, 'stand_id', stand_id, 'wochentag', wochentag,
                           'halbtag', halbtag, 'ab_datum', ab_datum, 'employee_id', employee_id))
                         from vt_grundplan_wechsel where saison_jahr = v_jahr and ab_datum <= v_heute), '[]'),
    'aenderungen', coalesce((select jsonb_agg(jsonb_build_object(
                               'id', id, 'datum', datum, 'stand_id', stand_id, 'halbtag', halbtag,
                               'employee_id', employee_id, 'geschlossen', geschlossen))
                             from vt_tag_aenderung where datum = v_heute), '[]'),
    -- nur "ist heute nicht da", ohne Grund
    'abwesenheiten', coalesce((select jsonb_agg(jsonb_build_object(
                                 'id', id, 'employee_id', employee_id, 'von', von, 'bis', bis, 'halbtag', halbtag))
                               from vt_abwesenheit where von <= v_heute and bis >= v_heute and employee_id = any (v_emp)), '[]'),
    'personen', coalesce((select jsonb_agg(jsonb_build_object(
                            'id', id, 'kurz', trim(concat_ws(' ', nullif(trim(vorname), ''),
                                                    case when nullif(trim(name), '') is not null then left(trim(name), 1) || '.' end))))
                          from employees where id = any (v_emp)), '[]'),
    'fahrzeuge', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kennzeichen', kennzeichen, 'bezeichnung', bezeichnung))
                           from fahrzeug where id = any (v_fz)), '[]'),
    -- letzte GPS-Position je Fahrzeug (max. 24 h alt)
    'positionen', coalesce((select jsonb_agg(jsonb_build_object(
                              'fahrzeug_id', f.id, 'zeitpunkt', p.zeitpunkt, 'lat', p.lat, 'lng', p.lng,
                              'speed_kmh', p.speed_kmh, 'bewegung', p.bewegung))
                            from unnest(v_fz) as f(id)
                            cross join lateral (
                              select zeitpunkt, lat, lng, speed_kmh, bewegung
                                from fahrzeug_position
                               where fahrzeug_id = f.id and gueltig and zeitpunkt > now() - interval '24 hours'
                               order by zeitpunkt desc limit 1) p), '[]'),
    -- Hof verlassen / erreicht heute (Traccar-Geofence "ist_hof")
    'hofEreignisse', coalesce((select jsonb_agg(jsonb_build_object('fahrzeug_id', e.fahrzeug_id, 'typ', e.typ, 'zeitpunkt', e.zeitpunkt)
                                                order by e.zeitpunkt)
                                 from fahrzeug_ereignis e
                                 join fahrzeug_geofence g on g.traccar_geofence_id = e.geofence_id and g.ist_hof
                                where e.fahrzeug_id = any (v_fz)
                                  and e.typ in ('geofenceEnter', 'geofenceExit')
                                  and e.zeitpunkt >= v_beginn), '[]'),
    'hofArea', (select g.area from fahrzeug_geofence g where g.ist_hof and g.area is not null
                 order by g.traccar_geofence_id limit 1)
  );
end;
$$;
revoke all on function public.vt_halle_tafel(text) from public;
grant execute on function public.vt_halle_tafel(text) to anon, authenticated;

-- Kontrolle
select (select count(*) from public.vt_halle_zugang) as zugang_zeilen;
