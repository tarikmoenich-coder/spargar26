# Wetter-Poller

Holt die **DWD-MOSMIX_L-Vorhersage** (stündlich, 10 Tage, 4× täglich neu) für
die nächstgelegenen Vorhersagepunkte aller aktiven Felder mit Geometrie und
schreibt sie mit dem **Supabase-Service-Key** nach `wetter_station`,
`wetter_stunde` und `wetter_feld`. Konzept: `docs/wetter-konzept.md`.
Quelle: Deutscher Wetterdienst (Open Data) – die App nennt die Quelle.

Seit 2026-12-04 auch für jeden **aktiven Verkaufsstand mit Koordinaten**
(Tabelle `wetter_stand`, Migration `2026-12-04d`, Anzeige unter Wetter →
Stände). Fehlt die Migration, läuft der Poller trotzdem weiter und meldet das
nur.

Seit 2027-01-02 **archiviert** er außerdem jede DWD-Ausgabe der
Stand-Vorhersagepunkte (`wetter_prognose_archiv`), aber nur die Ausgaben von 03, 09 und 15 UTC und davon nur die Stunden 05–21 Uhr Ortszeit der ersten 48 h. So sind es rund 200 MB im Jahr statt rund 450 MB. Dazu
kommt je Tag die Zuordnung Stand → Punkt (`wetter_prognose_stand`), Migration
`2027-01-02`. Das Archiv wird nie gelöscht. Es ist die Grundlage für die
Verkaufssteuerung (`docs/verkaufssteuerung-plan.md`): Sie braucht die
Vorhersage, die abends bei der Planung bekannt war. Fehlt die Migration, meldet
der Poller „Prognose-Archiv übersprungen“ und läuft normal weiter.

Läuft stündlich um :20 (die DWD-Ausgaben kommen ca. 1 h nach 03/09/15/21 UTC);
eine Station wird nur neu geschrieben, wenn der DWD eine neue Ausgabe hat.

## Einrichtung auf dem Hetzner-Server

```bash
# 1. Repo aktuell + Abhängigkeit installieren (kein sudo)
cd /home/tarik/projekte/spargar26 && git pull
cd tools/wetter-poller && npm ci

# 2. Env-Datei (Service-Key wie beim Ernte-Poller)
sudo install -o "$(id -un)" -m 600 /dev/null /etc/wetter-poller.env
sudo nano /etc/wetter-poller.env      # Inhalt: siehe .env.example

# 3. Einmal von Hand testen
set -a; source /etc/wetter-poller.env; set +a
node index.mjs
#  -> "... N Punkte, M Vorhersagepunkte (...), M neu geladen"

# 4. Timer einschalten
sudo cp wetter-poller.service wetter-poller.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wetter-poller.timer
systemctl list-timers wetter-poller.timer
journalctl -u wetter-poller -n 20
```

Trockenlauf ohne Supabase:
`DRY_RUN=1 TEST_LAT=50.04 TEST_LNG=8.97 node index.mjs`

## Radar-Puffer (`radar.mjs`, alle 5 Minuten)

Holt die 11 Regenradarbilder der App-Karte (-30 bis +120 min, 15-Minuten-
Schritte) für den Kartenausschnitt der Felder und legt sie in den
**öffentlichen** Supabase-Speicher `wetter-radar` (legt ihn beim ersten Lauf
selbst an). Die App lädt die Radarkarte dann sofort von dort statt beim
DWD-Geoserver (5–35 s je Bild). Ist der Puffer älter als 25 min oder fehlt ein
Bild, holt die App es wie bisher direkt beim DWD.

- Nutzt dieselbe Env-Datei `/etc/wetter-poller.env` (kein neuer Schlüssel).
- Im Speicher liegen nur DWD-Bilder und der Kartenausschnitt, sonst nichts.
- Hebt Bilder 1 h auf (~1 MB), danach räumt das Skript selbst auf.

```bash
cd /home/tarik/projekte/spargar26 && git pull
cd tools/wetter-poller

# 1. einmal von Hand testen
set -a; source /etc/wetter-poller.env; set +a
node radar.mjs
#  -> "Bucket wetter-radar angelegt."  (nur beim ersten Mal)
#  -> "Radar 2026-12-04T14:55:00Z: 11/11 Bilder in 14 s"

# 2. Timer einschalten
sudo cp wetter-radar.service wetter-radar.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wetter-radar.timer
systemctl list-timers wetter-radar.timer
journalctl -u wetter-radar -n 20
```

Trockenlauf ohne Supabase: `DRY_RUN=1 TEST_LAT=49.75 TEST_LNG=8.5 node radar.mjs`

Abschalten: `sudo systemctl disable --now wetter-radar.timer` – die App fällt
nach 25 min von selbst auf den direkten DWD-Abruf zurück.
