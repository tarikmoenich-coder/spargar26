#!/bin/sh
# Ernte-Scan-Agent - laeuft AUF dem TRB246 selbst (RutOS/BusyBox-Shell, kein
# Node/Python verfuegbar), liest QR-Codes vom seriellen Scan-Modul und
# schickt sie an die Ingest-Edge-Function - siehe docs/erntewirtschaft-plan.md
# Teil B/C.
#
# Bewusst NICHT per "Data to Server": dessen Codec/HTTP-Sender ist auf
# strukturierte Sensor-/GPS-Daten ausgelegt, nicht auf "lies rohe Zeilen von
# einem seriellen Geraet". Laut Teltonika-Forum braucht genau das ein eigenes
# Skript - siehe Quellen in der README.
#
# Architektur zweigeteilt (gleiches Prinzip wie queue.mjs im
# ernte-waage-agent): ein Lese-Prozess haengt JEDEN Scan SOFORT an eine
# lokale Datei an (darf nie auf das Netz warten), ein zweiter, unabhaengiger
# Sende-Prozess versucht in Abstaenden, die Datei leerzuraeumen. Ein
# fehlgeschlagener Versand blockiert nie das Einlesen weiterer Scans.

set -eu

KONFIG="${1:-/etc/ernte-scan-agent/agent.conf}"
if [ ! -f "$KONFIG" ]; then
  echo "Konfiguration fehlt: $KONFIG (siehe agent.conf.example)" >&2
  exit 1
fi
# shellcheck disable=SC1090
. "$KONFIG"

: "${SERIAL_DEV:?SERIAL_DEV fehlt in der Konfiguration (z.B. /dev/ttyS0 - per SSH mit 'ls /dev/tty*' ermitteln)}"
: "${SERIAL_BAUD:=9600}"
: "${BOX_ID:=}"
: "${INGEST_URL:=http://PLATZHALTER.invalid/ernte-ingest}"
: "${INGEST_TOKEN:=}"
: "${QUEUE_DATEI:=/etc/ernte-scan-agent/queue.jsonl}"
# Wartezeit nach einem FEHLGESCHLAGENEN Versand. Frische Scans werden
# unabhaengig davon sofort verschickt (Sendeschleife schaut alle 0,2 s).
: "${RETRY_INTERVALL_S:=15}"
# Seit 2027-01-01: Erreichbarkeits-/Anmeldestatus nur noch so oft abfragen
# (vorher alle RETRY_INTERVALL_S = 3 s - bei 140 Boxen Millionen Aufrufe und
# viel Mobilfunk-Volumen pro Tag). Nach jedem erfolgreichen Versand wird die
# naechste Abfrage ohnehin verschoben.
: "${STATUS_INTERVALL_S:=60}"
# Uhrzeit (seit 2027-01-01): Der eigenen Uhr der Box wird NICHT vertraut -
# der TRB246 startet ohne Netz mit einem alten, plausibel aussehenden Datum
# (Praxisfund: Box meinte am 01.01.2027, es sei der 09.04.2026). Jeder Scan
# merkt sich stattdessen die Laufzeit seit dem Start; die Sendeschleife
# rechnet sie ueber die Server-Uhrzeit (HTTP-"Date" jeder Antwort) in echte
# Zeit um. Bezug je Start in ZEITBEZUG_DATEI.
: "${ZEITBEZUG_DATEI:=/etc/ernte-scan-agent/zeitbezug}"
: "${UNBEKANNTE_ZEIT_DATEI:=/etc/ernte-scan-agent/ohne_uhrzeit.jsonl}"

# Seit 2027-01-01: Reste einer frueheren Instanz beseitigen. Praxisfund: Beim
# "restart" wartete das Hauptprogramm im Lesen vom Scanner und reagierte
# nicht auf das Stopp-Signal; procd beendete es hart, die alte Sende- und
# LED-Schleife liefen weiter. Zwei Sende-Schleifen an derselben
# Warteschlange verloren Scans. Die PID-Datei liegt in /var/run (RAM, nach
# einem Neustart des Routers leer); vor dem Beenden wird geprueft, dass die
# PID wirklich noch zu diesem Skript gehoert (PIDs werden wiederverwendet).
: "${PIDS_DATEI:=/var/run/ernte-scan-agent.pids}"
if [ -f "$PIDS_DATEI" ]; then
  for alt_pid in $(cat "$PIDS_DATEI" 2>/dev/null); do
    if [ "$alt_pid" != "$$" ] && grep -q "agent.sh" "/proc/$alt_pid/cmdline" 2>/dev/null; then
      echo "Beende Rest einer frueheren Instanz: PID $alt_pid" >&2
      kill "$alt_pid" 2>/dev/null || true
    fi
  done
  sleep 1
  rm -f "$PIDS_DATEI"
fi
# Wurde eine Sende-Schleife mitten im Abarbeiten beendet, liegen die Scans
# noch in ihrer Abhol-Datei -> zurueck in die Warteschlange.
for rest in "${QUEUE_DATEI}".senden.*; do
  [ -f "$rest" ] || continue
  echo "Hole unverschickte Scans aus $rest zurueck" >&2
  cat "$rest" >> "$QUEUE_DATEI"
  rm -f "$rest"
done
rm -f "${QUEUE_DATEI}".kopf.* "${QUEUE_DATEI}".antwort.* "${QUEUE_DATEI}".status.*

# BOX_ID leer -> IMEI des Routers selbst auslesen (seit 2027-01-01, damit
# beim Rollout nichts von Hand eingetragen werden muss). Das Modem ist kurz
# nach dem Booten evtl. noch nicht bereit -> bis zu 5 min warten.
if [ -z "$BOX_ID" ]; then
  versuch=0
  while [ "$versuch" -lt 60 ]; do
    BOX_ID="$(gsmctl -i 2>/dev/null | tr -cd '0-9' || true)"
    if [ "${#BOX_ID}" -ge 14 ]; then break; fi
    BOX_ID=""
    versuch=$((versuch + 1))
    sleep 5
  done
  if [ -z "$BOX_ID" ]; then
    echo "IMEI nicht lesbar (gsmctl -i) und BOX_ID nicht gesetzt - Abbruch, procd startet neu" >&2
    exit 1
  fi
  echo "BOX_ID automatisch aus IMEI: $BOX_ID"
fi

# LED-Statusanzeige + Piepser (SpidertrackBox) - siehe README, Abschnitt
# "LED-Statusanzeige und Piepser". LED_MODUS=simuliert loggt nur, statt echte
# ubus-Aufrufe zu machen. Standard seit 2027-01-01 "echt" (Leiterplatte ist
# verbaut).
: "${LED_MODUS:=echt}"
: "${LED_PIN_ROT:=dio0}"
: "${LED_PIN_GRUEN:=dio1}"
# Seit 2026-12-07 haengt am blauen Kanal der PIEPSER (Leiterplatte), die
# blaue Farbe wird nicht mehr als Licht benutzt.
: "${LED_PIN_BLAU:=dio2}"
# Welcher Pin-Wert bedeutet "an"? Seit 2027-01-01 Standard = SERIEN-
# Leiterplatte: Rot 0 = an, Gruen 1 = an, Piepser 1 = an (am Geraet per
# ubus bestaetigt). Die Prototyp-Leiterplatte der Pilotbox (SPINNE-020) ist
# genau umgekehrt (1/0/0) - dort in der agent.conf ueberschreiben.
: "${LED_AN_ROT:=0}"
: "${LED_AN_GRUEN:=1}"
: "${LED_AN_BLAU:=1}"
: "${LED_BLINK_AN_MS:=150}"
: "${LED_BLINK_AUS_MS:=150}"
: "${LED_BLINK_ANZAHL:=2}"
: "${PIEP_LANG_MS:=600}"
: "${FEHLER_ANZAHL:=6}"
: "${FEHLER_MS:=80}"
: "${OFFLINE_BLINK_MS:=400}"
: "${OFFLINE_PIEP_MS:=60}"
# Nur Scans, die hoechstens so alt sind, bekommen Piepser/Blinken - ein nach
# einer Offline-Phase Minuten spaeter nachgereichter Scan soll nicht
# ueberraschend piepen.
: "${FRISCH_S:=60}"
: "${LED_ZUSTAND_DATEI:=/etc/ernte-scan-agent/led_zustand}"
: "${LED_EREIGNIS_DATEI:=/etc/ernte-scan-agent/led_ereignisse}"

mkdir -p "$(dirname "$QUEUE_DATEI")"
touch "$QUEUE_DATEI"
mkdir -p "$(dirname "$ZEITBEZUG_DATEI")"
touch "$ZEITBEZUG_DATEI"
mkdir -p "$(dirname "$LED_ZUSTAND_DATEI")"
echo "ROT" > "$LED_ZUSTAND_DATEI"
: > "$LED_EREIGNIS_DATEI"

if [ "$INGEST_URL" = "http://PLATZHALTER.invalid/ernte-ingest" ]; then
  echo "WARNUNG: INGEST_URL ist noch der Platzhalter - Scans werden gelesen und in" \
       "$QUEUE_DATEI gesammelt, aber bis zur echten URL nie verschickt." >&2
fi

jetzt_iso() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

jetzt_s() {
  date +%s
}

# Laufzeit seit Start in LZ - ohne neuen Prozess (eingebautes read), fuer die
# Zeitsteuerung der Schleifen. Monoton: springt nicht, wenn die Uhr gestellt
# wird (ein Sprung der Uhr zurueck haette sonst den Versand lange blockiert).
lz_lesen() {
  read -r LZ _ < /proc/uptime
  LZ="${LZ%%.*}"
}

laufzeit_s() {
  cut -d. -f1 /proc/uptime
}

start_kennung() {
  cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo unbekannt
}

# Unix-Sekunden -> ISO-Zeit (UTC). BusyBox-date kann "@N"; falls nicht,
# BusyBox-awk mit strftime.
epoch_iso() {
  date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null \
    || awk -v t="$1" 'BEGIN { print strftime("%Y-%m-%dT%H:%M:%SZ", t, 1) }'
}

# Liest den "Date:"-Header einer gespeicherten HTTP-Antwort (curl -D) und
# gibt die Server-Zeit als Unix-Sekunden aus (leer, wenn keiner da ist).
# Eigene Rechnung statt strptime, damit es nicht von der BusyBox-Version
# abhaengt. Format laut HTTP: "Date: Fri, 01 Jan 2027 11:44:45 GMT".
server_zeit_aus_kopf() {
  awk 'tolower($1) == "date:" {
      gsub("\r", "")
      d = $3 + 0; y = $5 + 0
      m = index("JanFebMarAprMayJunJulAugSepOctNovDec", $4)
      if (m == 0 || y < 2000) next
      m = (m + 2) / 3
      split($6, t, ":")
      y2 = y - (m <= 2 ? 1 : 0)
      era = int(y2 / 400); yoe = y2 - era * 400
      mp = (m + 9) % 12
      doy = int((153 * mp + 2) / 5) + d - 1
      doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
      tage = era * 146097 + doe - 719468
      printf "%d\n", tage * 86400 + t[1] * 3600 + t[2] * 60 + t[3]
      exit
    }' "$1" 2>/dev/null || true
}

# Nach jeder Server-Antwort: Bezug "Server-Zeit minus Laufzeit" fuer diesen
# Start merken (je Start die letzte Zeile gilt; Datei bleibt klein).
zeitbezug_merken() {
  sz="$(server_zeit_aus_kopf "$1")"
  [ -n "$sz" ] || return 0
  neu=$(( sz - $(laufzeit_s) ))
  alt="$(zeitbezug_fuer "$(start_kennung)")"
  # Nur schreiben, wenn neu oder um mehr als 2 s verschoben - schont den
  # Flash-Speicher (sonst jede Minute ein Schreibvorgang).
  if [ -n "$alt" ] && [ $(( neu - alt )) -le 2 ] && [ $(( alt - neu )) -le 2 ]; then
    return 0
  fi
  printf '%s %s\n' "$(start_kennung)" "$neu" >> "$ZEITBEZUG_DATEI"
  if [ "$(wc -l < "$ZEITBEZUG_DATEI")" -gt 200 ]; then
    tail -n 50 "$ZEITBEZUG_DATEI" > "${ZEITBEZUG_DATEI}.neu" && mv "${ZEITBEZUG_DATEI}.neu" "$ZEITBEZUG_DATEI"
  fi
}

# Bezug fuer eine Start-Kennung (leer, wenn in diesem Start nie Server-Kontakt)
zeitbezug_fuer() {
  # "|| true": unter set -e wuerde ein fehlgeschlagenes awk (z.B. Datei
  # fehlt) sonst die ganze Sendeschleife beenden.
  awk -v b="$1" '$1 == b { v = $2 } END { if (v != "") print v }' "$ZEITBEZUG_DATEI" 2>/dev/null || true
}

# Einzige Stelle im Skript, die jemals eine GPIO anfasst - nur led_schleife
# (und das Aufraeumen beim Beenden) ruft das auf. $2 = 1 (an) / 0 (aus),
# die Umrechnung auf den echten Pin-Wert (Invertierung) passiert hier.
led_dio_setzen() {
  pin="$1"; an="$2"
  if [ "$pin" = "$LED_PIN_ROT" ]; then an_wert="$LED_AN_ROT"
  elif [ "$pin" = "$LED_PIN_GRUEN" ]; then an_wert="$LED_AN_GRUEN"
  else an_wert="$LED_AN_BLAU"
  fi
  if [ "$an" = "1" ]; then wert="$an_wert"; else wert=$((1 - an_wert)); fi
  if [ "$LED_MODUS" = "echt" ]; then
    ubus call "ioman.gpio.$pin" update "{\"direction\":\"out\",\"value\":\"$wert\"}" >/dev/null 2>&1 || true
  else
    echo "LED-SIM: $pin=$wert (an=$an)"
  fi
}

# rot gruen piepser (jeweils 1 = an)
led_farbe() {
  led_dio_setzen "$LED_PIN_ROT" "$1"
  led_dio_setzen "$LED_PIN_GRUEN" "$2"
  led_dio_setzen "$LED_PIN_BLAU" "$3"
}

led_rot() { led_farbe 1 0 0; }
led_gelb() { led_farbe 1 1 0; }
led_gruen() { led_farbe 0 1 0; }
led_aus() { led_farbe 0 0 0; }

ms_warten() {
  usleep $(($1 * 1000))
}

# Von Sende-/Leseschleife aufgerufen: schreibt nur den GEWUENSCHTEN
# Dauerzustand (ROT/GELB/GRUEN/GELB_BLINKT) - fasst selbst keine GPIO an.
led_zustand_setzen() {
  echo "$1" > "$LED_ZUSTAND_DATEI"
}

# Von Sende-/Leseschleife aufgerufen: meldet ein einmaliges Signal
# (OK_LOGIN, OK_KISTE, FEHLER, OFFLINE). led_schleife spielt es ab - so
# schaltet nie mehr als ein Prozess an den Pins.
ereignis_melden() {
  echo "$1" >> "$LED_EREIGNIS_DATEI"
}

# --- Signalmuster (Nutzer-Vorgabe 2026-12-07) ------------------------------
# Login ok:  Gruen + langer Piep.
signal_ok_login() {
  led_farbe 0 1 1
  ms_warten "$PIEP_LANG_MS"
  led_farbe 0 1 0
}

# Kiste ok:  Gruen blinkt 2x kurz, dabei langer Piep.
signal_ok_kiste() {
  dauer=0
  led_farbe 0 0 1
  i=0
  while [ "$i" -lt "$LED_BLINK_ANZAHL" ]; do
    led_farbe 0 1 1
    ms_warten "$LED_BLINK_AN_MS"
    led_farbe 0 0 1
    ms_warten "$LED_BLINK_AUS_MS"
    dauer=$((dauer + LED_BLINK_AN_MS + LED_BLINK_AUS_MS))
    i=$((i + 1))
  done
  if [ "$dauer" -lt "$PIEP_LANG_MS" ]; then
    ms_warten $((PIEP_LANG_MS - dauer))
  fi
  led_aus
}

# Fehler:  schnelles rotes Blinken + kurze schnelle Pieptoene, gleichzeitig.
signal_fehler() {
  i=0
  while [ "$i" -lt "$FEHLER_ANZAHL" ]; do
    led_farbe 1 0 1
    ms_warten "$FEHLER_MS"
    led_aus
    ms_warten "$FEHLER_MS"
    i=$((i + 1))
  done
}

# Kein Netz (Scan ist lokal gespeichert, wird nachgereicht):  ruhig - ein
# kurzer leiser Tick und 2x langsam gelb.
signal_offline() {
  led_farbe 1 1 1
  ms_warten "$OFFLINE_PIEP_MS"
  led_farbe 1 1 0
  ms_warten $((OFFLINE_BLINK_MS - OFFLINE_PIEP_MS))
  led_aus
  ms_warten "$OFFLINE_BLINK_MS"
  led_gelb
  ms_warten "$OFFLINE_BLINK_MS"
  led_aus
  ms_warten "$OFFLINE_BLINK_MS"
}

# Dritter Hintergrundprozess, einziger GPIO-Schreiber.
led_schleife() {
  blink_phase_an=1
  zuletzt_angezeigt=""
  while true; do
    if [ -s "$LED_EREIGNIS_DATEI" ]; then
      abholung="${LED_EREIGNIS_DATEI}.abholen"
      # Kein ": >" danach: ein Ereignis, das genau zwischen mv und Leeren
      # angehaengt wuerde, ginge sonst verloren. ">>" legt die Datei neu an.
      mv "$LED_EREIGNIS_DATEI" "$abholung"
      while IFS= read -r ereignis; do
        case "$ereignis" in
          OK_LOGIN) signal_ok_login ;;
          OK_KISTE) signal_ok_kiste ;;
          FEHLER) signal_fehler ;;
          OFFLINE) signal_offline ;;
        esac
      done < "$abholung"
      rm -f "$abholung"
      # Danach den Dauerzustand neu anwenden.
      zuletzt_angezeigt=""
    fi

    # eingebautes read statt $(cat) - kein neuer Prozess 10x pro Sekunde
    zustand=ROT
    read -r zustand < "$LED_ZUSTAND_DATEI" 2>/dev/null || true
    case "$zustand" in
      GELB_BLINKT)
        if [ "$blink_phase_an" = "1" ]; then
          led_gelb
          blink_phase_an=0
        else
          led_aus
          blink_phase_an=1
        fi
        zuletzt_angezeigt=""
        usleep 500000
        ;;
      GELB|GRUEN)
        if [ "$zuletzt_angezeigt" != "$zustand" ]; then
          if [ "$zustand" = "GELB" ]; then led_gelb; else led_gruen; fi
          zuletzt_angezeigt="$zustand"
        fi
        usleep 200000
        ;;
      *)
        if [ "$zuletzt_angezeigt" != "ROT" ]; then
          led_rot
          zuletzt_angezeigt="ROT"
        fi
        usleep 200000
        ;;
    esac
  done
}

# Sehr simples JSON-String-Escaping - QR-Codes sind laut Plan auf
# alphanumerisch+Bindestrich mit Praefix (K-/P-) festgelegt, trotzdem defensiv
# gegen Anfuehrungszeichen/Backslash aus einer verunreinigten Lesung.
json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

# Ein einzelner Scan wird sofort als Zeile angehaengt - das ist die einzige
# Stelle, die wirklich passieren MUSS, bevor der naechste Scan verarbeitet
# wird. Kein Netzwerk-Aufruf hier drin.
# Zeilenformat seit 2027-01-01:
#   "T<laufzeit>:<start_kennung>:<laut>:<geraete_epoch> <json mit ts __TS__>"
# laufzeit = Sekunden seit dem Start (/proc/uptime), laut = 1 -> Piepser/
# Blinken, wenn der Scan frisch verschickt wird, 0 -> still nachreichen.
# geraete_epoch = Uhr der Box, nur Notnagel (siehe Sendeschleife).
# Aeltere Formate ("<epoch> <json>", "{...}", "Z...") werden weiter
# verstanden.
scan_einreihen() {
  code_roh="$1"; laut="$2"
  code="$(json_escape "$code_roh")"
  box="$(json_escape "$BOX_ID")"
  printf 'T%s:%s:%s:%s {"box":"%s","events":[{"typ":"scan","code":"%s","ts":"__TS__"}]}\n' \
    "$(laufzeit_s)" "$(start_kennung)" "$laut" "$(jetzt_s)" "$box" "$code" >> "$QUEUE_DATEI"
}

# Leseschleife: oeffnet die serielle Schnittstelle und haengt jede nicht-leere
# Zeile (= ein gescannter Code) an die Warteschlange an. Haeufig schicken
# Scanner ein abschliessendes CR/LF mit - wird abgeschnitten, bevor der Code
# gespeichert wird.
lese_schleife() {
  while true; do
    # cs8 -parenb -cstopb explizit erzwingen (8 Datenbits, keine Paritaet, 1
    # Stopbit) - "raw" allein garantiert das NICHT zuverlaessig, haengt vom
    # vorherigen Zustand der Schnittstelle ab. Ohne das kamen beim
    # Datalogic-Scanner einzelne Zeichen verstuemmelt an (Praxistest
    # 2026-10-20, siehe README).
    #
    # icrnl AM ENDE (nach raw!) erzwingen: unser Datalogic-Scanner schliesst
    # jeden Code nur mit CR (\r) ab, nicht mit LF (\n) - per Hex-Dump
    # bestaetigt (2026-10-20). "read" erkennt aber ausschliesslich \n als
    # Zeilenende, sonst wartet es ewig und kein Scan wird je erfasst. icrnl
    # laesst den KERNEL jedes eingehende CR sofort in LF umwandeln, bevor
    # read es sieht - "raw" schaltet das eigentlich ab, deshalb hier danach
    # explizit wieder an. Erst eine fehlgeschlagene Variante mit einer
    # tr-Pipe probiert, verworfen: tr puffert seine Ausgabe beim Schreiben in
    # eine Pipe und gibt einzelne kurze Scans nie zeitnah weiter (lokal
    # nachgestellt und bestaetigt) - icrnl passiert dagegen synchron im
    # Kernel, ohne Pufferungsrisiko.
    stty -F "$SERIAL_DEV" "$SERIAL_BAUD" cs8 -parenb -cstopb raw -echo icrnl
    # Deskriptor EINMAL offen halten, nicht pro Zeile neu oeffnen - sonst geht
    # zwischen zwei Zeilen gepuffertes Rohdaten verloren und die Schnittstelle
    # wird staendig neu initialisiert.
    exec 3< "$SERIAL_DEV"
    while IFS= read -r zeile <&3; do
      code="$(printf '%s' "$zeile" | tr -d '\r\n')"
      [ -n "$code" ] || continue
      echo "Scan: $code"
      # Box weiss schon, dass sie offline ist -> sofort das ruhige Signal,
      # Scan wird spaeter still nachgereicht.
      zustand="$(cat "$LED_ZUSTAND_DATEI" 2>/dev/null || echo ROT)"
      case "$zustand" in
        ROT|GELB_BLINKT)
          scan_einreihen "$code" 0
          ereignis_melden OFFLINE
          ;;
        *)
          scan_einreihen "$code" 1
          ;;
      esac
    done
    exec 3<&-
    echo "Serielle Schnittstelle $SERIAL_DEV getrennt/Fehler - versuche in 5s erneut" >&2
    sleep 5
  done
}

# Sendeschleife: schaut alle 0,2 s, ob etwas in der Warteschlange liegt, und
# schickt es SOFORT (seit 2026-12-07 - vorher bis zu RETRY_INTERVALL_S
# Verzoegerung bis zur Rueckmeldung). Nach einem Fehlschlag wird erst nach
# RETRY_INTERVALL_S erneut versucht. Die Warteschlange wird per mv
# "weggedreht", fehlgeschlagene Zeilen wandern ans Ende zurueck (gleiches
# Prinzip wie im ernte-waage-agent).
#
# Server-Antwort (ernte-ingest, seit 2026-12-07): HTTP 200 mit
# "ergebnis":"ok"|"fehler" und "grund" - der Server hat den Scan dafuer
# schon sofort verarbeitet (Karte gueltig? Maschine bekannt? Kiste noch
# offen? angemeldet?).
sende_schleife() {
  jemals_verbunden=0
  # Lokal gemerkt: gesetzt bei bestaetigtem Login, geloescht bei ungueltiger
  # Karte oder "nicht angemeldet" vom Server. Seit 2027-01-01 gleicht die
  # Status-Abfrage (alle STATUS_INTERVALL_S) das mit dem Server ab - so
  # erlischt Gruen auch, wenn die Schicht dort endet (Inaktivitaet, Chef,
  # Anmeldung an anderer Maschine).
  angemeldet=0
  status_datei="${QUEUE_DATEI}.status.$$"
  kopf_datei="${QUEUE_DATEI}.kopf.$$"
  naechste_pruefung=0
  naechster_versuch=0
  antwort_datei="${QUEUE_DATEI}.antwort.$$"
  led_zustand_setzen ROT

  # Seit 2027-01-01: Springt die Uhr der Box waehrend des Laufs (gestellt
  # ueber Mobilfunknetz/NTP/GPS), stimmt sie ab jetzt -> als Zeitbezug fuer
  # diesen Start merken. So bekommen auch Scans ohne jeden Server-Kontakt
  # die richtige Zeit (die Box stellt ihre Uhr oft schon ueber das
  # Mobilfunknetz, bevor mobile Daten gehen).
  uhr_d_vorher=""
  uhr_sprung_pruefen() {
    lz_lesen
    uhr_d=$(( $(jetzt_s) - LZ ))
    if [ -n "$uhr_d_vorher" ]; then
      sprung=$(( uhr_d - uhr_d_vorher ))
      if [ "$sprung" -lt 0 ]; then sprung=$(( -sprung )); fi
      if [ "$sprung" -gt 60 ]; then
        echo "Uhr der Box wurde gestellt (Sprung ${sprung} s) - als Zeitbezug uebernommen"
        printf '%s %s\n' "$(start_kennung)" "$uhr_d" >> "$ZEITBEZUG_DATEI"
      fi
    fi
    uhr_d_vorher="$uhr_d"
  }

  led_online_zustand_anwenden() {
    if [ "$angemeldet" = "1" ]; then
      led_zustand_setzen GRUEN
    else
      led_zustand_setzen GELB
    fi
  }

  # Kein "[ ... ] && ..." - unter set -e in BusyBox-ash riskant.
  wenn_frisch_melden() {
    if [ "$frisch" = "1" ]; then
      ereignis_melden "$1"
    fi
  }

  led_offline_zustand_anwenden() {
    if [ "$jemals_verbunden" = "1" ]; then
      led_zustand_setzen GELB_BLINKT
    else
      led_zustand_setzen ROT
    fi
  }

  while true; do
    lz_lesen
    jetzt="$LZ"

    # Status-Abfrage alle STATUS_INTERVALL_S, unabhaengig von der
    # Warteschlange (sonst wechselt die LED bei leerer Warteschlange nie von
    # ROT auf GELB). GET liefert {"angemeldet":true|false}; jede HTTP-Antwort
    # (auch 401/405 eines aelteren Servers) zaehlt als "Server erreicht".
    if [ "$jetzt" -ge "$naechste_pruefung" ]; then
      uhr_sprung_pruefen
      rm -f "$status_datei" "$kopf_datei"
      status_code="$(curl -s -m 5 -D "$kopf_datei" -o "$status_datei" -w '%{http_code}' \
          -H "Authorization: Bearer $INGEST_TOKEN" \
          "${INGEST_URL}?box=${BOX_ID}" 2>/dev/null || true)"
      case "$status_code" in
        ''|000)
          led_offline_zustand_anwenden
          ;;
        *)
          jemals_verbunden=1
          zeitbezug_merken "$kopf_datei"
          status="$(tr -d ' \t\r\n' < "$status_datei" 2>/dev/null || true)"
          case "$status" in
            *'"angemeldet":true'*) angemeldet=1 ;;
            *'"angemeldet":false'*) angemeldet=0 ;;
          esac
          led_online_zustand_anwenden
          ;;
      esac
      rm -f "$status_datei"
      naechste_pruefung=$((jetzt + STATUS_INTERVALL_S))
    fi

    if [ -s "$QUEUE_DATEI" ] && [ "$jetzt" -ge "$naechster_versuch" ]; then
      abholung="${QUEUE_DATEI}.senden.$$"
      mv "$QUEUE_DATEI" "$abholung"
      touch "$QUEUE_DATEI"
      fehlgeschlagen=0
      netz_weg=0

      while IFS= read -r zeile; do
        [ -n "$zeile" ] || continue
        # Seit 2027-01-01: Nach dem ersten "kein Netz" in dieser Runde die
        # restlichen Zeilen unveraendert zurueck, statt jede einzeln (je
        # ~5 s Wartezeit) zu probieren. Ein noch ungemeldeter frischer Scan
        # bekommt dabei das ruhige Offline-Signal und wird still gestellt.
        if [ "$netz_weg" = "1" ]; then
          neu_zeile="$(printf '%s' "$zeile" | sed 's/^\(T[0-9]*:[^: ]*:\)1:/\10:/')"
          if [ "$neu_zeile" != "$zeile" ]; then
            ereignis_melden OFFLINE
          fi
          printf '%s\n' "$neu_zeile" >> "$QUEUE_DATEI"
          continue
        fi
        frisch=0
        case "$zeile" in
          '{'*) epoch=0; nutzlast="$zeile" ;;
          T*|Z*)
            # Scan mit Laufzeit statt Uhrzeit (siehe scan_einreihen). Z* =
            # Zwischenformat vom 01.01.2027 (ohne laut/geraete_epoch).
            kopf="${zeile%% *}"; nutzlast="${zeile#* }"
            rest="${kopf#?}"
            scan_laufzeit="${rest%%:*}"; rest="${rest#*:}"
            scan_start="${rest%%:*}"
            laut=0; geraete_epoch=""
            case "$kopf" in
              T*)
                rest="${rest#*:}"
                laut="${rest%%:*}"; geraete_epoch="${rest#*:}"
                ;;
            esac
            epoch=0
            unsicher=0
            basis="$(zeitbezug_fuer "$scan_start")"
            if [ -n "$basis" ]; then
              scan_epoch=$(( basis + scan_laufzeit ))
            elif [ "$scan_start" = "$(start_kennung)" ]; then
              # In diesem Start noch kein Server-Kontakt -> spaeter erneut.
              printf '%s\n' "$zeile" >> "$QUEUE_DATEI"
              fehlgeschlagen=1
              continue
            elif [ -n "$geraete_epoch" ]; then
              # Box wurde neu gestartet, ohne in jenem Start je den Server
              # erreicht zu haben -> nur die Geraete-Uhr bleibt. Wird
              # verschickt, aber als unsicher markiert (steht in roh).
              scan_epoch="$geraete_epoch"
              unsicher=1
              echo "Scan mit Geraete-Uhrzeit (unsicher, Neustart ohne Netz): $nutzlast" >&2
            else
              echo "Scan ohne Uhrzeit (Neustart dazwischen), zurueckgelegt in $UNBEKANNTE_ZEIT_DATEI: $nutzlast" >&2
              printf '%s\n' "$nutzlast" >> "$UNBEKANNTE_ZEIT_DATEI"
              continue
            fi
            ts_iso="$(epoch_iso "$scan_epoch")"
            if [ "$unsicher" = "1" ]; then
              nutzlast="$(printf '%s' "$nutzlast" | sed "s/\"ts\":\"__TS__\"/\"ts\":\"$ts_iso\",\"zeit_unsicher\":true/")"
            else
              nutzlast="$(printf '%s' "$nutzlast" | sed "s/__TS__/$ts_iso/")"
            fi
            if [ "$laut" = "1" ] && [ "$scan_start" = "$(start_kennung)" ] \
               && [ $(( $(laufzeit_s) - scan_laufzeit )) -le "$FRISCH_S" ]; then
              frisch=1
            fi
            ;;
          *) epoch="${zeile%% *}"; nutzlast="${zeile#* }" ;;
        esac
        # Altes Format "<epoch> <json>" (vor dem Update eingereiht)
        if [ "$epoch" -gt 0 ] 2>/dev/null && [ $(( $(jetzt_s) - epoch )) -le "$FRISCH_S" ]; then
          frisch=1
        fi
        case "$nutzlast" in
          *'"code":"P-'*) art=login ;;
          *) art=kiste ;;
        esac

        rm -f "$antwort_datei"
        rm -f "$kopf_datei"
        antwort_code="$(curl -sS -m 10 -D "$kopf_datei" -o "$antwort_datei" -w '%{http_code}' -X POST "$INGEST_URL" \
            -H "Content-Type: application/json" \
            -H "Authorization: Bearer $INGEST_TOKEN" \
            -d "$nutzlast" 2>/dev/null || true)"
        antwort="$(cat "$antwort_datei" 2>/dev/null || true)"
        grund="$(printf '%s' "$antwort" | sed -n 's/.*"grund":"\([a-z_]*\)".*/\1/p')"

        case "$antwort_code" in
          2??)
            jemals_verbunden=1
            zeitbezug_merken "$kopf_datei"
            # Server gerade erreicht -> Status-Abfrage kann warten.
            lz_lesen
            naechste_pruefung=$(( LZ + STATUS_INTERVALL_S ))
            case "$antwort" in
              *'"ergebnis":"fehler"'*)
                echo "Versendet, aber abgelehnt ($grund): $nutzlast" >&2
                case "$grund" in
                  karte_*|nicht_angemeldet) angemeldet=0 ;;
                esac
                wenn_frisch_melden FEHLER
                ;;
              *)
                echo "Versendet: $nutzlast"
                if [ "$art" = "login" ]; then
                  angemeldet=1
                  wenn_frisch_melden OK_LOGIN
                else
                  wenn_frisch_melden OK_KISTE
                fi
                ;;
            esac
            led_online_zustand_anwenden
            ;;
          400)
            # Dauerhaft ungueltig (z.B. Visitenkarte ohne P-/K-Praefix) -
            # verwerfen statt endlos wiederholen (Praxisfund 2026-10-21).
            echo "Dauerhaft ungueltig (HTTP 400), verworfen: $nutzlast" >&2
            wenn_frisch_melden FEHLER
            ;;
          000|5??)
            # Kein Netz / Server gestoert: Scan bleibt gespeichert -> ruhiges
            # Signal, spaeter still nachreichen (epoch 0).
            echo "Versand fehlgeschlagen (HTTP $antwort_code), bleibt in der Warteschlange: $nutzlast" >&2
            printf '0 %s\n' "$nutzlast" >> "$QUEUE_DATEI"
            fehlgeschlagen=1
            netz_weg=1
            wenn_frisch_melden OFFLINE
            if [ "$antwort_code" = "000" ]; then led_offline_zustand_anwenden; fi
            ;;
          *)
            # z.B. 401 falscher Token: bleibt gespeichert (Token kann
            # korrigiert werden), ist aber ein echter Fehler.
            echo "Versand fehlgeschlagen (HTTP $antwort_code), bleibt in der Warteschlange: $nutzlast" >&2
            printf '0 %s\n' "$nutzlast" >> "$QUEUE_DATEI"
            fehlgeschlagen=1
            wenn_frisch_melden FEHLER
            ;;
        esac
      done < "$abholung"
      rm -f "$abholung" "$antwort_datei" "$kopf_datei"
      if [ "$fehlgeschlagen" = "1" ]; then
        lz_lesen
        naechster_versuch=$(( LZ + RETRY_INTERVALL_S ))
      fi
    fi

    usleep 200000
  done
}

SENDE_PID=""; LED_PID=""; LESE_PID=""
# Beim Beenden: ALLE Teilprozesse stoppen und den Piepser sicher ausschalten
# (sonst piept er weiter, falls led_schleife mitten in einem Ton beendet
# wurde). Rot an = "Agent laeuft nicht".
aufraeumen() {
  for p in $SENDE_PID $LED_PID $LESE_PID; do
    kill "$p" 2>/dev/null || true
  done
  led_farbe 1 0 0
  rm -f "$PIDS_DATEI"
}
trap 'aufraeumen; exit 0' INT TERM
trap 'aufraeumen' EXIT

sende_schleife &
SENDE_PID=$!
led_schleife &
LED_PID=$!
# Seit 2027-01-01 laeuft auch das Lesen im Hintergrund: das Hauptprogramm
# wartet nur noch mit "wait" - das laesst sich vom Stopp-Signal
# unterbrechen, das Aufraeumen laeuft also zuverlaessig.
lese_schleife &
LESE_PID=$!
mkdir -p "$(dirname "$PIDS_DATEI")"
echo "$$ $SENDE_PID $LED_PID $LESE_PID" > "$PIDS_DATEI"

# Aufpasser: stirbt ein Teilprozess, beendet sich das ganze Skript und procd
# startet es sauber neu (statt z.B. ohne Sende-Schleife weiterzulaufen).
while true; do
  for p in $SENDE_PID $LED_PID $LESE_PID; do
    if ! kill -0 "$p" 2>/dev/null; then
      echo "Teilprozess $p ist beendet - Agent startet neu" >&2
      exit 1
    fi
  done
  sleep 5 &
  wait $! || true
done
