-- ============================================================================
-- Migration 2026-12-19: Schichten an den Spinnen enden automatisch
--
-- Nutzer-Vorgabe 2026-12-19: Bisher endete eine Schicht nie von selbst (ein
-- ausgeschiedener Mitarbeiter blieb tagelang an SPINNE-020 angemeldet und
-- bekam eine spaetere Testkiste zugeordnet). Neu:
--
--  1. Schicht endet nach 60 min (ernte_konfig.schicht_inaktiv_min) ohne
--     Aktivitaet. Aktivitaet = Kisten-/Kartenscan an der Maschine ODER
--     Bewegung der Spinne um mehr als 15 m (ernte_konfig.bewegung_radius_m,
--     GPS-Zittern im Stand zaehlt nicht). Schichtende = Zeitpunkt der
--     letzten Aktivitaet (nicht der Zeitpunkt, an dem es auffaellt).
--  2. Nach einer langen Pause geht es automatisch weiter: faehrt die Spinne
--     wieder los oder wird eine Kiste gescannt, oeffnet sich am SELBEN TAG
--     eine neue Schicht fuer dieselbe Karte (quelle 'fortsetzung') - aber
--     nur, wenn danach niemand anderes an der Maschine angemeldet war und
--     die Person nicht inzwischen an einer anderen Maschine ist.
--  3. Eine Karte eines INAKTIVEN Mitarbeiters oeffnet keine Schicht mehr
--     (Scan bekommt verarbeitung_fehler, bestehende Schicht bleibt).
--  4. Wird ein Mitarbeiter deaktiviert, endet seine offene Schicht
--     (Trigger auf employees, Ende = letzte Aktivitaet).
--  5. Admin-Knopf: ernte_schicht_beenden(id) - Recht ernte.ernte:S.
--  6. Kisten werden der Schicht zugeordnet, die zum SCAN-ZEITPUNKT an der
--     Maschine lief (wichtig fuer verspaetet nachgelieferte Scans).
--
-- Die Pruefung laeuft am Ende jedes ernte_scan_verarbeiten()-Laufs (pg_cron
-- jede Minute) - kein neuer Cron-Job noetig. Am Ende dieser Migration wird
-- einmal aufgeraeumt (schliesst z.B. die seit Tagen offene Schicht).
--
-- In der Supabase SQL-Konsole ausfuehren. Jede Anweisung wiederholbar.
-- ============================================================================

-- 1. Neue Spalten ------------------------------------------------------------
alter table ernte_schicht add column if not exists ende_grund text;
alter table ernte_schicht add column if not exists letzte_aktivitaet timestamptz;
alter table ernte_schicht add column if not exists beendet_von uuid references profiles (id);

alter table ernte_schicht drop constraint if exists ernte_schicht_ende_grund_check;
alter table ernte_schicht add constraint ernte_schicht_ende_grund_check check (
  ende_grund is null
  or ende_grund in ('wechsel', 'andere_maschine', 'inaktiv', 'deaktiviert', 'admin')
);

create index if not exists idx_ernte_schicht_offen
  on ernte_schicht (maschine_id) where ende is null;

-- 2. Schwellwerte -----------------------------------------------------------
insert into ernte_konfig (schluessel, wert, beschreibung) values
  ('schicht_inaktiv_min', '60', 'Schicht endet nach so vielen Minuten ohne Scan und ohne Bewegung (Ende = letzte Aktivitaet)'),
  ('bewegung_radius_m', '15', 'Erst eine Ortsveraenderung ueber diesen Radius zaehlt als Bewegung (GPS-Zittern im Stand zaehlt nicht)')
on conflict (schluessel) do nothing;

update ernte_konfig
set beschreibung = 'Nicht mehr verwendet - ersetzt durch schicht_inaktiv_min (2026-12-19)'
where schluessel = 'schicht_timeout_min';

-- 3. Hilfsfunktionen --------------------------------------------------------
-- Abstand in Metern (Haversine) - reicht fuer Feldgroessen voellig.
create or replace function ernte_distanz_m(
  lat1 double precision, lng1 double precision,
  lat2 double precision, lng2 double precision
) returns double precision
language sql immutable
set search_path = public
as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$$;

-- Zeitpunkt, an dem die Maschine an ihrem jetzigen Standort angekommen ist
-- (= letzte echte Bewegung), betrachtet ab p_ab. NULL, wenn es seit p_ab
-- keine Position gibt oder sie sich seitdem nicht ueber den Radius hinaus
-- bewegt hat. Security invoker: liest ernte_position mit den Rechten des
-- Aufrufers (in den security-definer-Funktionen unten also voll).
create or replace function ernte_letzte_bewegung(
  p_maschine_id bigint, p_ab timestamptz, p_radius_m double precision
) returns timestamptz
language plpgsql stable
set search_path = public
as $$
declare
  v_letzte record;
  v_weg timestamptz;
begin
  select lat, lng, zeitpunkt into v_letzte
  from ernte_position
  where maschine_id = p_maschine_id and zeitpunkt >= p_ab and zeitpunkt <= now()
  order by zeitpunkt desc limit 1;
  if v_letzte is null then return null; end if;

  -- juengste Position, die noch ausserhalb des Radius um den jetzigen
  -- Standort lag = kurz bevor die Maschine hier zum Stehen kam
  select max(zeitpunkt) into v_weg
  from ernte_position
  where maschine_id = p_maschine_id
    and zeitpunkt >= p_ab and zeitpunkt <= v_letzte.zeitpunkt
    and ernte_distanz_m(lat, lng, v_letzte.lat, v_letzte.lng) > p_radius_m;
  if v_weg is null then return null; end if;

  return (
    select min(zeitpunkt) from ernte_position
    where maschine_id = p_maschine_id and zeitpunkt > v_weg and zeitpunkt <= v_letzte.zeitpunkt
  );
end;
$$;

-- Letzte Aktivitaet einer Schicht: Beginn, letzter Scan oder letzte Bewegung.
create or replace function ernte_schicht_aktivitaet(p_schicht_id bigint)
returns timestamptz
language plpgsql stable
set search_path = public
as $$
declare
  s record;
  v_radius double precision;
begin
  select * into s from ernte_schicht where id = p_schicht_id;
  if s is null then return null; end if;
  select coalesce((select wert::double precision from ernte_konfig where schluessel = 'bewegung_radius_m'), 15)
    into v_radius;
  return greatest(
    s.beginn,
    s.letzte_aktivitaet,
    ernte_letzte_bewegung(s.maschine_id, s.beginn, v_radius)
  );
end;
$$;

revoke execute on function ernte_distanz_m(double precision, double precision, double precision, double precision) from public, anon;
grant execute on function ernte_distanz_m(double precision, double precision, double precision, double precision) to authenticated;
revoke execute on function ernte_letzte_bewegung(bigint, timestamptz, double precision) from public, anon;
grant execute on function ernte_letzte_bewegung(bigint, timestamptz, double precision) to authenticated;
revoke execute on function ernte_schicht_aktivitaet(bigint) from public, anon;
grant execute on function ernte_schicht_aktivitaet(bigint) to authenticated;

-- 4. Aufraeumen: inaktive Schichten schliessen, nach Pause fortsetzen -------
create or replace function ernte_schichten_aufraeumen()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_inaktiv_min int;
  v_radius double precision;
  s record;
  v_akt timestamptz;
  v_anker record;
  v_los timestamptz;
begin
  select coalesce((select wert::int from ernte_konfig where schluessel = 'schicht_inaktiv_min'), 60)
    into v_inaktiv_min;
  select coalesce((select wert::double precision from ernte_konfig where schluessel = 'bewegung_radius_m'), 15)
    into v_radius;

  -- a) Sicherheitsnetz: offene Schichten inaktiver Mitarbeiter schliessen
  for s in
    select es.id from ernte_schicht es join employees e on e.id = es.employee_id
    where es.ende is null and not e.aktiv
  loop
    update ernte_schicht
    set ende = least(now(), ernte_schicht_aktivitaet(s.id)), ende_grund = 'deaktiviert'
    where id = s.id;
  end loop;

  -- b) Schichten ohne Aktivitaet beenden. Vorfilter ohne GPS-Rechnung:
  --    wer in der Frist gescannt hat oder gerade erst begonnen hat, bleibt.
  for s in
    select id from ernte_schicht
    where ende is null
      and greatest(beginn, coalesce(letzte_aktivitaet, beginn)) < now() - make_interval(mins => v_inaktiv_min)
  loop
    v_akt := ernte_schicht_aktivitaet(s.id);
    if v_akt < now() - make_interval(mins => v_inaktiv_min) then
      update ernte_schicht set ende = v_akt, ende_grund = 'inaktiv' where id = s.id;
    end if;
  end loop;

  -- c) Fortsetzung nach Pause: Maschine ohne offene Schicht, deren letzte
  --    Schicht heute wegen Inaktivitaet endete, faehrt wieder los.
  for s in
    select distinct on (es.maschine_id) es.*
    from ernte_schicht es
    join ernte_maschine m on m.id = es.maschine_id and m.aktiv
    where es.ende is not null
      and es.ende > now() - interval '20 hours'
      and not exists (select 1 from ernte_schicht o where o.maschine_id = es.maschine_id and o.ende is null)
    order by es.maschine_id, es.beginn desc
  loop
    continue when s.ende_grund is distinct from 'inaktiv';
    -- Standort beim Schichtende
    select lat, lng into v_anker from ernte_position
    where maschine_id = s.maschine_id and zeitpunkt <= s.ende
    order by zeitpunkt desc limit 1;
    continue when v_anker is null;

    select min(zeitpunkt) into v_los from ernte_position
    where maschine_id = s.maschine_id and zeitpunkt > s.ende and zeitpunkt <= now()
      and ernte_distanz_m(lat, lng, v_anker.lat, v_anker.lng) > v_radius;
    continue when v_los is null;

    perform ernte_schicht_fortsetzen(s.maschine_id, v_los);
  end loop;
end;
$$;

-- Neue Schicht fuer die Karte der letzten (wegen Inaktivitaet beendeten)
-- Schicht an dieser Maschine, wenn das am selben Tag ist und die Person
-- nicht deaktiviert/anderswo angemeldet ist. Liefert die neue Schicht-ID
-- oder NULL.
create or replace function ernte_schicht_fortsetzen(p_maschine_id bigint, p_zeitpunkt timestamptz)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_letzte record;
  v_neu bigint;
begin
  if exists (select 1 from ernte_schicht where maschine_id = p_maschine_id and ende is null) then
    return null;
  end if;

  select * into v_letzte from ernte_schicht
  where maschine_id = p_maschine_id and beginn <= p_zeitpunkt
  order by beginn desc limit 1;

  if v_letzte is null
     or v_letzte.ende_grund is distinct from 'inaktiv'
     or v_letzte.ende > p_zeitpunkt
     or (v_letzte.ende at time zone 'Europe/Berlin')::date
        <> (p_zeitpunkt at time zone 'Europe/Berlin')::date then
    return null;
  end if;

  if v_letzte.employee_id is not null
     and not exists (select 1 from employees where id = v_letzte.employee_id and aktiv) then
    return null;
  end if;

  if exists (
    select 1 from ernte_schicht
    where ende is null
      and (tag_uid = v_letzte.tag_uid
           or (v_letzte.employee_id is not null and employee_id = v_letzte.employee_id))
  ) then
    return null;
  end if;

  insert into ernte_schicht (maschine_id, employee_id, tag_uid, beginn, quelle)
  values (p_maschine_id, v_letzte.employee_id, v_letzte.tag_uid, p_zeitpunkt, 'fortsetzung')
  returning id into v_neu;
  return v_neu;
end;
$$;

revoke execute on function ernte_schichten_aufraeumen() from public, anon, authenticated;
revoke execute on function ernte_schicht_fortsetzen(bigint, timestamptz) from public, anon, authenticated;

-- 5. Deaktivieren beendet die Schicht ---------------------------------------
create or replace function ernte_schicht_bei_deaktivierung()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s record;
begin
  if old.aktiv and not new.aktiv then
    begin
      for s in select id from ernte_schicht where employee_id = new.id and ende is null loop
        update ernte_schicht
        set ende = least(now(), ernte_schicht_aktivitaet(s.id)), ende_grund = 'deaktiviert'
        where id = s.id;
      end loop;
    exception when others then
      -- Deaktivieren darf daran nie scheitern; das Aufraeumen im
      -- Minutentakt schliesst die Schicht dann spaetestens.
      raise warning 'ernte_schicht_bei_deaktivierung: %', sqlerrm;
    end;
  end if;
  return new;
end;
$$;

revoke execute on function ernte_schicht_bei_deaktivierung() from public, anon, authenticated;

drop trigger if exists trg_ernte_schicht_bei_deaktivierung on employees;
create trigger trg_ernte_schicht_bei_deaktivierung
  after update of aktiv on employees
  for each row execute function ernte_schicht_bei_deaktivierung();

-- 6. Admin: Schicht von Hand beenden ----------------------------------------
create or replace function ernte_schicht_beenden(p_schicht_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.darf('ernte.ernte:S') then
    raise exception 'Keine Berechtigung';
  end if;
  update ernte_schicht
  set ende = least(now(), ernte_schicht_aktivitaet(id)), ende_grund = 'admin', beendet_von = auth.uid()
  where id = p_schicht_id and ende is null;
  if not found then
    raise exception 'Die Schicht ist schon beendet.';
  end if;
end;
$$;

revoke execute on function ernte_schicht_beenden(bigint) from public, anon;
grant execute on function ernte_schicht_beenden(bigint) to authenticated;

-- 7. Offene Schichten fuer den Ueberblick -----------------------------------
create or replace view ernte_schicht_offen as
select
  s.id,
  s.maschine_id,
  m.nummer as maschine_nummer,
  m.bezeichnung as maschine_bezeichnung,
  s.employee_id,
  e.name,
  e.vorname,
  e.personal_nr,
  s.tag_uid,
  s.beginn,
  s.quelle,
  ernte_schicht_aktivitaet(s.id) as letzte_aktivitaet
from ernte_schicht s
join ernte_maschine m on m.id = s.maschine_id
left join employees e on e.id = s.employee_id
where s.ende is null;

alter view ernte_schicht_offen set (security_invoker = true);
revoke all on ernte_schicht_offen from public, anon;
grant select on ernte_schicht_offen to authenticated;

-- 8. Scan-Verarbeitung (Stand 2026-12-07c + Aenderungen 2026-12-19) -------
create or replace function ernte_scan_verarbeiten()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  zeile record;
  sperrzeit_s int;
  tara_standard numeric;
  doppelwaegung_min int;
  letzte_gleiche_lesung timestamptz;
  v_maschine record;
  v_personal_nr text;
  v_suffix text;
  v_employee_id uuid;
  v_offene_schicht record;
  v_schicht_id bigint;
  v_schicht_employee_id uuid;
  v_feld_id bigint;
  v_bereits_offener_zyklus_id bigint;
  v_offener_zyklus record;
  v_inaktiv_id uuid;
begin
  -- rollenpruefung 2026-11-24 (aus migration_2026-11-24c, live vorhanden)
  if auth.uid() is not null and (not hat_aktive_rolle()) then raise exception 'Keine Berechtigung'; end if;

  -- 2026-12-07c: nur ein Lauf gleichzeitig (cron, Waage, ernte-ingest).
  perform pg_advisory_xact_lock(hashtext('ernte_scan_verarbeiten'));
  select coalesce(
    (select wert::int from ernte_konfig where schluessel = 'sperrzeit_tag_s'), 15
  ) into sperrzeit_s;
  select coalesce(
    (select wert::numeric from ernte_konfig where schluessel = 'tara_kg_standard'), 0
  ) into tara_standard;
  select coalesce(
    (select wert::int from ernte_konfig where schluessel = 'doppelwaegung_minuten'), 15
  ) into doppelwaegung_min;

  for zeile in
    select * from ernte_scan where verarbeitet_am is null order by zeitpunkt asc
  loop
    begin
      -- Sperrzeit-Pruefung (Dauerscan-Modus meldet denselben Code
      -- mehrmals/Sekunde) - nur fuer person_login/kiste relevant, nicht fuer
      -- gewicht/batterie.
      if zeile.ereignis in ('person_login', 'kiste') then
        select max(zeitpunkt) into letzte_gleiche_lesung
        from ernte_scan
        where tag_uid = zeile.tag_uid
          and ereignis = zeile.ereignis
          and verarbeitet_am is not null
          and id <> zeile.id
          and zeitpunkt between zeile.zeitpunkt - make_interval(secs => sperrzeit_s) and zeile.zeitpunkt;

        if letzte_gleiche_lesung is not null then
          update ernte_scan set verarbeitet_am = now() where id = zeile.id;
          continue;
        end if;
      end if;

      -- Maschine ermitteln (ueber die Box-Kennung im roh-Feld - maschine_id
      -- selbst wird vom Ingest noch nicht aufgeloest, siehe ernte-ingest).
      v_maschine := null;
      if zeile.quelle = 'maschine' then
        select * into v_maschine from ernte_maschine
        where box_seriennummer = (zeile.roh ->> 'box')
           or traccar_unique_id = (zeile.roh ->> 'box')
        order by (box_seriennummer = (zeile.roh ->> 'box')) desc nulls last
        limit 1;

        if v_maschine is null then
          update ernte_scan
          set verarbeitet_am = now(),
              verarbeitung_fehler = 'unbekannte maschine: ' || coalesce(zeile.roh ->> 'box', '?')
          where id = zeile.id;
          continue;
        end if;

        if not v_maschine.aktiv then
          update ernte_scan
          set verarbeitung_fehler = 'maschine inaktiv'
          where id = zeile.id;
          continue;
        end if;
      end if;

      if zeile.ereignis = 'person_login' then
        -- Code-Schema (Nutzer-Vorgabe 2026-10-22): "P-<personal_nr>-<suffix>",
        -- z.B. "P-2412-A1B2C3D4". Der Suffix ist IMMER das letzte
        -- Bindestrich-Segment (greedy ".*" sucht sich automatisch den
        -- LETZTEN Bindestrich - robust, falls eine Personalnummer selbst
        -- einen Bindestrich enthaelt).
        v_personal_nr := null;
        v_suffix := null;
        v_employee_id := null;
        if zeile.tag_uid ~ '^P-.+-[0-9A-Fa-f]{8}$' then
          v_personal_nr := substring(zeile.tag_uid from '^P-(.*)-[0-9A-Fa-f]{8}$');
          v_suffix := upper(substring(zeile.tag_uid from '[0-9A-Fa-f]{8}$'));

          select e.id into v_employee_id
          from employees e
          join ernte_ausweis a on a.employee_id = e.id
          where e.personal_nr = v_personal_nr
            and a.suffix = v_suffix
            and e.aktiv;

          -- 2026-12-19: Karte gehoert zu einem INAKTIVEN Mitarbeiter ->
          -- keine Schicht oeffnen und nichts an bestehenden aendern.
          if v_employee_id is null then
            select e.id into v_inaktiv_id
            from employees e
            join ernte_ausweis a on a.employee_id = e.id
            where e.personal_nr = v_personal_nr
              and a.suffix = v_suffix
              and not e.aktiv
            limit 1;
            if v_inaktiv_id is not null then
              update ernte_scan
              set verarbeitet_am = now(),
                  verarbeitung_fehler = 'Mitarbeiter ist inaktiv - keine Anmeldung (Karte ' || zeile.tag_uid || ')'
              where id = zeile.id;
              continue;
            end if;
          end if;
        end if;

        -- Ein-Maschine-Regel, hartes Invariant (Nutzer-Vorgabe 2026-10-22:
        -- "darf absolut nicht sein, dass dieselbe Person an zwei Maschinen
        -- gleichzeitig angemeldet ist"): offene Schicht an einer ANDEREN
        -- Maschine sofort schliessen - sowohl ueber den rohen Kartencode
        -- (greift auch bei nicht aufloesbaren Codes) als auch ueber die
        -- aufgeloeste Person (falls dieselbe Person je zwei Karten haben
        -- sollte). Kein manueller Logout noetig.
        update ernte_schicht
        set ende = greatest(beginn, zeile.zeitpunkt), ende_grund = 'andere_maschine'
        where ende is null
          and maschine_id <> v_maschine.id
          and (
            tag_uid = zeile.tag_uid
            or (v_employee_id is not null and employee_id = v_employee_id)
          );

        select * into v_offene_schicht from ernte_schicht
        where maschine_id = v_maschine.id and ende is null
        order by beginn desc limit 1;

        if v_offene_schicht is null then
          -- Niemand an dieser Maschine angemeldet -> neue Schicht.
          insert into ernte_schicht (maschine_id, employee_id, tag_uid, beginn, quelle)
          values (v_maschine.id, v_employee_id, zeile.tag_uid, zeile.zeitpunkt, 'scan');

        elsif v_offene_schicht.tag_uid = zeile.tag_uid then
          -- Dieselbe Karte scannt erneut, waehrend ihre eigene Schicht noch
          -- offen ist - keine neue Schicht, aber ggf. den Namen nachtraeglich
          -- aufloesen (z.B. Ausweis wurde erst NACH dem Einloggen gedruckt).
          if v_offene_schicht.employee_id is null and v_employee_id is not null then
            update ernte_schicht
            set employee_id = v_employee_id
            where id = v_offene_schicht.id;
          end if;
          -- 2026-12-19: erneuter Kartenscan zaehlt als Aktivitaet
          update ernte_schicht
          set letzte_aktivitaet = greatest(coalesce(letzte_aktivitaet, zeile.zeitpunkt), zeile.zeitpunkt)
          where id = v_offene_schicht.id;

        else
          -- Nutzer-Entscheidung 2026-10-22: eine ANDERE Karte an DERSELBEN
          -- Maschine bedeutet einen impliziten Schichtwechsel - alte Schicht
          -- schliessen, neue oeffnen. Spiegelbildlich zur Ein-Maschine-Regel
          -- oben (dort: dieselbe Person, andere Maschine).
          update ernte_schicht
          set ende = greatest(beginn, zeile.zeitpunkt), ende_grund = 'wechsel'
          where id = v_offene_schicht.id;

          insert into ernte_schicht (maschine_id, employee_id, tag_uid, beginn, quelle)
          values (v_maschine.id, v_employee_id, zeile.tag_uid, zeile.zeitpunkt, 'scan');
        end if;

      elsif zeile.ereignis = 'kiste' then
        -- Nutzer-Vorgabe 2026-10-22: GENAU DIESE Kiste darf keinen neuen
        -- Zyklus starten, solange ihr letzter Zyklus noch offen (=
        -- ungewogen) ist - unabhaengig davon, an welcher Maschine. Vor
        -- jeder sonstigen Kisten-Logik pruefen, damit ein versehentlicher
        -- Doppel-Scan nicht klaglos einen zweiten Zyklus anlegt.
        v_bereits_offener_zyklus_id := null;
        select id into v_bereits_offener_zyklus_id
        from ernte_kiste_zyklus
        where tag_uid = zeile.tag_uid and status = 'offen'
        limit 1;

        -- 2026-11-28: offener Zyklus von einem FRUEHEREN Tag = Kiste ging
        -- verloren (ungewogen geleert) und wird jetzt neu befuellt -> alten
        -- Zyklus als verloren abschliessen, neuen normal starten. Sonst
        -- landete das naechste Gewicht beim alten Tag/der alten Person.
        -- Am selben Tag bleibt die Sperre gegen Doppelscans.
        if v_bereits_offener_zyklus_id is not null then
          update ernte_kiste_zyklus
          set status = 'verworfen',
              verworfen_am = now(),
              verworfen_grund = 'automatisch: Kiste am '
                || to_char(zeile.zeitpunkt at time zone 'Europe/Berlin', 'DD.MM.YYYY')
                || ' ungewogen neu befuellt'
          where id = v_bereits_offener_zyklus_id
            and (befuellt_am at time zone 'Europe/Berlin')::date
                < (zeile.zeitpunkt at time zone 'Europe/Berlin')::date;
          if found then
            v_bereits_offener_zyklus_id := null;
          end if;
        end if;

        if v_bereits_offener_zyklus_id is not null then
          update ernte_scan
          set verarbeitet_am = now(),
              verarbeitung_fehler = 'Kiste ' || zeile.tag_uid
                || ' hat bereits einen offenen, ungewogenen Zyklus (#'
                || v_bereits_offener_zyklus_id
                || ') - muss erst gewogen werden, bevor sie erneut befuellt werden kann'
          where id = zeile.id;
          continue;
        end if;

        -- Bewusst ueber zwei einzelne Skalar-Variablen statt Feldzugriff auf
        -- eine moeglicherweise leere record-Variable - eindeutig statt sich
        -- auf record-NULL-Semantik zu verlassen.
        v_schicht_id := null;
        v_schicht_employee_id := null;
        -- 2026-12-19: Schicht, die zum SCAN-ZEITPUNKT lief (auch eine
        -- inzwischen beendete - z.B. bei verspaetet nachgelieferten Scans).
        select id, employee_id into v_schicht_id, v_schicht_employee_id
        from ernte_schicht
        where maschine_id = v_maschine.id
          and beginn <= zeile.zeitpunkt
          and (ende is null or ende >= zeile.zeitpunkt)
        order by beginn desc limit 1;

        -- sonst: nach langer Pause am selben Tag weitermachen
        if v_schicht_id is null then
          v_schicht_id := ernte_schicht_fortsetzen(v_maschine.id, zeile.zeitpunkt);
          if v_schicht_id is not null then
            select employee_id into v_schicht_employee_id from ernte_schicht where id = v_schicht_id;
          end if;
        end if;

        -- sonst wie bisher: offene Schicht an der Maschine (Kiste kurz vor
        -- dem Kartenscan)
        if v_schicht_id is null then
          select id, employee_id into v_schicht_id, v_schicht_employee_id
          from ernte_schicht
          where maschine_id = v_maschine.id and ende is null
          order by beginn desc limit 1;
        end if;

        if v_schicht_id is not null then
          update ernte_schicht
          set letzte_aktivitaet = greatest(coalesce(letzte_aktivitaet, zeile.zeitpunkt), zeile.zeitpunkt)
          where id = v_schicht_id;
        end if;

        -- Juengste bekannte Position dieser Maschine zum Scan-Zeitpunkt ->
        -- Feld. Ohne Poller/Position bleibt feld_id einfach NULL (kein
        -- Fehler, siehe Migrationskopf der Erst-Migration).
        v_feld_id := null;
        select feld_id into v_feld_id from ernte_position
        where maschine_id = v_maschine.id and zeitpunkt <= zeile.zeitpunkt
        order by zeitpunkt desc limit 1;

        update ernte_kiste_zyklus
        set voll_am = zeile.zeitpunkt, voll_lat = zeile.lat, voll_lng = zeile.lng
        where id = (
          select id from ernte_kiste_zyklus
          where maschine_id = v_maschine.id and status = 'offen'
          order by befuellt_am desc limit 1
        );

        insert into ernte_kiste_zyklus (
          tag_uid, maschine_id, schicht_id, employee_id,
          befuellt_am, befuellt_lat, befuellt_lng, feld_id, status
        ) values (
          zeile.tag_uid, v_maschine.id,
          v_schicht_id, v_schicht_employee_id,
          zeile.zeitpunkt, zeile.lat, zeile.lng, v_feld_id, 'offen'
        );

      elsif zeile.ereignis = 'gewicht' then
        -- Schutz gegen Doppelwaegung (Nutzer-Vorgabe 2026-11-04): dieselbe
        -- Kiste wurde innerhalb der Schutzfrist bereits fertig gewogen (z.B.
        -- versehentlich zweimal ueber die Waage geschickt) - altes Ergebnis
        -- verwerfen, bevor unten ganz normal weiterverarbeitet wird. Sonst
        -- wuerde unten mangels offenem Zyklus ein zweiter, doppelt
        -- zaehlender "ungeklaert"-Datensatz entstehen.
        delete from ernte_kiste_zyklus
        where tag_uid = zeile.tag_uid
          and status = 'gewogen'
          and gewogen_am >= zeile.zeitpunkt - make_interval(mins => doppelwaegung_min);

        select * into v_offener_zyklus from ernte_kiste_zyklus
        where tag_uid = zeile.tag_uid and status = 'offen'
        order by befuellt_am desc limit 1;

        if v_offener_zyklus is null then
          insert into ernte_kiste_zyklus (
            tag_uid, befuellt_am, gewogen_am, gewicht_brutto_kg, tara_kg, waage_id, status
          ) values (
            zeile.tag_uid, zeile.zeitpunkt, zeile.zeitpunkt,
            zeile.gewicht_kg, tara_standard, zeile.waage_id, 'ungeklaert'
          );
        else
          update ernte_kiste_zyklus
          set gewogen_am = zeile.zeitpunkt,
              gewicht_brutto_kg = zeile.gewicht_kg,
              tara_kg = coalesce(tara_kg, tara_standard),
              waage_id = zeile.waage_id,
              status = 'gewogen'
          where id = v_offener_zyklus.id;
        end if;

      elsif zeile.ereignis = 'batterie' then
        -- v1.1 (ernte_maschine_energie), noch nicht gebaut - Zeile einfach
        -- als verarbeitet markieren, nichts verloren (roh bleibt in
        -- ernte_scan erhalten).
        null;
      end if;

      update ernte_scan
      set verarbeitet_am = now(), verarbeitung_fehler = null
      where id = zeile.id;

    exception when others then
      update ernte_scan set verarbeitung_fehler = sqlerrm where id = zeile.id;
    end;
  end loop;

  -- 2026-12-19: Schichten ohne Aktivitaet beenden / nach Pause fortsetzen.
  -- Fehler hier duerfen die Scan-Verarbeitung nicht zurueckrollen.
  begin
    perform ernte_schichten_aufraeumen();
  exception when others then
    raise warning 'ernte_schichten_aufraeumen: %', sqlerrm;
  end;
end;
$$;

grant execute on function ernte_scan_verarbeiten() to authenticated;


-- 9. Einmal sofort aufraeumen (schliesst seit Tagen offene Schichten) -------
select ernte_schichten_aufraeumen();
