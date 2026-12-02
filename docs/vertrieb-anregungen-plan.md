# Vertrieb – Anregungen aus der Vorstellung (2026-12-02)

Vom Nutzer am 2026-12-02 so übernommen ("kannst du alles so übernehmen").
Baureihenfolge = Pakete unten; jedes Paket eigener Branch, Merge erst nach
"kann auf main", Migrationen vorab allein auf main.

## Paket 1 – Fehler + Kleinigkeiten (ohne Migration)

1. **Wochenplan "Niemand gefunden"** (Fehler): Kandidaten kommen nur aus
   `vt_verkaeufer_saison` des Jahres der angezeigten Woche. In der Vorstellung
   war Dezember 2026 offen, geplant ist 2027 → leere Liste ohne Hinweis.
   - Hinweis "Für Saison X sind keine Verkäufer eingeplant" + Sprung zur
     ersten Saisonwoche der Planungssaison.
   - Außerhalb der Saison startet der Wochenplan in der Planungssaison.
2. **Vertretung suchen wie im Grundplan**: Führerschein, max. Halbtage je
   Woche, Ja/?/Nein-Status ergänzen.
3. **Stände-Liste**: Spalte "geöffnet" (ab–bis aus `vt_stand_saison`,
   fehlendes Datum markiert).
4. **Wochenzettel je Verkäufer**: je Person und Woche, großzügig 1 DIN-A4:
   Tag, Stand + Adresse, Zeiten, Tour, Abfahrt, Kennzeichen, Fahrer,
   Kollegen.

## Paket 2 – Vertretung für einen Zeitraum (ohne Migration)

- "Vertretung regeln" aus Fehlzeit und Wochenplan: alle Felder der Person
  im Zeitraum, ein Vertreter für alles oder je Zeile, Konflikte je Tag,
  "automatisch vorschlagen". Schreibt `vt_tag_aenderung`, Grundplan bleibt.
- Fehlzeit verlängern → bestehende Vertretung fortschreiben (Konflikte
  markiert). Fehlzeit verkürzen → Vertretungen ab Tag entfernen (Rückfrage).

## Paket 3 – Grundplan "gültig ab" + "Ab Datum umbesetzen" (Migration)

- `vt_grundplan` ist heute je Saison ohne Datum; Umbesetzen würde
  Vergangenheit rückwirkend ändern → Versionierung mit gültig ab.
- Umbesetzen ab Datum (Rest der Saison, Kündigung, Wechsel), Person
  "ausgeschieden ab" → kein Kandidat mehr.

## Paket 4 – Telefonnummern (Migration)

- `telefon_privat` der Verkäufer in Grundplan/Wochenplan sichtbar.
- `firmenhandy.stand_id`: Firmenhandy einem Stand zuordnen; Spalte
  "Telefon" in der Stände-Liste (tel:-Link).
- Eigenes Nextcloud-Adressbuch "Vertrieb" (Stände + private Nummern der
  Verkäufer) nur für Vertriebs-/Logistik-Handys; private Nummern NICHT ins
  allgemeine Firmenhandy-Adressbuch.

## Paket 5 – Straßenrouten (Server)

- OSRM mit OpenStreetMap (Hessen) selbst auf dem Hetzner-Server.
- Touren ab Hof (Koordinaten der Traccar-Geofence "Hof") als Straßenroute
  statt Luftlinie, mit Strecke und Fahrzeit.

## Paket 6 – Hütten Auf- und Abbau (Migration)

- Eigene Rolle/Account für den Logistik-Mitarbeiter.
- Wochenansicht Mo–So, Stände per Mehrfachauswahl am Handy auf Tage
  verteilen, Reihenfolge + Route ab Hof (Paket 5).
- Aufbau: Knopf "steht" + Pflichtfoto → Standbild auf der Karte, Datum am
  Stand. Abbau gleich, Foto freiwillig.
- Ansicht fürs Vertriebsteam (Vermieter informieren), gemeinsamer Stand.

## Paket 7 – Standkontrollen (Migration, später)

- Kontrollplan + Kontrolle wie Unterkunft, Mängel mit Foto.
- Prüfliste und Kontroll-Algorithmus legen Nutzer und Claude gemeinsam
  fest – eigenes Thema, erst danach bauen.
