#!/usr/bin/env bash
# Einmalige Einrichtung der Straßenrouten (Vertrieb Paket 5) auf dem
# Hetzner-Server. Aufruf im eigenen SSH-Fenster:
#   cd /home/tarik/projekte/spargar26 && git pull && sudo bash tools/osrm/einrichten.sh
# Voraussetzung: DNS-Eintrag route.spargelhof-moenich.de -> Server-IP.
# Mehrfach ausführbar.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
DOMAIN=route.spargelhof-moenich.de

echo "== 1/6 Pakete (docker, osmium)"
apt-get update -qq
apt-get install -y -qq docker.io osmium-tool

echo "== 2/6 Swap-Datei 2 GB (Sicherheitsnetz, falls noch keine da)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon --show

echo "== 3/6 Dateien nach /opt/osrm + systemd"
mkdir -p /opt/osrm
install -m 755 "$HIER/aktualisieren.sh" /opt/osrm/aktualisieren.sh
install -m 644 "$HIER/osrm.service" "$HIER/osrm-aktualisieren.service" "$HIER/osrm-aktualisieren.timer" /etc/systemd/system/
systemctl daemon-reload

echo "== 4/6 Schlüssel + nginx"
[ -s /opt/osrm/token ] || (umask 077; openssl rand -hex 32 > /opt/osrm/token)
TOKEN=$(cat /opt/osrm/token)
sed "s/__TOKEN__/$TOKEN/" "$HIER/nginx-route.conf" > /etc/nginx/sites-available/$DOMAIN
chmod 640 /etc/nginx/sites-available/$DOMAIN
ln -sfn /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
nginx -t && systemctl reload nginx
certbot --nginx -d $DOMAIN --redirect --non-interactive --keep-until-expiring

echo "== 5/6 Kartendaten aufbereiten (dauert einige Minuten, Deutschland-Download ca. 4 GB)"
/opt/osrm/aktualisieren.sh

echo "== 6/6 Dienste einschalten"
systemctl enable --now osrm.service osrm-aktualisieren.timer
sleep 5
curl -fsS "http://127.0.0.1:5000/route/v1/driving/8.97,50.04;8.99,50.05?overview=false" | head -c 200; echo

echo
echo "FERTIG. Für Vercel (spargar26 -> Settings -> Environment Variables, Production):"
echo "  OSRM_URL=https://$DOMAIN"
echo "  OSRM_TOKEN=$TOKEN"
