# Vertrieb – Vermieter, Standmieten und Aufbau-Hinweise

Stand 22.12.2026. Ablöse der händisch gepflegten Excel „Mietpreise und Fälligkeiten 2026“
(Blätter Standmiete, Aufbau Infos, Erstöffnung; 92 Stände). Noch **nichts gebaut**.

Nutzer-Entscheidungen 22.12.2026:
- Spalte ohne Überschrift („Sohling“, „Reitz“) = **Region**. Leer = keine Region.
- Spalte „Email Mietrechnung“ = vermutlich **Datum des Rechnungsempfangs**.
- Vermieter, Miete und IBAN sehen und bearbeiten auch die **Vertriebsleitung** (dazu Büro und Geschäftsführung).
- Fälligkeiten als **Liste in Spargar**, keine Mail- oder Telegram-Erinnerung.
- **Kein Import** der Excel, die Daten werden von Hand eingepflegt.

Baureihenfolge = Pakete unten. Jedes Paket hat einen eigenen Branch, Merge erst nach „kann auf main“, die Migration
vorab allein auf main.

## Was es schon gibt (bleibt)

| Excel | Spargar |
|---|---|
| Erstöffnung / Verkaufsschluss | `vt_stand_saison` (Eröffnung, Schluss) |
| Aufstelldatum | `vt_huette_einsatz` Aufbau/Abbau mit Datum, Foto, erledigt |
| „Bescheid“ (Datum) | `vt_huette_einsatz.vermieter_informiert_am/_von` – es fehlt nur der Kanal |

Die Excel-Freitexte („Extra Info“, „Aufbau Info“) wiederholen immer dieselben Angaben. Sie werden zu **festen
Feldern**, damit sie zur richtigen Zeit an der richtigen Stelle erscheinen (Paket 4).

## Paket 1 – Datenmodell (Migration)

**`vt_vermieter`** – ein Vermieter kann mehrere Stände haben (z. B. Center-Betreiber)
- Firma, Ansprechpartner, Telefon, Mobil, E-Mail, Postanschrift, Notiz, aktiv
- Kontoinhaber, IBAN (Prüfziffer wird geprüft), BIC optional. Nur nötig bei Überweisung ohne Rechnung.

**`vt_stand`** (neue Spalten)
- `vermieter_id`, `region` (frei, z. B. „Sohling“; leer erlaubt, Filter in der Stände-Liste)
- **Kontakt vor Ort**, falls nicht der Vermieter: Name, Funktion (Hausmeister, Marktleiter …), Telefon
- **Aufbau-Hinweise:**
  - `aufbau_vorlauf_tage`: wie viele Tage vorher Bescheid geben; leer = nicht nötig
  - `aufbau_kanal`: Telefon / E-Mail / WhatsApp
  - `aufbau_an`: Vermieter oder Kontakt vor Ort
  - `aufbau_gesperrt`: Wochentage, an denen nicht aufgebaut werden darf („NICHT FREITAG“, „nur Sonntag morgens“)
  - `aufbau_vorbereitung`: Liste, z. B. „Dixi buchen“, „Blumenkübel weg“, „Fläche absperren lassen“
  - `lage`: Text, z. B. „rechts neben den Tesla-Ladesäulen“
  - `aufbau_hinweis`: übriger Freitext

**`vt_stand_miete`** – Vereinbarung je Stand und Saison (unique Stand + Saison)
- `betrag`, `einheit` (Saison / Monat / Woche / Verkaufstag), `zusatzkosten` (Text, z. B. „Toilette 280 €“),
  `kaution`
- `zahlungsart`: Überweisung · Rechnung · SEPA-Lastschrift · bar · Vorauszahlung · Ware/Gutscheine
  (die 19 Excel-Schreibweisen lassen sich darauf abbilden)
- `bar_rhythmus` (einmalig / wöchentlich / monatlich), `verwendungszweck`
- `gegenleistung_ware` (Text: „20 Tüten Spargel + 1 Schale Erdbeeren für Mitarbeiter“)
- `vertrag_status` (offen / angefragt / zugesagt / bestätigt / abgesagt), `vertrag_am`, `vertrag_kanal`,
  `vertrag_von` (wer im Betrieb), `dauervertrag` (bool)
- `rechnung_erhalten_am`, `notiz`

**`vt_stand_miete_rate`** – eine oder mehrere Fälligkeiten je Vereinbarung
- `faellig_am`, `betrag`, `bezahlt_am`, `bezahlt_von`, `notiz`

**`vt_huette_einsatz`**: neue Spalte `vermieter_informiert_kanal`.

**Rechte**
- Neues Recht **`vertrieb.mieten`** (L/S, sensibel) im Rechtekatalog. Der Nutzer vergibt es an Admin,
  Geschäftsführung, Büro und Vertriebsleitung. Es schützt Vermieter, IBAN, Miete und Raten.
- Die **Aufbau-Hinweise und den Kontakt vor Ort** sieht, wer `vertrieb.huetten:L` hat. Das Hütten-Team braucht sie
  zum Bescheidgeben, aber nicht Miete und IBAN. Sie liegen deshalb am Stand, nicht beim Vermieter.
- Abnahme wie gewohnt mit der Rechte-Matrix: anon, ohne Profil, inaktiv und jede Rolle.

## Paket 2 – Stand-Seite „Vermieter & Miete“

- Am Stand ein Reiter **Vermieter & Miete** (nur mit `vertrieb.mieten`): Vermieter wählen oder neu anlegen,
  Vereinbarung der Saison, Raten mit „bezahlt“-Haken.
- **„Wie Vorjahr übernehmen“**: kopiert die Vereinbarung samt Raten ins neue Jahr. Die Daten werden um ein Jahr
  verschoben, Status und Bezahlt-Angaben werden geleert.
- Reiter **Aufbau** (mit `vertrieb.huetten:L` lesen): Kontakt vor Ort, Vorlauf, Kanal, gesperrte Tage,
  Vorbereitung, Lage.
- Eigene Seite **Vermieter** (Liste mit Suche, je Vermieter seine Stände).
- Stände-Liste: Filter **Region**.

## Paket 3 – Liste „Standmieten“ (`/vertrieb/mieten`)

- Saisonübersicht je Stand in ruhiger Liste: Vermieter · Miete (Betrag/Einheit) · Zahlungsart · Vertrag
  (Status + Datum) · nächste Fälligkeit · bezahlt · Rechnung erhalten.
- Oben: **„Fällig“** mit Ampel (überfällig / diese Woche / später) und **„Vertrag offen“** (Stände mit Eröffnung in
  der Saison ohne Zusage).
- Barzahler mit Rhythmus erscheinen als Erinnerung („1. des Monats bar im Markt“), solange der Stand geöffnet ist.
- Summen: Miete der Saison gesamt, bezahlt, offen. Ware/Gutscheine nur als Text, nicht in der Summe.
- Druck- und Excel-Ausgabe (das Muster gibt es im Vertrieb schon).

## Paket 4 – Aufbau-Hinweise in der Hütten-Planung

- Beim geplanten Aufbau steht: **„Bescheid bis 17.03. – telefonisch an Hausmeister K., Tel. …“**, berechnet aus
  Aufbaudatum minus Vorlauf. Die Vorbereitungs-Punkte erscheinen als Checkliste.
- **Warnung**, wenn das Aufbaudatum auf einen gesperrten Wochentag fällt oder die Bescheid-Frist schon vorbei ist.
- Der Haken „Vermieter informiert“ fragt den Kanal ab (Telefon / E-Mail / WhatsApp). Damit ersetzt er die
  Excel-Spalte „Bescheid“.
- Aufbau-Übersicht: eigene Spalte **„Bescheid fällig“** mit Ampel.

## Abgrenzung

- **DMS:** Mietrechnungen kommen dort als Eingangsrechnungen an und werden im DMS-Zahllauf bezahlt. Das bleibt
  unverändert, ohne automatischen Abgleich (getrennte Supabase-Projekte). „Bezahlt am“ wird in Spargar von Hand
  gesetzt.
- Keine Erinnerungs-Mails oder Telegram-Nachrichten (Nutzer-Entscheidung).
- Kein Excel-Import (Nutzer-Entscheidung).

## Offen

- [ANNAHME] „Email Mietrechnung“ = Datum des Rechnungsempfangs. Im Feld `rechnung_erhalten_am` abgebildet; bei
  Bedarf umbenennen.
- Rollenname „Vertriebsleitung“: Das Recht wird im Rollen-Editor vergeben. Ob die Rolle schon so heißt, prüft der
  Nutzer.
