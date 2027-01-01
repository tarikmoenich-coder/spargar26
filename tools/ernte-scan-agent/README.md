# Ernte-Scan-Agent (läuft AUF dem TRB246)

Liest QR-Codes (Mitarbeiter-Badges `P-…`, Kisten `K-…`) vom seriellen
2D-Scan-Modul und schickt sie an die Ingest-Edge-Function — siehe
`docs/erntewirtschaft-plan.md`, Teil B/C.

**Anders als `tools/ernte-waage-agent/`:** Dieser Agent läuft nicht auf einem
separaten PC/Pi, sondern direkt auf dem TRB246 selbst (RutOS, BusyBox-Shell —
kein Node/Python verfügbar), deshalb reines POSIX-`sh` statt Node.js.

## Warum kein Node, warum kein fertiges TRB246-Feature

Die eingebaute "Data to Server"-Funktion des TRB246 ist für strukturierte
Sensor-/GPS-Daten gebaut (siehe `Services → GPS → AVL`, das für die
Positions-Übertragung an Traccar genutzt wird) — sie unterstützt laut
Teltonika-Forum **kein** "lies rohe Zeilen von einem seriellen Gerät und
schick sie per HTTP POST". Dafür braucht es ein eigenes Skript, siehe
[Teltonika-Community-Thread](https://community.teltonika.lt/t/lua-script-to-receive-mqtt-or-http-payloads-and-send-it-to-serial-port-rs232-not-modbus/14525).

## Architektur (zweigeteilt, wie `queue.mjs` beim Waagen-Agenten)

- **Leseschleife**: öffnet die serielle Schnittstelle, hängt jeden gescannten
  Code **sofort** als JSON-Zeile an `QUEUE_DATEI` an. Wartet nie auf das Netz.
- **Sendeschleife** (eigener Hintergrundprozess): holt sich alle `RETRY_INTERVALL_S`
  Sekunden den aktuellen Inhalt der Warteschlange, versucht jede Zeile per
  `curl` zu verschicken — Erfolg: verworfen, Fehlschlag: wandert zurück in
  die (inzwischen weitergewachsene) Warteschlange.

Lokal getestet (PTY-Paar via `socat` als Fake-Seriell-Gerät + kleiner
Python-HTTP-Server als Fake-Ingest): Normalfall, Server-Ausfall (Scan bleibt
in der Warteschlange, kein Verlust), Erholung nach Neustart des Servers, und
mehrere schnelle Scans hintereinander — alle vier Fälle funktionieren wie
erwartet.

## Serielle Schnittstelle: cs8/-parenb/-cstopb + icrnl (Praxistest 2026-10-20)

Erster echter Scanner (Datalogic) angeschlossen, zwei reale Probleme gefunden
und behoben:

1. **Zeichen kamen verstümmelt an** (z. B. Umlaute als Ersatzzeichen,
   einzelne falsche Buchstaben). Ursache: `stty ... raw` allein garantiert
   **nicht** 8 Datenbits/keine Parität/1 Stopbit — das hängt vom vorherigen
   Zustand der Schnittstelle ab. Fix: `cs8 -parenb -cstopb` explizit dazu.
2. **Kein einziger Scan wurde erfasst**, obwohl Daten ankamen. Ursache: Per
   Hex-Dump (`Format-Hex` in PowerShell, nachdem `od`/`base64`/`sed -n l` auf
   diesem BusyBox alle fehlten) bestätigt: Der Scanner schließt jeden Code
   nur mit **CR** (`\r`, 0x0D) ab, **kein LF**. `read` in der Shell erkennt
   aber ausschließlich `\n` als Zeilenende - das Skript wartete ewig.
   **Erster Versuch, verworfen:** eine `tr '\r' '\n'`-Pipe vor `read` -
   gepuffert, wenn `tr` in eine Pipe statt ein Terminal schreibt, kurze
   einzelne Scans kamen nie zeitnah durch (lokal nachgestellt und bestätigt).
   **Fix stattdessen:** `icrnl` als stty-Flag - lässt den **Kernel**
   synchron jedes eingehende CR in LF wandeln, kein Pufferungsrisiko.

Ein scheinbar drittes Problem (Zeichen fielen bei Mehrfach-Scans mitten im
Code weg) stellte sich bei genauerem Hinsehen als **Test-Artefakt** heraus,
nicht als echter Fehler: mehrere alte, nicht sauber beendete
`agent.sh`-Testinstanzen liefen gleichzeitig und haben sich beim Lesen
gegenseitig Bytes weggeschnappt. Mit garantiert nur einer laufenden Instanz
kamen mehrere Scans hintereinander (auch mit realistischen Pausen
dazwischen) jedes Mal exakt korrekt an.

## Dauerhaft ungültige Codes werden verworfen, nicht endlos wiederholt (2026-10-21)

Praxisfund: Eine versehentlich gescannte Visitenkarte (kein `P-`/`K-`-Präfix)
blieb vorher **für immer** in der Warteschlange hängen — `ernte-ingest`
antwortet darauf mit `400`, und ein `400` wird sich durch Wiederholen nie in
Erfolg verwandeln, anders als ein Netzwerkausfall oder ein Server-Fehler.

Die Sendeschleife prüft jetzt den tatsächlichen HTTP-Status (`-w
'%{http_code}'` statt `curl -f`):
- **2xx** → erfolgreich versendet, verworfen (wie bisher).
- **400** → dauerhaft ungültiger Inhalt, wird geloggt und **verworfen**, kein
  erneuter Versuch.
- **alles andere** (Netzwerkausfall, 401 falscher Token, 5xx) → bleibt wie
  bisher in der Warteschlange, da sich die Ursache ändern kann (Token
  korrigieren, Server kommt wieder).

Mit einem Fake-Server, der je nach Code-Präfix `200` oder `400` zurückgibt,
lokal bestätigt: gültiger Code → versendet und aus der Warteschlange
entfernt; ungültiger Code → verworfen und ebenfalls aus der Warteschlange
entfernt (statt wie vorher dauerhaft hängen zu bleiben).

## LED-Statusanzeige und Piepser (Stand 2026-12-07)

Seit 2026-12-07 hängt am **blauen Kanal (`dio2`) der Piepser** (Leiterplatte).
Blau wird nicht mehr als Licht benutzt. Die Leiterplatte **invertiert Grün und
Blau/Piepser** per Transistor, Rot nicht (sonst leuchteten beim Booten alle
LEDs, und der Piepser hätte bis zum Skriptstart dauergepiept). Deshalb
`LED_AN_ROT=1`, `LED_AN_GRUEN=0`, `LED_AN_BLAU=0` = Pin-Wert für „an“.

| Zustand / Ereignis | Anzeige |
|---|---|
| Start, noch keine Serververbindung | **Rot** |
| Server erreichbar, niemand angemeldet | **Gelb** |
| War verbunden, jetzt kein Netz | **Gelb blinkend** (Scans werden lokal gesammelt) |
| Angemeldet | **Grün** |
| Anmeldung bestätigt | Grün + **langer Piep** |
| Kiste bestätigt | Grün blinkt **2× kurz**, dabei **langer Piep** |
| Fehler (Karte unbekannt/gesperrt, Code unlesbar, Kiste noch offen, nicht angemeldet, Maschine unbekannt/inaktiv, falscher Token) | **schnelles rotes Blinken + kurze schnelle Pieptöne** |
| Kein Netz beim Scan (Scan gespeichert, wird nachgereicht) | ruhig: **kurzer Tick + 2× langsam gelb** |

- Die Rückmeldung kommt **nach der Serverantwort**. Seit 2026-12-07
  verarbeitet `ernte-ingest` den Scan sofort (statt bis zu einer Minute
  später per pg_cron) und antwortet mit `"ergebnis":"ok"|"fehler"` und `"grund"`.
- Die Sendeschleife schickt neue Scans **sofort** (prüft alle 0,2 s), nur nach
  einem Fehlschlag wartet sie `RETRY_INTERVALL_S`.
- Signal nur für **frische** Scans (`FRISCH_S`, 60 s): Nach einer Offline-Phase
  nachgereichte Scans piepen nicht noch einmal.
- Bei ungültiger Karte oder „nicht angemeldet“ geht die Box auf Gelb zurück.
- `led_schleife` ist weiterhin der **einzige** GPIO-Schreiber. Lese- und
  Sendeschleife schreiben nur den Dauerzustand (`LED_ZUSTAND_DATEI`) bzw.
  einmalige Ereignisse (`LED_EREIGNIS_DATEI`).
- Beim Beenden des Agenten wird der Piepser sicher abgeschaltet, Rot an.
- Warteschlangen-Zeilen haben seit 2026-12-07 das Format `<epoch> <json>`.
  Alte Zeilen (`{...}`) werden still weiterverschickt.

Lokal mit BusyBox-ash, PTY-Paar (socat) und Fake-Server durchgetestet:
Anmeldung, Kiste, Kiste noch offen, Visitenkarte, ungültige Karte, Server weg
und wieder da.

**Vor `LED_MODUS=echt`** auf der neuen Leiterplatte einmal von Hand prüfen
(Piepser sollte bei `value 0` piepen, bei `1` still sein):
```
ubus call ioman.gpio.dio2 update '{"direction":"out","value":"0"}'   # Piep an
ubus call ioman.gpio.dio2 update '{"direction":"out","value":"1"}'   # Piep aus
```

### Ältere Fassung (2026-10-20) - Hintergrund


RGB-Status-LED (Signal-Construct SWBM08952L020, Common-Anode, 12 V) an den
drei konfigurierbaren I/O-Pins des TRB246. Diese sind laut Teltonika-Doku
**nicht** `D1`/`D2`/`D3` (wie ein erster Entwurf annahm), sondern heißen
`dio0`/`dio1`/`dio2` und sind als Ausgang **Open-Collector, bis 30 V/300 mA**
— passt elektrisch zu einer Common-Anode-LED (jeder Farbkanal wird einzeln
gegen Masse geschaltet), sofern die LED tatsächlich eine integrierte
Strombegrenzung hat (laut Datenblatt der Fall) — **vor dem ersten Anschluss
trotzdem elektrisch gegenprüfen**, bevor `LED_MODUS=echt` gesetzt wird.

**Dritter Hintergrundprozess (`led_schleife`)**, nicht in die bestehende
Sendeschleife gequetscht: ein durchgehend **blinkendes** Gelb braucht einen
eigenen, kurzen Tick (0,3–0,5 s), unabhängig vom viel längeren
`RETRY_INTERVALL_S`. `led_schleife` ist die **einzige** Stelle im ganzen
Skript, die `ubus` aufruft — Lese- und Sendeschleife schreiben nur noch in
zwei kleine Dateien (`LED_ZUSTAND_DATEI` = gewünschter Dauerzustand,
`LED_BLINK_ZAEHLER_DATEI` = Zähler, der bei jedem erfolgreich zugestellten
Scan hochgezählt wird). Das erfüllt "GPIO-Zugriffe zentral kapseln" und
vermeidet, dass zwei Prozesse unabhängig an denselben Pins schalten.

| Zustand | Bedeutung |
|---|---|
| **Rot** | Seit dem letzten Neustart noch nie erfolgreich mit `ernte-ingest` verbunden gewesen |
| **Gelb (durchgehend)** | Online, aber (lokal gesehen) noch niemand angemeldet |
| **Gelb (blinkend)** | War schon mal verbunden, aktuell nicht erreichbar — Scans werden trotzdem lokal gesammelt (Nutzer-Idee 2026-10-19, verhindert das Missverständnis "Rot = ich darf nicht mehr scannen"). Rein verbindungsbasiert, unabhängig vom Anmeldestatus. |
| **Grün (durchgehend)** | Seit dem letzten erfolgreich zugestellten `P-...`-Login-Scan lokal als "angemeldet" gemerkt |
| **Grün (2× kurz blinken)** | Server hat einen Scan (Login oder Kiste) soeben bestätigt, danach zurück zum aktuellen Dauerzustand (Gelb oder Grün) |

**Nachgezogen 2026-10-21** (ursprünglich zurückgestellt, siehe Kurswechsel
unten): Gelb=nicht angemeldet / Grün=angemeldet jetzt doch gebaut, weil
`ernte_schicht` (Anmelde-Session-Tabelle) seit dem Kisten-Zyklus-Processor
existiert. Der Agent fragt den Anmeldestatus aber **nicht vom Server ab**
(dafür gibt's noch keinen Endpunkt) - er merkt sich nur lokal "angemeldet",
sobald ein `P-...`-Scan erfolgreich durchgeht, bis zum nächsten Neustart.
**Bewusste Lücke:** Erkennt nicht, wenn sich dieselbe Person an einer
ANDEREN Maschine anmeldet (die serverseitige Ein-Maschine-Regel würde die
hiesige Schicht dann automatisch schließen) - die LED würde in dem Fall
fälschlich weiter Grün zeigen. Für eine korrekte Erkennung bräuchte es eine
echte Status-Abfrage vom Server, aufwändiger als für v1 gerechtfertigt.

Erwogen und bewusst verworfen: "Gelb blinkend" zusätzlich als
Pro-Kiste-Warte-Anzeige ("Server hat diese eine Kiste noch nicht bestätigt")
zu verwenden - das wäre nicht von einem echten Verbindungsverlust zu
unterscheiden gewesen. Bleibt bei der reinen Verbindungsbedeutung, Kisten-
Bestätigung bleibt beim kurzen Grün-Blinken.

**`LED_MODUS=simuliert`** (Standard) schreibt nur `LED-SIM: dioN=wert`-Zeilen
ins Log statt echte `ubus`-Aufrufe zu machen — so lange die LED nicht
verkabelt ist. Alle vier Zustände wurden in diesem Modus durchgetestet
(Start, Verbindung, Bestätigungs-Blinken, Verbindungsverlust, Erholung).
Sobald die LED angeschlossen und elektrisch verifiziert ist: `LED_MODUS=echt`
in `agent.conf` setzen, Dienst neu starten.

**Praxisfund 2026-10-21, direkt beim ersten echten Anschluss:** Alle drei
Farbkanäle + die Gelb-Mischung elektrisch per Hand bestätigt (`ubus call
ioman.gpio.dioN update`), aber `led_schleife` startete trotzdem nicht -
`logread` zeigte `sleep: invalid number '0.3'`. Dieses BusyBox unterstützt
**keine Nachkommastellen** bei `sleep` (anders als GNU-`sleep`, mit dem lokal
getestet wurde) - betraf sowohl die festen `sleep 0.3`/`0.5`-Ticks als auch
die konfigurierbaren Blink-Zeiten. Fix: komplett auf `usleep`
(Mikrosekunden, ganzzahlig) umgestellt, `LED_BLINK_AN_S`/`LED_BLINK_AUS_S`
(Sekunden-Dezimalzahl) dafür umbenannt in `LED_BLINK_AN_MS`/`LED_BLINK_AUS_MS`
(Millisekunden, ganzzahlig) - `usleep` ist auf diesem Gerät bestätigt
vorhanden. Lokal mit einem kleinen `usleep`-Shim (ruft intern das
fraktionsfähige GNU-`sleep` auf) nachgetestet, alle vier Zustände weiterhin
korrekt.

## Noch NICHT Teil von v1 (bewusste Vereinfachung)

- **Kein GPS/Koordinaten im Scan-Event**, obwohl der Plan das im Payload
  vorsieht. Position wird bereits parallel und unabhängig über
  `Services → GPS → AVL` an Traccar mit 1s-Auflösung übertragen — der
  Processor (Teil E) kann `ernte_scan` später per Zeitstempel gegen
  `ernte_position` matchen. Koordinaten zusätzlich im Scan-Event zu versenden
  bräuchte einen `ubus`-Aufruf auf dem Gerät, dessen genaue Syntax für dieses
  Modell nicht verifiziert ist — lieber später sauber nachrüsten als jetzt
  raten.
- ~~Kein Erfolgston~~ - seit 2026-12-07 gebaut (Piepser am blauen Kanal).
- **`ernte-ingest` ist jetzt gebaut und deployt** (`supabase/functions/ernte-ingest/`,
  2026-10-17), End-to-End per `curl` vom TRB246 selbst verifiziert.
- **Kein eigener manueller LED-Testmodus** (z.B. "Rot einschalten" als
  CLI-Befehl, unabhängig vom Scan-Betrieb) — `LED_MODUS=simuliert` deckt das
  Testen der Logik bereits ab. Für die elektrische Erstverifikation, sobald
  die LED verkabelt ist, reicht ein einzeiliger manueller `ubus call
  ioman.gpio.dio0 update '{"direction":"out","value":"1"}'`-Aufruf auf dem
  Gerät - kein eigenes Testskript nötig.

## RS232-Geräte-Pfad (geklärt 2026-10-17)

**Immer `/dev/rs232`** — kein Raten nötig. Auf dem TRB246 (Hardware-Rev.
0004) legt Teltonikas eigenes Boot-Skript (`01-serial-symlink.sh`) einen
festen Symlink an: die externe RS232-Buchse hängt intern an einem
USB-Seriell-Chip (`ttyUSB0`, PL2303), der auf `/dev/rs232` verlinkt wird
(`dmesg | grep tty` zeigt `Creating /dev/ttyUSB0 -> /dev/rs232 symlink`).
`ttyS0` ist die System-Konsole (nicht anfassen), `ttyS1` ist `/dev/rs485`,
`ttyS2` vermutlich intern fürs GPS-Modul. Die `ttyUSB1`–`ttyUSB4` gehören
zum internen LTE-Modem (AT/Diagnose/PPP), nicht zur externen Buchse. Bei
anderer Hardware-Revision sicherheitshalber mit `ls -la /dev/rs232`
gegenprüfen.

## Einrichtung auf dem TRB246

1. **Services → Serial Utilities**: RS232-Instanz NICHT auf "Console" oder
   "Over IP" stellen (sonst belegt RutOS den Port selbst) — Baudrate/Parität
   passend zum Scan-Modul-Datenblatt einstellen.
2. `SERIAL_DEV=/dev/rs232` in `agent.conf` eintragen (siehe oben) —
   zur Sicherheit auf dem Gerät mit `ls -la /dev/rs232` bestätigen.
3. Dateien vom Windows-Laptop aufs Gerät kopieren (PowerShell, Laptop per
   Kabel direkt am Router; `-O` ist für neuere Windows-scp nötig, die
   `-o`-Angaben verhindern die „HOST IDENTIFICATION HAS CHANGED“-Meldung,
   weil alle Router ab Werk 192.168.1.1 haben):
   ```
   ssh -o UserKnownHostsFile=NUL -o StrictHostKeyChecking=no root@192.168.1.1 "mkdir -p /etc/ernte-scan-agent"
   scp -O -o UserKnownHostsFile=NUL -o StrictHostKeyChecking=no agent.sh root@192.168.1.1:/etc/ernte-scan-agent/agent.sh
   scp -O -o UserKnownHostsFile=NUL -o StrictHostKeyChecking=no agent.conf root@192.168.1.1:/etc/ernte-scan-agent/agent.conf
   scp -O -o UserKnownHostsFile=NUL -o StrictHostKeyChecking=no ernte-scan-agent.init root@192.168.1.1:/etc/init.d/ernte-scan-agent
   ```
   `agent.conf` = einmal vorbereitete Kopie von `agent.conf.example` MIT
   eingetragenem `INGEST_TOKEN` - liegt nur lokal auf dem Laptop, nie im
   Repo (öffentlich!). `BOX_ID` bleibt leer (IMEI wird automatisch gelesen),
   `LED_MODUS=echt` ist Standard. LED-Polarität: Standard = Serien-
   Leiterplatte (Rot 0, Grün 1, Piepser 1 = an). Nur die Pilotbox mit der
   Prototyp-Leiterplatte braucht `LED_AN_ROT=1`, `LED_AN_GRUEN=0`,
   `LED_AN_BLAU=0`. Vorher **APN** (ggf. mit Benutzer/Passwort) unter
   Network → Mobile einrichten.
4. Auf dem Gerät:
   ```
   chmod +x /etc/ernte-scan-agent/agent.sh /etc/init.d/ernte-scan-agent
   /etc/init.d/ernte-scan-agent enable
   /etc/init.d/ernte-scan-agent start
   logread -e ernte | tail -20   # "BOX_ID automatisch aus IMEI: ..."
   ```
5. Testen: Karte → langer Piep + grün; Kiste → 2× grün + Piep; im Log
   `Scan: …` und `Versendet: …`. Die Maschine muss in spargar26 unter
   Erntewirtschaft → Stammdaten mit dieser IMEI angelegt sein.
6. **Uhrzeit:** Der eigenen Uhr der Box wird nicht vertraut - der TRB246
   startet ohne Netz mit einem alten, plausibel aussehenden Datum (Praxis
   2027-01-01: Box meinte 09.04.2026). Jeder Scan merkt sich die Laufzeit
   seit dem Start; die echte Zeit kommt aus dem `Date`-Kopf der
   Server-Antworten (Bezug je Start in `zeitbezug`). Nur wenn die Box
   zwischendurch neu startet, ohne in jenem Start je Netz gehabt zu haben,
   wird die Geräte-Uhr genommen und der Scan mit `"zeit_unsicher":true`
   markiert (steht in `ernte_scan.roh`).

## Alternative ohne SSH

Teltonika bietet in der Weboberfläche unter **System → Custom Scripts** eine
Stelle für Shell-Befehle, die am Ende des Boot-Vorgangs laufen — als
einfachere, aber weniger robuste Alternative zum procd-Dienst (kein
automatischer Neustart bei Absturz) könnte dort z.B.
`/bin/sh /etc/ernte-scan-agent/agent.sh &` eingetragen werden. Für den
Dauerbetrieb ist der procd-Dienst (siehe oben) die bessere Wahl.

## Offene Punkte

- Stromausfall-Verhalten (siehe Plan, "Offene Frage Stromausfall"): ob die
  Warteschlangen-Datei einen abrupten Stromverlust (nicht nur Neustart)
  unbeschadet übersteht, hängt vom Flash-Dateisystem von RutOS ab — vor dem
  Pilottest gezielt prüfen (Gerät mit wartenden Zeilen in der Warteschlange
  stromlos machen, wieder einschalten, Datei prüfen).
- Sobald `ernte-ingest` deployt ist (siehe `supabase/functions/ernte-ingest/README.md`):
  `INGEST_URL` ist schon in `agent.conf.example` korrekt vorausgefüllt, nur
  `INGEST_TOKEN` (= der per `supabase secrets set` gesetzte Wert) eintragen,
  Dienst neu starten — kein Code-Änderung nötig.
