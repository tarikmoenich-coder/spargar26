#!/usr/bin/env bash
# Straßenrouten (Vertrieb Paket 5): Kartendaten für OSRM neu aufbereiten.
# Läuft als root über osrm-aktualisieren.timer (monatlich) bzw. einmalig aus
# einrichten.sh. Ablauf:
#   1. Gebiet bestimmen: alle Stände mit Position (vt_stand) + Hof, plus Rand.
#      Lesen mit dem Service-Key aus /etc/wetter-poller.env. Klappt das nicht,
#      bleibt das zuletzt benutzte Gebiet (gebiet.conf).
#   2. Deutschland-Extrakt von Geofabrik holen (nur wenn neuer).
#   3. Gebiet ausschneiden (osmium) - hält RAM und Platte klein.
#   4. OSRM aufbereiten (extract/partition/customize) in einem NEUEN Ordner,
#      mit Speichergrenze. Bricht etwas ab, läuft der alte Stand weiter.
#   5. Auf den neuen Ordner umschalten, Dienst neu starten, Altes aufräumen.
set -euo pipefail

BASIS=/opt/osrm
IMAGE=ghcr.io/project-osrm/osrm-backend:v5.27.1
PBF_URL=https://download.geofabrik.de/europe/germany-latest.osm.pbf
export RAND_GRAD=0.3   # ca. 20-30 km Rand um die äußersten Stände
PREP_RAM=3g            # Speichergrenze fürs Aufbereiten
cd "$BASIS"

log() { echo "[osrm $(date '+%F %T')] $*"; }

# --- 1. Gebiet -------------------------------------------------------------
if [ -r /etc/wetter-poller.env ]; then
  set -a; . /etc/wetter-poller.env; set +a
fi
NEU_BBOX=$(python3 - <<'PY' || true
import json, os, urllib.request
url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
if not url or not key:
    raise SystemExit(1)
def holen(pfad):
    r = urllib.request.Request(url + "/rest/v1/" + pfad, headers={"apikey": key, "Authorization": "Bearer " + key})
    return json.load(urllib.request.urlopen(r, timeout=30))
pts = [(s["lat"], s["lng"]) for s in holen("vt_stand?select=lat,lng&lat=not.is.null&lng=not.is.null")]
for g in holen("fahrzeug_geofence?select=area&ist_hof=is.true&area=not.is.null"):
    import re
    zahlen = [float(x) for x in re.findall(r"-?\d+\.\d+", g["area"])]
    # Traccar-WKT: "lat lon" - bei CIRCLE ist die dritte Zahl der Radius
    if g["area"].upper().startswith("CIRCLE"):
        zahlen = zahlen[:2]
    pts += list(zip(zahlen[0::2], zahlen[1::2]))
if len(pts) < 2:
    raise SystemExit(1)
r = float(os.environ.get("RAND_GRAD", "0.3"))
la = [p[0] for p in pts]; lo = [p[1] for p in pts]
print(f"{min(lo)-r:.3f},{min(la)-r:.3f},{max(lo)+r:.3f},{max(la)+r:.3f}")
PY
)
if [ -n "${NEU_BBOX:-}" ]; then
  echo "BBOX=$NEU_BBOX" > gebiet.conf
  log "Gebiet aus Ständen + Hof: $NEU_BBOX"
elif [ -r gebiet.conf ]; then
  log "Stände nicht lesbar - nehme letztes Gebiet"
else
  log "FEHLER: kein Gebiet bestimmbar (Service-Key? Stände mit Position?)"; exit 1
fi
. ./gebiet.conf

# --- 2. Deutschland-Extrakt ------------------------------------------------
if [ -f germany.osm.pbf ]; then
  curl -fsSL --remote-time -z germany.osm.pbf -o germany.osm.pbf.neu "$PBF_URL"
else
  curl -fsSL --remote-time -o germany.osm.pbf.neu "$PBF_URL"
fi
if [ -s germany.osm.pbf.neu ]; then mv germany.osm.pbf.neu germany.osm.pbf; log "Deutschland-Extrakt neu geladen"; else rm -f germany.osm.pbf.neu; log "Deutschland-Extrakt unverändert"; fi

# --- 3. Ausschneiden -------------------------------------------------------
NEU="daten-$(date +%Y%m%d-%H%M)"
mkdir -p "$NEU"
osmium extract -b "$BBOX" -s simple --overwrite -o "$NEU/gebiet.osm.pbf" germany.osm.pbf
log "Ausschnitt: $(du -h "$NEU/gebiet.osm.pbf" | cut -f1)"

# --- 4. Aufbereiten --------------------------------------------------------
prep() { docker run --rm --name osrm-prep -m "$PREP_RAM" --memory-swap "$PREP_RAM" -v "$BASIS/$NEU:/data" "$IMAGE" "$@"; }
prep osrm-extract -p /opt/car.lua /data/gebiet.osm.pbf
prep osrm-partition /data/gebiet.osrm
prep osrm-customize /data/gebiet.osrm
rm -f "$NEU/gebiet.osm.pbf"
log "Aufbereitet: $(du -sh "$NEU" | cut -f1)"

# --- 5. Umschalten ---------------------------------------------------------
ln -sfn "$NEU" aktuell.neu && mv -T aktuell.neu aktuell
systemctl restart osrm
ls -1d daten-* | sort | head -n -2 | xargs -r rm -rf   # die zwei neuesten bleiben
log "Fertig, aktiv: $NEU"
