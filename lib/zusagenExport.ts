// Excel-Liste der zugesagten Personen eines Vermittlers (Herkunft) zum
// Verschicken an den Vermittler (Nutzer 2026-12-03). Bewusst nur, was der
// Vermittler wissen muss: keine Personalnummer, kein Lohn, keine Notizen,
// keine Leistungsdaten / Schwarze Liste, keine Firma.
//
// "Zugesagt" wie überall (istZugesagt): geplant oder schon auf der
// Anreiseliste, ohne Reserve. Platzhalter haben keinen Namen - sie stehen
// nur als Anzahl im Kopf ("noch N Plätze ohne Namen").
//
// Seit 2026-12-14 (Nutzer-Vorgabe) zusätzlich, damit der Vermittler weiß,
// was mit den übrigen Kandidaten ist: "Reserve (Nachrücker)" und "Nicht
// berücksichtigt" (Status abgelehnt; seit 2026-12-14 im Excel "Abgelehnt"
// genannt, Nutzer-Vorgabe) - gleiche Spalten, OHNE Ablehnungsgrund.
//
// Ebenfalls 2026-12-14: Spalte "Einsatzbereich" je Person und oben eine
// kleine Zusammenfassung der Zusagen je Einsatzbereich (Platzhalter zählen
// mit, Reserve/Abgelehnte nicht).
//
// Ebenfalls 2026-12-14: Neue Personen (noch nie hier, gleiche Regel wie das
// "neu" in der Personalplanung) bekommen im Namen den Zusatz "(neu)", die
// Zusammenfassung zählt sie je Einsatzbereich mit ("davon neu").

import * as XLSX from "xlsx";
import { formatDatumDE } from "@/lib/format";
import { istZugesagt } from "@/lib/personalplanung";
import type { PersonalKandidat } from "@/lib/types";

const nachName = (a: PersonalKandidat, b: PersonalKandidat) =>
  (a.name ?? "").localeCompare(b.name ?? "", "de") || (a.vorname ?? "").localeCompare(b.vorname ?? "", "de");

type IstNeu = (k: PersonalKandidat) => boolean;
const nieNeu: IstNeu = () => false;

export function zusagenFuerHerkunft(
  kandidaten: PersonalKandidat[],
  herkunft: string,
  saisonJahr: number,
  istNeu: IstNeu = nieNeu
) {
  const eigene = kandidaten.filter((k) => k.saison_jahr === saisonJahr && k.herkunft === herkunft);
  const zu = eigene.filter(istZugesagt);
  const benannt = zu.filter((k) => !k.platzhalter).sort(nachName);
  const reserve = eigene
    .filter((k) => (k.status === "geplant" || k.status === "anreiseliste") && k.reserve && !k.platzhalter)
    .sort(nachName);
  const abgelehnt = eigene.filter((k) => k.status === "abgelehnt" && !k.platzhalter).sort(nachName);
  // Zusagen je Einsatzbereich (inkl. Platzhalter) in fester Bereichs-Reihenfolge,
  // "ohne Einsatzbereich" zuletzt.
  const proBereich = new Map<string, { gesamt: number; ohneName: number; neu: number }>();
  for (const k of zu) {
    const b = k.einsatzbereich ?? "";
    const e = proBereich.get(b) ?? { gesamt: 0, ohneName: 0, neu: 0 };
    e.gesamt++;
    if (k.platzhalter) e.ohneName++;
    else if (istNeu(k)) e.neu++;
    proBereich.set(b, e);
  }
  return { benannt, platzhalter: zu.length - benannt.length, reserve, abgelehnt, proBereich };
}

// Liefert die Anzahl der Personen mit Namen in der Datei (alle Abschnitte);
// bei 0 wird keine Datei erzeugt.
// bereichReihenfolge: Einsatzbereiche in der Reihenfolge der Einstellungen.
export function zusagenExportieren(
  kandidaten: PersonalKandidat[],
  herkunft: string,
  saisonJahr: number,
  bereichReihenfolge: string[] = [],
  istNeu: IstNeu = nieNeu
): number {
  const { benannt, platzhalter, reserve, abgelehnt, proBereich } = zusagenFuerHerkunft(
    kandidaten,
    herkunft,
    saisonJahr,
    istNeu
  );
  const gesamt = benannt.length + reserve.length + abgelehnt.length;
  if (gesamt === 0) return 0;
  const d = (iso: string | null) => (iso ? formatDatumDE(iso) : "");
  const kopf = ["Nr.", "Name", "Vorname", "Geburtsdatum", "Nationalität", "Einsatzbereich", "Geplante Ankunft", "Arbeitsbeginn", "Arbeitsende", "Führerschein"];
  const zeile = (k: PersonalKandidat, i: number) => [
    i + 1,
    (k.name ?? "") + (istNeu(k) ? " (neu)" : ""),
    k.vorname ?? "",
    d(k.geburtsdatum),
    k.nationalitaet ?? "",
    k.einsatzbereich ?? "",
    d(k.geplante_ankunft),
    d(k.arbeitsbeginn_datum),
    d(k.arbeitsende_datum),
    (k.fuehrerschein_kategorien ?? []).join(", "),
  ];
  const daten: (string | number)[][] = [
    [`Zusagen Saison ${saisonJahr} – ${herkunft}`],
    [
      `Stand: ${formatDatumDE(new Date().toLocaleDateString("sv-SE"))} · ${benannt.length} zugesagt` +
        (reserve.length ? ` · ${reserve.length} Reserve` : "") +
        (abgelehnt.length ? ` · ${abgelehnt.length} abgelehnt` : ""),
    ],
  ];
  if (proBereich.size > 0) {
    const rang = (b: string) => {
      if (!b) return Number.MAX_SAFE_INTEGER;
      const i = bereichReihenfolge.indexOf(b);
      return i < 0 ? Number.MAX_SAFE_INTEGER - 1 : i;
    };
    const bereiche = [...proBereich.keys()].sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, "de"));
    daten.push([]);
    daten.push(["Zusagen je Einsatzbereich"]);
    daten.push(["", "Einsatzbereich", "Personen", "davon neu", "davon ohne Namen"]);
    let summe = 0;
    let summeOhne = 0;
    let summeNeu = 0;
    for (const b of bereiche) {
      const e = proBereich.get(b)!;
      summe += e.gesamt;
      summeOhne += e.ohneName;
      summeNeu += e.neu;
      daten.push(["", b || "ohne Einsatzbereich", e.gesamt, e.neu || "", e.ohneName || ""]);
    }
    daten.push(["", "Summe", summe, summeNeu || "", summeOhne || ""]);
  }
  if (platzhalter > 0) daten.push([`Zusätzlich noch ${platzhalter} zugesagte(r) Platz/Plätze ohne Namen – bitte Namen nachreichen.`]);
  const abschnitt = (titel: string, liste: PersonalKandidat[]) => {
    daten.push([]);
    daten.push([`${titel} (${liste.length})`]);
    daten.push(kopf);
    liste.forEach((k, i) => daten.push(zeile(k, i)));
  };
  abschnitt("Zugesagt", benannt);
  if (reserve.length > 0) abschnitt("Reserve (Nachrücker)", reserve);
  if (abgelehnt.length > 0) abschnitt("Abgelehnt", abgelehnt);
  const blatt = XLSX.utils.aoa_to_sheet(daten);
  blatt["!cols"] = [{ wch: 5 }, { wch: 22 }, { wch: 20 }, { wch: 13 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 12 }];
  const mappe = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(mappe, blatt, "Zusagen");
  const dateiName = herkunft.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  XLSX.writeFile(mappe, `Zusagen-${dateiName}-${saisonJahr}.xlsx`);
  return gesamt;
}
