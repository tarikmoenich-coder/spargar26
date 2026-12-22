// Excel-Ausgabe der Liste „Standmieten“ (Paket 3). Bewusst ohne IBAN:
// Die Datei wird eher weitergegeben, die Bankverbindung steht beim Vermieter.
import * as XLSX from "xlsx";
import { formatDatumDE } from "@/lib/format";
import { BAR_RHYTHMEN, EINHEITEN, VERTRAG_STATUS, ZAHLUNGSARTEN, labelVon, vermieterName } from "@/lib/standmieten";
import type { MietZeile } from "@/lib/standmietenListe";

export function standmietenExcel(zeilen: MietZeile[], jahr: number) {
  const kopf = [
    "Nr.", "Stand", "Region", "Vermieter", "Telefon", "Miete €", "je", "Kaution €", "Zusatzkosten", "Zahlung",
    "Verwendungszweck / Ware", "Vereinbarung", "am", "nächste Fälligkeit", "Betrag €", "Summe Saison €", "bezahlt €",
    "Rechnung erhalten", "Notiz",
  ];
  const daten: (string | number | null)[][] = [kopf];
  for (const z of zeilen) {
    const m = z.miete;
    daten.push([
      z.stand.nummer,
      z.stand.name,
      z.stand.region ?? "",
      vermieterName(z.vermieter),
      z.vermieter?.mobil || z.vermieter?.telefon || "",
      m?.betrag ?? null,
      m?.betrag != null ? EINHEITEN.find((e) => e.wert === m.einheit)?.kurz ?? "" : "",
      m?.kaution ?? null,
      m?.zusatzkosten ?? "",
      m ? [labelVon(ZAHLUNGSARTEN, m.zahlungsart), m.bar_rhythmus ? labelVon(BAR_RHYTHMEN, m.bar_rhythmus) : ""].filter(Boolean).join(", ") : "",
      m?.verwendungszweck || m?.gegenleistung_ware || "",
      m ? labelVon(VERTRAG_STATUS, m.vertrag_status) : "keine Angabe",
      m?.vertrag_am ? formatDatumDE(m.vertrag_am) : "",
      z.naechste ? formatDatumDE(z.naechste.faellig_am) : "",
      z.naechste?.betrag ?? null,
      z.soll,
      z.raten.length ? z.bezahlt : null,
      m?.rechnung_erhalten_am ? formatDatumDE(m.rechnung_erhalten_am) : z.rechnungFehlt ? "fehlt" : "",
      m?.notiz ?? "",
    ]);
  }
  const blatt = XLSX.utils.aoa_to_sheet(daten);
  blatt["!cols"] = kopf.map((k) => ({ wch: Math.max(8, Math.min(28, k.length + 2)) }));
  const mappe = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(mappe, blatt, `Standmieten ${jahr}`);
  XLSX.writeFile(mappe, `Standmieten-${jahr}.xlsx`);
}
