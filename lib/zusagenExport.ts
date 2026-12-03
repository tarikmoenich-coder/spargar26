// Excel-Liste der zugesagten Personen eines Vermittlers (Herkunft) zum
// Verschicken an den Vermittler (Nutzer 2026-12-03). Bewusst nur, was der
// Vermittler wissen muss: keine Personalnummer, kein Lohn, keine Notizen,
// keine Leistungsdaten / Schwarze Liste, keine Firma.
//
// "Zugesagt" wie überall (istZugesagt): geplant oder schon auf der
// Anreiseliste, ohne Reserve. Platzhalter haben keinen Namen - sie stehen
// nur als Anzahl im Kopf ("noch N Plätze ohne Namen").

import * as XLSX from "xlsx";
import { formatDatumDE } from "@/lib/format";
import { istZugesagt } from "@/lib/personalplanung";
import type { PersonalKandidat } from "@/lib/types";

export function zusagenFuerHerkunft(kandidaten: PersonalKandidat[], herkunft: string, saisonJahr: number) {
  const zu = kandidaten.filter((k) => k.saison_jahr === saisonJahr && k.herkunft === herkunft && istZugesagt(k));
  const benannt = zu
    .filter((k) => !k.platzhalter)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "de") || (a.vorname ?? "").localeCompare(b.vorname ?? "", "de"));
  return { benannt, platzhalter: zu.length - benannt.length };
}

export function zusagenExportieren(kandidaten: PersonalKandidat[], herkunft: string, saisonJahr: number): number {
  const { benannt, platzhalter } = zusagenFuerHerkunft(kandidaten, herkunft, saisonJahr);
  const d = (iso: string | null) => (iso ? formatDatumDE(iso) : "");
  const daten: (string | number)[][] = [
    [`Zusagen Saison ${saisonJahr} – ${herkunft}`],
    [`Stand: ${formatDatumDE(new Date().toLocaleDateString("sv-SE"))} · ${benannt.length} Person(en) mit Namen`],
  ];
  if (platzhalter > 0) daten.push([`Zusätzlich noch ${platzhalter} zugesagte(r) Platz/Plätze ohne Namen – bitte Namen nachreichen.`]);
  daten.push([]);
  daten.push(["Nr.", "Name", "Vorname", "Geburtsdatum", "Nationalität", "Geplante Ankunft", "Arbeitsbeginn", "Arbeitsende", "Führerschein"]);
  benannt.forEach((k, i) =>
    daten.push([
      i + 1,
      k.name ?? "",
      k.vorname ?? "",
      d(k.geburtsdatum),
      k.nationalitaet ?? "",
      d(k.geplante_ankunft),
      d(k.arbeitsbeginn_datum),
      d(k.arbeitsende_datum),
      (k.fuehrerschein_kategorien ?? []).join(", "),
    ])
  );
  const blatt = XLSX.utils.aoa_to_sheet(daten);
  blatt["!cols"] = [{ wch: 5 }, { wch: 22 }, { wch: 20 }, { wch: 13 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 12 }];
  const mappe = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(mappe, blatt, "Zusagen");
  const dateiName = herkunft.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  XLSX.writeFile(mappe, `Zusagen-${dateiName}-${saisonJahr}.xlsx`);
  return benannt.length;
}
