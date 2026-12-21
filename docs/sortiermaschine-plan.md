# Sortiermaschine (Strauss / OptiSort) in Spargar – Plan

Stand 21.12.2026. Grundlage: Untersuchungsbericht „Integration der Strauss Spargelsortiermaschine“ (Nutzer + ChatGPT)
und Prüfung des Spargar-Repos. Noch **nichts gebaut**. Dieses Dokument ist der Implementierungsplan zur Abstimmung.

Kennzeichnung: **[GEPRÜFT]** im Repo/Bericht nachgesehen · **[ANNAHME]** plausibel, nicht belegt ·
**[FEHLT]** Information fehlt · **[UNGEPRÜFT]** behauptet, nicht nachgeprüft.

---

## 1. Bestandsaufnahme Spargar (was es schon gibt)

| Bereich | Stand | |
|---|---|---|
| Anwendung | Next.js 14 (App Router), React 18, TypeScript, Tailwind; läuft auf **Vercel** (Auto-Deploy von `main`) | [GEPRÜFT] |
| Datenbank | **Supabase** (Postgres, Projekt `cmlbugppwhytloxjkxmt`), RLS, Rollen über `profiles.rollen` + `hat_rolle()`; Rollen in `lib/rollen.ts` (u. a. `admin`, `geschaeftsfuehrer`, `management`, `erntewirtschaft`, `waage`) | [GEPRÜFT] |
| Migrationen | `supabase/migration_JJJJ-MM-TT_*.sql`, spielt der Nutzer in der Supabase-Konsole ein, voll wiederholbar | [GEPRÜFT] |
| „REST-API“ | Es gibt **kein eigenes Backend auf Hetzner**. Schnittstellen für Geräte sind **Supabase Edge Functions** (Deno), Vorbild `supabase/functions/ernte-ingest` (Bearer-Token, Validierung, idempotentes `upsert` über Unique-Index). Daneben einzelne Next-API-Routen (`app/api/*`). | [GEPRÜFT] |
| Geräte-Agenten im Hofnetz | `tools/ernte-waage-agent` (Node.js `.mjs`, Windows-PC an der Hofwaage `DESKTOP-HV8VR5E`, Dienst über NSSM, Fern-Update per OpenSSH + `update.ps1`, Offline-Warteschlange als JSON-Zeilen-Datei, **bewusst kein SQLite** wegen nativer Binaries unter Windows); `tools/ernte-scan-agent` (Shell auf TRB246) | [GEPRÜFT] |
| Hintergrunddienste auf Hetzner | systemd-Timer mit Node.js: `fahrzeug-poller` (inkl. **Telegram-Alarm**), `ernte-poller`, `wetter-poller`; Secrets in `/etc/*.env` (chmod 600) | [GEPRÜFT] |
| Ernte/Chargen | Erntewirtschaft: `ernte_scan`, `ernte_kiste_zyklus`, `ernte_schicht`, Kisten-QR `K-…`, Personen-QR `P-…`, Feld über GPS (`feld` mit PostGIS) | [GEPRÜFT] |
| Flächen | `feld` (PostGIS) in Spargar, Erstbefüllung aus Pachtwesen2026 | [GEPRÜFT] |
| Mitarbeiter | `employees` (`personal_nr`) | [GEPRÜFT] |
| Logging/Monitoring | `journalctl` auf Hetzner, Live-Status der Waage in `ernte_waage`, Telegram nur beim fahrzeug-poller; **kein zentrales Monitoring** | [GEPRÜFT] |
| Betriebshandbuch | `~/projekte/Betriebshandbuch` (lokal, versioniert) – neue Komponente dort eintragen | [GEPRÜFT] |

**Korrektur zum Bericht, Abschnitt 11:** Die Kette „Hetzner-Server → Spargar Backend → zentrale Datenbank“ gibt es so
nicht. Spargars Datenbank ist Supabase, erreichbar per HTTPS. Der Connector schickt seine Daten **direkt an eine
Supabase Edge Function**. Hetzner braucht es dafür nicht, nur optional für die Überwachung (Abschnitt 7).

---

## 2. Vorschlag: Einbindung in die bestehende Architektur

```
OptiSort-PC (Windows, Postgres 5432)           ← NUR lesend, eigener Leserolle
    │  Hofnetz, Port 5432 nur für die IP des Connector-PCs freigegeben
Connector-PC im Hofnetz (Vorschlag: Waagen-PC DESKTOP-HV8VR5E)
    │  tools/sortier-connector (Node.js, NSSM-Dienst, lokale Ausgangsablage)
    │  HTTPS, ausgehend, Bearer-Token je Connector
Supabase Edge Function „sortier-ingest“  →  Tabellen sortier_*  →  Seiten in Spargar
                                                 ↑
Hetzner: kleiner Wächter-Timer (Herzschlag zu alt in der Saison → Telegram)
```

- **Sprache: Node.js statt Python** [Empfehlung]. Alle Spargar-Agenten sind Node (`.mjs`), Update-/NSSM-Ablauf und
  Warteschlangen-Muster gibt es schon. Postgres-Treiber `pg` ist reines JavaScript (keine nativen Binaries).
  Python wäre machbar, wäre aber die einzige Python-Komponente im Betrieb.
- **Kein SQLite**, sondern dasselbe Datei-Muster wie beim Waagen-Agenten (Abschnitt 6). Begründung im Repo dokumentiert
  (`tools/ernte-waage-agent/queue.mjs`).
- **Connector-Rechner:** Waagen-PC, *wenn* er die Sortiermaschine im Netz erreicht [FEHLT: Netzplan Sortierhalle ↔
  Waage]. Sonst Mini-PC (Windows oder Linux) im selben Netz. **Nichts auf dem OptiSort-PC installieren.**
- **Kein VPN von Hetzner ins Hofnetz:** wäre eine eingehende Verbindung in den Betrieb, mehr Angriffsfläche als ein
  ausgehender Connector.

---

## 3. Datenmodell (Supabase, Präfix `sortier_`)

| Tabelle | Inhalt | Schlüssel |
|---|---|---|
| `sortier_maschine` | Kennung (`X52121`), Name, Standort, aktiv, **Saisonfenster für die Überwachung** (z. B. 01.04.–30.06.) | `id`, unique `kennung` |
| `sortier_connector` | Name, Maschine, **Token-Hash** (sha256, Klartext nie gespeichert), letzter Herzschlag, Version, Statusfelder (DB erreichbar, letzter Abruf, letzte Übertragung, ausstehend, letzter Fehler, Schema-Fingerabdruck) | `id` |
| `sortier_generation` | Je Maschine eine laufende Nummer der Quelldatenbank: neu bei Neuinstallation/Zurücksetzen. Mit Merkmalen zur Erkennung (kleinste ID, erstes Sortierdatum, ggf. `system_identifier`) | (`maschine_id`, `generation`) |
| `sortier_klasse` | `sort_id` → Bezeichnung (`t_sortlist.sort`), erst/zuletzt gesehen, Rohzeile als `jsonb` | (`maschine_id`, `sort_id`) |
| `sortier_klasse_verlauf` | Jede Namensänderung einer `sort_id` mit Zeitpunkt (Bericht Abschnitt 7: Bedeutung kann sich ändern) | |
| `sortier_ergebnis` | Gemappte Spalten von `t_result` (Datum, Zeit, Klasse, `count`, `weight_netto`, `weight_brutto`, `box_number`, `stop_time`, Charge-Felder, Erntehelfer-/Gruppen-/Feld-ID der Quelle …) **plus** `rohdaten jsonb` (ganze Quellzeile), `inhalt_hash`, erstmals empfangen, zuletzt geändert, Anzahl Änderungen, `in_quelle_fehlt` (nie löschen) | (`maschine_id`, `generation`, `quell_id`) |
| `sortier_abgleich` | Protokoll der Konsistenzprüfungen: Tag, Anzahl, Summe Stangen, Summe netto, max. ID – Quelle vs. Spargar, Ergebnis | |

- `sort_date` + `sort_time` sind ortszeitlich ohne Zeitzone [GEPRÜFT im Bericht]. Gespeichert werden beide unverändert
  plus ein berechnetes `sortiert_um timestamptz` (Europe/Berlin). Die doppelte Stunde bei der Zeitumstellung im Oktober
  ist außerhalb der Saison [ANNAHME: im Oktober wird nicht sortiert].
- `spears_in_box`, `weight_in_box`, `gross_weight_in_box` werden **nur roh gespeichert und nicht summiert**, bis ihre
  Bedeutung geklärt ist (Bericht Abschnitt 6: vermutlich kumuliert).
- `grow_date = 2000-01-01` gilt als „nicht gesetzt“ → in der gemappten Spalte `null`, im Rohwert erhalten.
- **Rechte (RLS):** Lesen für `admin`, `geschaeftsfuehrer`, `management`, `erntewirtschaft` (abstimmen). **Kein**
  Schreibrecht für angemeldete Nutzer, geschrieben wird nur über die Edge Function. Auch `anon`, Nutzer ohne Profil und
  inaktive Nutzer werden getestet. Auswertungs-Views mit `security_invoker`.
- Datenmenge unkritisch: ~130.000 Zeilen Altbestand, ~30.000 je Saison [GEPRÜFT im Bericht].

---

## 4. API-Konzept: Edge Function `sortier-ingest`

Alle Aufrufe sind `POST`, JSON, `Authorization: Bearer <Connector-Token>`. Die Funktion bildet den Hash und sucht den
Connector. Kein gemeinsamer Token wie bei `ERNTE_INGEST_TOKEN`, sondern einer je Connector, einzeln sperr- und
tauschbar (passt zu Punkt „Token je Gerät“ der IT-Sicherheitsliste).

| Aktion | Inhalt | Antwort |
|---|---|---|
| `ergebnisse` | `generation`, `schema_fingerabdruck`, bis **500** Zeilen (je Zeile Quell-ID, Felder, `inhalt_hash`), dazu die vorkommenden Sortierklassen | je Zeile `neu` / `geaendert` / `unveraendert`; erst danach markiert der Connector sie als übertragen |
| `abgleich` | je Sortiertag: Anzahl, Summe `count`, Summe `weight_netto`, kleinste/größte ID (Quelle) | je Tag Spargar-Werte + Liste abweichender Tage; fehlende/zu viele IDs |
| `herzschlag` | Status (Abschnitt 7) | ok |

- **Idempotent:** `upsert` auf (`maschine_id`, `generation`, `quell_id`). Gleicher Hash bedeutet keine Änderung. Bei
  anderem Hash wird überschrieben, `aenderungen + 1`, und der alte Stand kommt als `jsonb` in den Verlauf.
- **Streng validieren:** Typen, Datumsbereich, Größe (max. 1 MB), keine unbekannte Generation, Maschine muss zum
  Connector passen. Ungültige Zeilen werden einzeln abgelehnt und gemeldet, nicht der ganze Stapel.
- Schreiben über eine `security definer`-Funktion in der DB. Die Edge Function nutzt den Service-Key nur serverseitig
  (wie `ernte-ingest`). Der Connector bekommt **nie** einen Supabase-Schlüssel.

---

## 5. Synchronisierungsstrategie (hybrid)

Ausgangslage: Unbekannt ist, ob OptiSort Zeilen beim Stopp anlegt, während des Laufs aktualisiert oder nachträglich
ändert (Bericht Abschnitt 10) [UNGEPRÜFT]. Deshalb verlässt sich die Strategie auf keine dieser Annahmen.

1. **Neue Zeilen nach ID** (alle 30 s): `id > letzte_id`, aufsteigend, `LIMIT 500`. Nutzt den Primärschlüssel.
2. **Überlappendes Zeitfenster** (alle 5 min): alle Zeilen mit `sort_date >= heute − 2`. Nutzt den vorhandenen
   Unique-Index (`sort_date, sort_time, sort_id`), der mit `sort_date` beginnt [GEPRÜFT im Bericht], also keine
   Volltabellen-Abfrage. Der Connector vergleicht den Hash mit dem zuletzt gesendeten und schickt nur Geänderte. So
   werden **Aktualisierungen** und **verspätet sichtbare Zeilen mit kleinerer ID** gefunden.
3. **Tagesabgleich** (nachts, außerhalb der Sortierzeiten): Summen je Tag der letzten 45 Tage gegen Spargar
   (`abgleich`). Weicht ein Tag ab, wird er komplett neu gelesen und gesendet. IDs, die in der Quelle fehlen, werden in
   Spargar als `in_quelle_fehlt` markiert, nie gelöscht.
4. **Vollabgleich** (wöchentlich nachts und nach dem Erstimport): wie 3, aber über alle Tage. Bei ~130.000 Zeilen in
   Millisekunden erledigt, trotzdem nur nachts.
5. **Zurücksetzen der Quell-DB:** Hinweise sind eine größte ID kleiner als der gespeicherte Stand, eine kleinste ID oder
   ein erstes Sortierdatum, das nicht mehr passt, oder ein geänderter `system_identifier` [UNGEPRÜFT, ob lesbar]. Dann
   stoppt der Connector das Senden, meldet den Fehler im Herzschlag und wartet auf eine **bewusste** neue Generation
   (Knopf in Spargar). Nichts wird automatisch überschrieben.
6. **Schemaänderung:** Beim Start und stündlich liest der Connector die Spaltenliste von `t_result`/`t_sortlist`
   (`information_schema`). Fehlt eine benötigte Spalte oder hat sie einen anderen Typ, gilt: stoppen und melden. Neue,
   unbekannte Spalten landen nur in `rohdaten`, mit Hinweis.
7. **Historischer Erstimport:** derselbe Weg wie 1, nur in Paketen von 500 nach ID, außerhalb der Sortierzeiten
   (Dezember bis März passt). Wiederaufnehmbar über den gespeicherten Stand. Zum Schluss Vollabgleich, und die
   Jahressummen müssen der Tabelle in Bericht Abschnitt 9 entsprechen.
8. **Mehrere Maschinen:** Der Schlüssel enthält die Maschine. Je Maschine ein Connector-Eintrag, auch wenn ein Programm
   beide bedient.

---

## 6. Offline-Fähigkeit (Connector)

- **Zweigeteilt** wie beim Waagen- und beim Scan-Agenten: Die *Leseschleife* schreibt neue oder geänderte Zeilen in die
  lokale **Ausgangsablage** (JSON-Zeilen-Dateien je Paket, atomar geschrieben: temporäre Datei, dann umbenennen). Die
  *Sendeschleife* schickt Pakete und löscht sie erst nach der Bestätigung `ok` je Zeile.
- **Merkdatei** (`stand.json`, atomar): letzte ID, Generation, Hash je Quell-ID der letzten 3 Tage (für Schritt 5.2),
  letzter Abgleich.
- Wiederholung mit Backoff: 5 s → 30 s → 2 min → … bis höchstens 15 min, mit Zufallsanteil. Stapelt sich die Ablage
  über Tage, wird nicht neu gelesen, was schon in der Ablage liegt (Hash-Vergleich).
- **Nur eine Instanz:** Sperrdatei mit PID, beim Start prüfen. NSSM startet ohnehin nur einen Dienst.
- Logs: rotierende Dateien (z. B. 10 × 5 MB) im Programmordner, ohne Passwörter.

---

## 7. Sicherheitskonzept

**Quelldatenbank (OptiSort)**
- Eigene Rolle `spargar_leser`: `LOGIN`, `CONNECTION LIMIT 2`, nur `CONNECT` auf `opti_sort`, `USAGE` auf `public`,
  `SELECT` **nur** auf `t_result`, `t_sortlist` (später nach Bedarf weitere). Keine Schreib-, Trigger- oder Indexrechte.
  Voreinstellungen an der Rolle: `default_transaction_read_only = on`, `statement_timeout = 5s`, `lock_timeout = 1s`,
  `idle_in_transaction_session_timeout = 10s`. Der Connector setzt zusätzlich `application_name = 'spargar-connector'`.
- Wer legt die Rolle an? `optisort` ist kein Superuser [GEPRÜFT im Bericht]. Ob er `CREATEROLE` hat, ist [FEHLT].
  Sonst braucht es das Postgres-Superuser-Konto der Installation, dann **mit Strauss abstimmen** (Gewährleistung).
- Lesende Abfragen nehmen nur `AccessShareLock` und blockieren OptiSorts Einfügen und Aktualisieren nicht. Sie könnten
  höchstens eine Strukturänderung (z. B. bei einem OptiSort-Update) kurz warten lassen, darum kurze Abfragen und
  Timeouts [ANNAHME: Standardverhalten von Postgres, für OptiSort nicht getestet].
- `pg_hba.conf`: nur `host opti_sort spargar_leser <IP Connector-PC>/32 scram-sha-256` (bzw. `md5`, je nach Version)
  [UNGEPRÜFT: vorhandene Einträge]. Windows-Firewall: Port 5432 eingehend **nur** von dieser IP. EtherCAT-Adapter
  unverändert lassen.
- Verschlüsselung im Hofnetz: Postgres-SSL ist vermutlich nicht eingerichtet [ANNAHME]. Für ein reines Lese-Konto im
  internen Netz vertretbar, wenn Port und IP eng begrenzt sind. Abwägen, wenn das WLAN-Netz Gäste/Fremdgeräte hat.
- **Netz:** WLAN mit APIPA-Adresse (169.254.x.x) heißt aktuell keine Verbindung [GEPRÜFT im Bericht]. Empfehlung: **Kabel
  statt WLAN** für den OptiSort-PC (falls ein zweiter Netzwerkanschluss frei ist und es nicht der EtherCAT-Port ist) und
  feste IP bzw. DHCP-Reservierung.

**Spargar-Seite**
- Token je Connector, nur als Hash gespeichert. Der Nutzer erzeugt und hinterlegt ihn selbst
  (`C:\ProgramData\spargar-connector\.env`, Rechte nur für das Dienstkonto). **Nicht im Repo, nicht im Chat.**
- Das Passwort von `spargar_leser` liegt ebenfalls nur in dieser `.env`. `optisort` wird für den Connector **nicht**
  verwendet.
- Edge Function: nur `POST`, Größenlimit, Zeilenlimit.

**Überwachung**
- Herzschlag alle 60 s in `sortier_connector`. Statusseite **Erntewirtschaft → Sortierung → Status**.
- Alarm: kleiner Wächter als Hetzner-Timer (Muster `fahrzeug-poller`) oder als Schritt im `ernte-poller`. Er schlägt an,
  wenn **in der Saison** (Fenster je Maschine) der Herzschlag älter als 15 min ist, die DB seit 30 min nicht erreichbar
  ist, die Ablage seit 1 h wächst, der Abgleich abweicht oder eine Schemaänderung bzw. ein Zurücksetzen erkannt wurde.
  Er schickt Telegram, höchstens einmal je Stunde und Fehler. Außerhalb der Saison erscheint nur ein Hinweis auf der
  Statusseite.

---

## 8. Noch benötigte Informationen

1. PostgreSQL-**Server**version (Bericht kennt nur Client 13.1). [FEHLT]
2. Hat `optisort` `CREATEROLE`? Gibt es ein Superuser-Konto und wer hat es (Strauss)? [FEHLT]
3. Inhalt von `pg_hba.conf` und Windows-Firewall-Regeln für 5432. [UNGEPRÜFT]
4. Schreibverhalten von OptiSort im Sortierbetrieb (Abschnitt 9, Abfragen 9 bis 11). [FEHLT]
5. Bedeutung und Einheiten von `count`, `weight_netto`, `weight_brutto`, `*_in_box`, `box_number`, `sort_file`;
   Abgleich mit einem bekannten Tag (z. B. Lieferschein- oder Waagenmengen). [FEHLT]
6. Was steht in `t_last_read`, `t_usage`, `t_start_stop_*`, `t_version`? [FEHLT]
7. Netz: Wo steht der Connector-PC, erreicht er den OptiSort-PC? Freier Kabelanschluss? [FEHLT]
8. Haltung von **Strauss** zu einem Lese-Konto und Gewährleistung; ob `t_measuredata` per Einstellung oder Lizenz
   befüllbar ist. [FEHLT]
9. Gibt es eine zweite Sortiermaschine oder ist eine geplant? [FEHLT]
10. Wer soll die Auswertungen sehen (Rollen)? [FEHLT]

---

## 9. Rein lesende Abfragen für die nächste Untersuchung

Alle Abfragen lesen nur. Am besten außerhalb des Sortierbetriebs ausführen (außer 9 bis 11), in `psql` vorher
`SET default_transaction_read_only = on; SET statement_timeout = '10s';`.

```sql
-- 1. Server, Laufzeit, Kennung der Installation
SELECT version(), current_setting('server_version_num'), pg_postmaster_start_time();
SELECT system_identifier FROM pg_control_system();          -- evtl. nur für Superuser

-- 2. Rechte des vorhandenen Kontos, vorhandene Rollen
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolconnlimit FROM pg_roles ORDER BY 1;

-- 3. Verbindungs-/Zugriffsregeln (pg_hba_file_rules: meist nur Superuser) und SSL
SELECT * FROM pg_hba_file_rules;
SHOW ssl; SHOW listen_addresses; SHOW max_connections; SHOW password_encryption;

-- 4. Spalten aller Tabellen (für den Schema-Fingerabdruck)
SELECT table_name, ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position;

-- 5. Indizes, Constraints, Trigger
SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2;
SELECT event_object_table, trigger_name, action_timing, event_manipulation
FROM information_schema.triggers WHERE trigger_schema = 'public';

-- 6. Echte Zeilenzahlen (n_live_tup ist unzuverlässig)
SELECT 't_result', count(*) FROM t_result UNION ALL SELECT 't_sortlist', count(*) FROM t_sortlist
UNION ALL SELECT 't_last_read', count(*) FROM t_last_read UNION ALL SELECT 't_usage', count(*) FROM t_usage
UNION ALL SELECT 't_start_stop_list', count(*) FROM t_start_stop_list UNION ALL SELECT 't_version', count(*) FROM t_version;

-- 7. Kleine Tabellen ansehen
SELECT * FROM t_version;  SELECT * FROM t_last_read;  SELECT * FROM t_sortlist ORDER BY sort_id;
SELECT * FROM t_usage ORDER BY 1 DESC LIMIT 20;  SELECT * FROM t_start_stop_list ORDER BY 1 DESC LIMIT 20;

-- 8. ID-Folge und Lücken
SELECT last_value, is_called FROM t_result_id_seq;
SELECT min(id), max(id), count(*), max(id) - min(id) + 1 - count(*) AS luecken FROM t_result;

-- 9. Werden Zeilen nachträglich geändert? xmin ändert sich bei jedem UPDATE
--    (vor und nach einem Sortierlauf vergleichen; im Lauf mit \watch 5)
SELECT id, xmin::text AS xmin, sort_date, sort_time, sort_id, count, weight_netto, stop_time
FROM t_result ORDER BY id DESC LIMIT 30;

-- 10. Einfüge-/Änderungszähler (vorher/nachher ablesen; Statistik kann unzuverlässig sein)
SELECT relname, n_tup_ins, n_tup_upd, n_tup_del, n_tup_hot_upd FROM pg_stat_user_tables ORDER BY 1;

-- 11. Laufende Transaktionen von OptiSort während des Sortierens (lange offene Transaktion = Zeilen erst später sichtbar)
SELECT pid, usename, application_name, client_addr, state, xact_start, now() - xact_start AS dauer, left(query, 80)
FROM pg_stat_activity WHERE datname = 'opti_sort';

-- 12. Kumulierte Felder: wachsen *_in_box innerhalb eines Tages oder je Kiste?
SELECT sort_date, sort_time, sort_id, box_number, count, weight_netto, spears_in_box, weight_in_box
FROM t_result WHERE sort_date = '2026-06-21' ORDER BY sort_time, sort_id LIMIT 60;

-- 13. Datenqualität
SELECT count(*) FILTER (WHERE sort_date IS NULL) AS ohne_datum,
       count(*) FILTER (WHERE stop_time IS NULL) AS ohne_stop,
       count(*) FILTER (WHERE grow_date = '2000-01-01') AS grow_standard,
       count(*) FILTER (WHERE harvester_id <> 0 OR field_id <> 0 OR harvester_group_id <> 0) AS mit_zuordnung,
       count(*) FILTER (WHERE coalesce(harvester_charge, '') <> '') AS mit_charge,
       count(DISTINCT machine) AS maschinen
FROM t_result;
SELECT r.sort_id, count(*) FROM t_result r LEFT JOIN t_sortlist s USING (sort_id)
WHERE s.sort_id IS NULL GROUP BY 1;                          -- Klassen ohne Bezeichnung

-- 14. Tagessummen (Grundlage für den Abgleich; mit einem bekannten Tag aus Waage/Lieferscheinen vergleichen)
SELECT sort_date, count(*), sum(count) AS stangen, round(sum(weight_netto), 1) AS kg, min(id), max(id)
FROM t_result WHERE sort_date BETWEEN '2026-06-15' AND '2026-06-21' GROUP BY 1 ORDER BY 1;
```

**Beobachtung während eines Sortierlaufs** (Bericht Abschnitt 10): Abfragen 9 und 11 mit `\watch 5`, dazu ein
kurzer Stopp, ein Chargenwechsel und ein Neustart von OptiSort, jeweils mit Uhrzeit notieren.

---

## 10. Umsetzungsschritte (einzeln testbar)

| # | Schritt | Test / Nachweis | Wer |
|---|---|---|---|
| 0 | Vor Ort: Abfragen aus Abschnitt 9, Netzfrage klären, Strauss anfragen | ausgefüllte Liste Abschnitt 8 | Nutzer |
| 1 | Migration `sortier_*` + RLS + Schreibfunktion | lokaler Postgres mit Rechte-Matrix (anon, ohne Profil, inaktiv, jede Rolle), Idempotenz, Verlauf | Claude |
| 2 | Edge Function `sortier-ingest` | Deno-Tests: Token falsch, kaputtes Paket, 500+ Zeilen, gleiche Daten zweimal, geänderter Hash, fremde Maschine | Claude; Deploy + Secret: Nutzer |
| 3 | Connector-Kern: Lesen, Mappen, Hash, Ablage, Senden mit Backoff, Sperrdatei | Node-Tests gegen **synthetische** Testdatenbank mit nachgebautem `t_result`/`t_sortlist`, Fake-API | Claude |
| 4 | Erstimport-Modus + Vollabgleich | Testdaten 130.000 Zeilen; Abbruch mittendrin, Fortsetzen; Summen stimmen | Claude |
| 5 | Laufender Abgleich: ID, Zeitfenster, Tagesabgleich, Schema- und Reset-Erkennung | Tests 3–5, 11–14 aus Abschnitt 12 | Claude |
| 6 | Herzschlag, Statusseite, Telegram-Wächter | Connector aus → Alarm nur im Saisonfenster | Claude |
| 7 | Leserolle + `pg_hba` + Firewall auf dem OptiSort-PC | Schreibversuch mit `spargar_leser` schlägt fehl (Test 15) | Nutzer (mit Strauss) |
| 8 | Installation auf Connector-PC (NSSM), Erstimport nachts | Jahressummen = Bericht Abschnitt 9 | Nutzer, Claude begleitet |
| 9 | Betriebshandbuch-Eintrag (Komponente, Secrets-Inventar, Notfall) | | Claude |
| 10 | Phase 2: Sortier-Dashboard | | später |

Live-Verhalten (Abschnitt 5, Punkte 1–2) lässt sich erst bei laufender Maschine endgültig prüfen. Der Erstimport kann
im Winter laufen, ein Probelauf möglichst vor Saisonbeginn.

---

## 11. Aufwandsschätzung (Phase 1)

| Teil | Entwicklungstage |
|---|---|
| Migration + Rechte + Tests | 1 |
| Edge Function + Tests | 1 |
| Connector (Kern, Ablage, Senden, Sperre) | 2–3 |
| Erstimport, Abgleich, Schema/Reset | 1,5–2 |
| Herzschlag, Statusseite, Wächter | 1 |
| Inbetriebnahme, Handbuch, Nacharbeit nach Probelauf | 1–2 |
| **Summe** | **ca. 8–10** |

Dazu kommen beim Nutzer etwa ½–1 Tag vor Ort (Abfragen, Netz, Rolle, Installation) und die Abstimmung mit Strauss.
Phase 2 (Dashboard) schätze ich auf 3–5 Tage.

---

## 12. Testfälle → Abdeckung

| Bericht-Test | Wo |
|---|---|
| 1 Erstimport, 16 Summen | Schritt 4 |
| 2 doppelt ohne Duplikate, 17 kaputte Pakete | Schritte 1–2 |
| 3 neue, 4 geänderte, 5 verspätete Zeilen mit kleinerer ID | Schritt 5 (Zeitfenster + Hash) |
| 6 Internet weg, 8 Neustart mit Ablage, 9 Serverfehler | Schritt 3 |
| 7 Maschine nicht erreichbar | Schritte 3 + 6 |
| 10 mehrere Maschinen gleiche IDs | Schritt 1 (Schlüssel) |
| 11 unbekannte Klasse, 12 fehlendes Datum | Schritte 1–2 (Klasse als „unbekannt“ anlegen, Zeile ohne Datum annehmen und markieren) |
| 13 Schemaänderung, 14 Zurücksetzen | Schritt 5 |
| 15 Schreibversuch scheitert | Schritt 7 (echte Rolle), Test-DB mit gleicher Rolle in Schritt 3 |
| 18 zweite Instanz | Schritt 3 (Sperrdatei) |

---

## 13. Abnahme der ersten Version

1. Der Connector liest **nur** mit `spargar_leser`. Ein Schreibversuch mit diesem Konto schlägt fehl.
2. Der Altbestand ist vollständig in Spargar: Anzahl und Jahressummen (Stangen, kg) stimmen mit der Quelle überein.
3. Neue Sortierergebnisse sind spätestens **2 Minuten** nach dem Schreiben in OptiSort in Spargar sichtbar,
   nachträgliche Änderungen spätestens nach **10 Minuten**.
4. Ein Internetausfall von 24 h verliert nichts und erzeugt nach der Rückkehr keine Duplikate.
5. Ein Neustart des Connector-PCs mitten im Senden verliert nichts.
6. Ein gezielt erzeugter Unterschied (Testdaten) wird vom Tagesabgleich gefunden und behoben.
7. Statusseite zeigt Herzschlag, letzte Übertragung und Ablage. In der Saison kommt bei 15 min ohne Herzschlag ein
   Telegram.
8. Kein Passwort und kein Token im Repo. Betriebshandbuch ist ergänzt.
9. OptiSort läuft während eines kontrollierten Sortierlaufs mit aktivem Connector ohne Auffälligkeit (Bedienung,
   Geschwindigkeit, Meldungen).
