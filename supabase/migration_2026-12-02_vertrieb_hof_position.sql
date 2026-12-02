-- Vertrieb Paket 5 (docs/vertrieb-anregungen-plan.md): Straßenrouten ab Hof.
-- Die Touren starten an der Traccar-Geofence mit ist_hof = true. Die Tabelle
-- fahrzeug_geofence dürfen nur Nutzer mit Fahrzeug-Rechten lesen - der
-- Vertrieb braucht aber nur den Hof-Punkt. Diese Funktion gibt genau diese
-- Fläche (Traccar-WKT, z.B. "CIRCLE (lat lon, radius)" oder "POLYGON ((lat
-- lon, ...))") heraus, und nur an Nutzer mit Vertriebs- oder Fahrzeug-Rechten.
-- Keine Tabellenänderung.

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
          or public.darf_any(array['vertrieb.planung:L', 'vertrieb.planung:S',
                                   'fahrzeuge.stammdaten:L', 'fahrzeuge.uebersicht:L']))
   order by g.traccar_geofence_id
   limit 1
$$;

revoke all on function public.vt_hof_area() from public;
revoke all on function public.vt_hof_area() from anon;
grant execute on function public.vt_hof_area() to authenticated;
