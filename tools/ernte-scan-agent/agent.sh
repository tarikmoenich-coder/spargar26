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
# Vor diesem Zeitpunkt (Unix-Sekunden, 01.01.2026) gilt die Uhr der Box als
# noch nicht gestellt (TRB246 hat keine gepufferte Uhr). Scans aus dieser
# Phase bekommen ihre Zeit nachtraeglich aus der Laufzeit seit dem Start.
: "${UHR_GUELTIG_AB:=1767225600}"
: "${UNBEKANNTE_ZEIT_DATEI:=/etc/ernte-scan-agent/ohne_uhrzeit.jsonl}"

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
# Welcher Pin-Wert bedeutet "an"? Die Leiterplatte (2026-12) invertiert
# Gruen und Blau/Piepser per Transistor, Rot nicht - sonst leuchteten beim
# Booten alle LEDs und der Piepser haette bis zum Skriptstart dauergepiept.
: "${LED_AN_ROT:=1}"
: "${LED_AN_GRUEN:=0}"
: "${LED_AN_BLAU:=0}"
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

uhr_gueltig() {
  [ "$(jetzt_s)" -ge "$UHR_GUELTIG_AB" ]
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

    zustand="$(cat "$LED_ZUSTAND_DATEI" 2>/dev/null || echo ROT)"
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
        usleep 100000
        ;;
      *)
        if [ "$zuletzt_angezeigt" != "ROT" ]; then
          led_rot
          zuletzt_angezeigt="ROT"
        fi
        usleep 100000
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
# Zeilenformat seit 2026-12-07: "<epoch> <json>". epoch = Lesezeitpunkt fuer
# die Frische-Pruefung (Piepser nur bei frischen Scans); 0 = "schon
# signalisiert, spaeter still nachreichen". Alte Zeilen ohne Praefix ({...})
# werden ebenfalls still verschickt.
#
# Seit 2027-01-01: Ist die Uhr noch nicht gestellt (Box im Funkloch
# gestartet), lautet das Praefix "Z<laufzeit>:<start_kennung>" und ts ist
# "__TS__" - die Sendeschleife rechnet die echte Zeit aus, sobald die Uhr
# stimmt (jetzt - (laufzeit_jetzt - laufzeit_scan)).
scan_einreihen() {
  code_roh="$1"; epoch="$2"
  code="$(json_escape "$code_roh")"
  box="$(json_escape "$BOX_ID")"
  if uhr_gueltig; then
    praefix="$epoch"
    ts="$(jetzt_iso)"
  else
    praefix="Z$(laufzeit_s):$(start_kennung)"
    ts="__TS__"
  fi
  printf '%s {"box":"%s","events":[{"typ":"scan","code":"%s","ts":"%s"}]}\n' \
    "$praefix" "$box" "$code" "$ts" >> "$QUEUE_DATEI"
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
      if ! uhr_gueltig; then
        # Uhr noch nicht gestellt: Scan wird erst spaeter verschickt ->
        # ruhiges Signal wie bei "kein Netz".
        zustand=ROT
      fi
      case "$zustand" in
        ROT|GELB_BLINKT)
          scan_einreihen "$code" 0
          ereignis_melden OFFLINE
          ;;
        *)
          scan_einreihen "$code" "$(jetzt_s)"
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
  naechste_pruefung=0
  naechster_versuch=0
  antwort_datei="${QUEUE_DATEI}.antwort.$$"
  led_zustand_setzen ROT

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
    jetzt="$(jetzt_s)"

    # Status-Abfrage alle STATUS_INTERVALL_S, unabhaengig von der
    # Warteschlange (sonst wechselt die LED bei leerer Warteschlange nie von
    # ROT auf GELB). GET liefert {"angemeldet":true|false}; jede HTTP-Antwort
    # (auch 401/405 eines aelteren Servers) zaehlt als "Server erreicht".
    if [ "$jetzt" -ge "$naechste_pruefung" ]; then
      rm -f "$status_datei"
      status_code="$(curl -s -m 5 -o "$status_datei" -w '%{http_code}' \
          -H "Authorization: Bearer $INGEST_TOKEN" \
          "${INGEST_URL}?box=${BOX_ID}" 2>/dev/null || true)"
      case "$status_code" in
        ''|000)
          led_offline_zustand_anwenden
          ;;
        *)
          jemals_verbunden=1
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

      while IFS= read -r zeile; do
        [ -n "$zeile" ] || continue
        case "$zeile" in
          '{'*) epoch=0; nutzlast="$zeile" ;;
          Z*)
            # Scan ohne gestellte Uhr (siehe scan_einreihen)
            kopf="${zeile%% *}"; nutzlast="${zeile#* }"
            scan_laufzeit="${kopf#Z}"; scan_laufzeit="${scan_laufzeit%%:*}"
            scan_start="${kopf#*:}"
            if [ "$scan_start" != "$(start_kennung)" ]; then
              # Box wurde seitdem neu gestartet -> Zeit nicht mehr bestimmbar.
              echo "Scan ohne Uhrzeit (Neustart dazwischen), zurueckgelegt in $UNBEKANNTE_ZEIT_DATEI: $nutzlast" >&2
              printf '%s\n' "$nutzlast" >> "$UNBEKANNTE_ZEIT_DATEI"
              continue
            fi
            if ! uhr_gueltig; then
              # Uhr noch nicht gestellt -> unveraendert zurueck, spaeter erneut.
              printf '%s\n' "$zeile" >> "$QUEUE_DATEI"
              fehlgeschlagen=1
              continue
            fi
            scan_epoch=$(( $(jetzt_s) - ( $(laufzeit_s) - scan_laufzeit ) ))
            nutzlast="$(printf '%s' "$nutzlast" | sed "s/__TS__/$(epoch_iso "$scan_epoch")/")"
            epoch=0
            ;;
          *) epoch="${zeile%% *}"; nutzlast="${zeile#* }" ;;
        esac
        frisch=0
        if [ "$epoch" -gt 0 ] 2>/dev/null && [ $(( $(jetzt_s) - epoch )) -le "$FRISCH_S" ]; then
          frisch=1
        fi
        case "$nutzlast" in
          *'"code":"P-'*) art=login ;;
          *) art=kiste ;;
        esac

        rm -f "$antwort_datei"
        antwort_code="$(curl -sS -m 10 -o "$antwort_datei" -w '%{http_code}' -X POST "$INGEST_URL" \
            -H "Content-Type: application/json" \
            -H "Authorization: Bearer $INGEST_TOKEN" \
            -d "$nutzlast" 2>/dev/null || true)"
        antwort="$(cat "$antwort_datei" 2>/dev/null || true)"
        grund="$(printf '%s' "$antwort" | sed -n 's/.*"grund":"\([a-z_]*\)".*/\1/p')"

        case "$antwort_code" in
          2??)
            jemals_verbunden=1
            # Server gerade erreicht -> Status-Abfrage kann warten.
            naechste_pruefung=$(( $(jetzt_s) + STATUS_INTERVALL_S ))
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
      rm -f "$abholung" "$antwort_datei"
      if [ "$fehlgeschlagen" = "1" ]; then
        naechster_versuch=$(( $(jetzt_s) + RETRY_INTERVALL_S ))
      fi
    fi

    usleep 200000
  done
}

sende_schleife &
SENDE_PID=$!
led_schleife &
LED_PID=$!
# Beim Beenden: Kindprozesse stoppen und den Piepser sicher ausschalten
# (sonst piept er weiter, falls led_schleife mitten in einem Ton beendet
# wurde). Rot an = "Agent laeuft nicht".
aufraeumen() {
  kill "$SENDE_PID" "$LED_PID" 2>/dev/null || true
  led_farbe 1 0 0
}
trap 'aufraeumen; exit 0' INT TERM
trap 'aufraeumen' EXIT

lese_schleife
