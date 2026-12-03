# Straßenrouten (OSRM) – Vertrieb Paket 5

Eigener Routenserver auf dem Hetzner-Server (OpenStreetMap, Profil Auto).
Die App fragt ihn nur über `app/api/strassenroute` an (Vercel-Variablen
`OSRM_URL`, `OSRM_TOKEN`); nginx lässt nur `/route/v1/driving/` mit dem
Schlüssel im Header `X-Route-Token` durch.

- Gebiet: Rechteck um alle Stände mit Position + Hof, 0,3° Rand
  (aus Supabase, Service-Key aus `/etc/wetter-poller.env`), ausgeschnitten
  aus dem Deutschland-Extrakt von Geofabrik.
- Dienst `osrm` (Docker, nur 127.0.0.1:5000, max. 1 GB RAM, `--mmap`).
- Timer `osrm-aktualisieren` am 3. jedes Monats 03:30: neue Karte in neuem
  Ordner aufbereiten (max. 3 GB RAM), erst bei Erfolg umschalten.

## Einrichtung (einmalig, im eigenen SSH-Fenster)

1. DNS: `route.spargelhof-moenich.de` als A-Eintrag auf die Server-IP
   (wie `rudel.spargelhof-moenich.de`).
2. `cd /home/tarik/projekte/spargar26 && git pull && sudo bash tools/osrm/einrichten.sh`
3. Die am Ende ausgegebenen `OSRM_URL` / `OSRM_TOKEN` bei Vercel eintragen
   (Production) und neu deployen.

## Prüfen

    systemctl status osrm osrm-aktualisieren.timer
    journalctl -u osrm-aktualisieren -n 50
    curl "http://127.0.0.1:5000/route/v1/driving/8.97,50.04;8.99,50.05?overview=false"

Neu aufbereiten von Hand (z.B. nach vielen neuen Ständen weit außerhalb):
`sudo systemctl start osrm-aktualisieren`
