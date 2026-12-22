// Standmieten (docs/standmieten-plan.md): Auswahllisten, Texte und IBAN-Prüfung.
// Die Datenbank prüft dieselben Werte (migration_2026-12-22_standmieten.sql).
import type { VtKanal, VtMieteEinheit, VtStandMiete, VtVermieter, VtVertragStatus, VtZahlungsart } from "@/lib/types";
import { formatEuro } from "@/lib/format";

export const KANAELE: { wert: VtKanal; label: string }[] = [
  { wert: "telefon", label: "Telefon" },
  { wert: "whatsapp", label: "WhatsApp" },
  { wert: "email", label: "E-Mail" },
  { wert: "persoenlich", label: "persönlich" },
];
export const VERTRAG_KANAELE: { wert: VtKanal | "post"; label: string }[] = [...KANAELE, { wert: "post", label: "Post" }];

export const EINHEITEN: { wert: VtMieteEinheit; label: string; kurz: string }[] = [
  { wert: "saison", label: "je Saison", kurz: "Saison" },
  { wert: "monat", label: "je Monat", kurz: "Monat" },
  { wert: "woche", label: "je Woche", kurz: "Woche" },
  { wert: "verkaufstag", label: "je Verkaufstag", kurz: "Tag" },
];

export const ZAHLUNGSARTEN: { wert: VtZahlungsart; label: string }[] = [
  { wert: "ueberweisung", label: "Überweisung" },
  { wert: "rechnung", label: "auf Rechnung" },
  { wert: "lastschrift", label: "Lastschrift" },
  { wert: "bar", label: "bar" },
  { wert: "vorauszahlung", label: "Vorauszahlung" },
  { wert: "ware", label: "in Ware" },
];

export const BAR_RHYTHMEN = [
  { wert: "einmalig", label: "einmalig" },
  { wert: "woechentlich", label: "wöchentlich" },
  { wert: "monatlich", label: "monatlich" },
] as const;

export const VERTRAG_STATUS: { wert: VtVertragStatus; label: string }[] = [
  { wert: "offen", label: "offen" },
  { wert: "angefragt", label: "angefragt" },
  { wert: "zugesagt", label: "mündlich zugesagt" },
  { wert: "bestaetigt", label: "schriftlich bestätigt" },
  { wert: "abgesagt", label: "abgesagt" },
];

export function labelVon<T extends string>(liste: readonly { wert: T; label: string }[], wert: T | null | undefined): string {
  return liste.find((x) => x.wert === wert)?.label ?? "";
}

export function vermieterName(v: Pick<VtVermieter, "firma" | "ansprechpartner"> | null | undefined): string {
  if (!v) return "";
  if (v.firma && v.ansprechpartner) return `${v.firma} (${v.ansprechpartner})`;
  return v.firma || v.ansprechpartner || "";
}

// "1.785,00 € je Saison" bzw. "in Ware"
export function mieteKurz(m: Pick<VtStandMiete, "betrag" | "einheit" | "zahlungsart"> | null | undefined): string {
  if (!m) return "";
  if (m.betrag == null) return m.zahlungsart === "ware" ? "in Ware" : "";
  const e = EINHEITEN.find((x) => x.wert === m.einheit);
  return `${formatEuro(m.betrag)} €${e ? ` ${e.label}` : ""}`;
}

export function ibanSauber(iban: string): string {
  return iban.replace(/\s+/g, "").toUpperCase();
}

// Prüfziffer nach ISO 13616 (mod 97) - wie vt_iban_gueltig() in der Datenbank
export function ibanGueltig(iban: string): boolean {
  const v = ibanSauber(iban);
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  const r = v.slice(4) + v.slice(0, 4);
  let rest = 0;
  for (const c of r) {
    const z = /[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c;
    rest = Number(String(rest) + z) % 97;
  }
  return rest === 1;
}

// In Vierergruppen zur Anzeige
export function ibanAnzeige(iban: string | null | undefined): string {
  return iban ? ibanSauber(iban).replace(/(.{4})/g, "$1 ").trim() : "";
}

export function telLink(nummer: string): string {
  return `tel:${nummer.replace(/[^0-9+]/g, "")}`;
}

// Link für den Kanal (WhatsApp über wa.me mit internationaler Nummer)
export function whatsappLink(nummer: string): string | null {
  let n = nummer.replace(/[^0-9+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  else if (n.startsWith("00")) n = n.slice(2);
  else if (n.startsWith("0")) n = "49" + n.slice(1);
  return n.length >= 8 ? `https://wa.me/${n}` : null;
}
