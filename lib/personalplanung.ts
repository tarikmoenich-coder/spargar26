// Gemeinsame Rechenregeln der Personalplanung (Nutzer-Vorgabe 2026-11-21):
// Soll je Herkunft, zugesagte Personen (Namen + Platzhalter, ohne Reserve),
// Führerschein-Quote und Anwesenheitszeitraum für den Zeitstrahl. Von der
// Namensliste, der Soll-Übersicht und dem Zeitstrahl gemeinsam genutzt,
// damit alle drei exakt gleich zählen.
import { arbeitsendeAuto } from "@/lib/planungTermine";
import { normalisiereName } from "@/lib/personalAehnlich";
import type { EinsatzbereichSoll, PersonalKandidat } from "@/lib/types";

// Planungsjahr, das die Seite standardmäßig zeigt: ab September wird für die
// Folgesaison geplant (gleiche Regel wie beim Nachtragen der Migration).
export function standardPlanungsJahr(heute = new Date()): number {
  return heute.getMonth() >= 8 ? heute.getFullYear() + 1 : heute.getFullYear();
}

// Zählt für Soll/Ist, Zeitstrahl und Bettenplanung: geplant oder schon auf
// der Anreiseliste, nicht storniert, nicht Reserve.
export function istZugesagt(k: PersonalKandidat): boolean {
  return (
    (k.status === "geplant" || k.status === "anreiseliste") && !k.reserve
  );
}

// Aktive Planung: hält die Personalnummer und kann doppelt sein - nicht
// storniert und nicht abgelehnt (Migration 2026-12-14; gleiche Regel wie der
// eindeutige Index personal_kandidaten_personal_nr_aktiv_key).
export function istAktivePlanung(k: Pick<PersonalKandidat, "status">): boolean {
  return k.status !== "storniert" && k.status !== "abgelehnt";
}

// Hinweis "voll" (Nutzer-Vorgabe 2026-12-14, vereinfacht 2026-12-14b):
// kommen `anzahl` weitere zugesagte Personen/Platzhalter dazu, wird das Soll
// überschritten? Geprüft werden das Soll des Einsatzbereichs (über alle
// Herkünfte, falls > 0 gesetzt) UND das Herkunft-Soll (falls > 0); sind
// beide voll, nennt die Rückfrage beide. Ohne Soll kein Hinweis.
// Liefert die Rückfrage oder null.
export function vollHinweis(args: {
  kandidaten: PersonalKandidat[]; // Saison-Kandidaten
  sollBereich: EinsatzbereichSoll[];
  sollHerkunft: number;
  saisonJahr: number;
  herkunft: string | null;
  einsatzbereich: string | null;
  anzahl?: number;
}): string | null {
  const { kandidaten, sollBereich, sollHerkunft, saisonJahr, herkunft, einsatzbereich } = args;
  const anzahl = args.anzahl ?? 1;
  const zugesagt = kandidaten.filter((k) => k.saison_jahr === saisonJahr && istZugesagt(k));
  const volle: { was: string; ist: number; soll: number }[] = [];
  if (einsatzbereich) {
    const soll =
      sollBereich.find((s) => s.saison_jahr === saisonJahr && s.einsatzbereich === einsatzbereich)
        ?.soll_anzahl ?? 0;
    const ist = zugesagt.filter((k) => k.einsatzbereich === einsatzbereich).length;
    if (soll > 0 && ist + anzahl > soll) volle.push({ was: `Einsatzbereich ${einsatzbereich}`, ist, soll });
  }
  if (herkunft && sollHerkunft > 0) {
    const ist = zugesagt.filter((k) => k.herkunft === herkunft).length;
    if (ist + anzahl > sollHerkunft) volle.push({ was: `Herkunft ${herkunft}`, ist, soll: sollHerkunft });
  }
  if (volle.length === 0) return null;
  const teil = (v: { was: string; ist: number; soll: number }) =>
    anzahl === 1
      ? `${v.was} ist voll (Ist ${v.ist} von Soll ${v.soll})`
      : `${v.was}: mit ${anzahl} neuen wären es ${v.ist + anzahl} bei Soll ${v.soll}`;
  return `${volle.map(teil).join(".\n")}.\n${anzahl === 1 ? "Weiteren anlegen?" : "Trotzdem anlegen?"}`;
}

// Ist dieselbe Person in der Saison schon (aktiv) geplant? Gleiche
// Verknüpfung zum Personalstamm oder gleicher Name + Vorname (+ gleiches
// Geburtsdatum, sofern auf beiden Seiten bekannt).
export function schonGeplant(
  kandidaten: PersonalKandidat[],
  person: {
    saison_jahr: number;
    verknuepfter_employee_id: string | null;
    name: string;
    vorname: string;
    geburtsdatum: string | null;
  },
  ausserId: string | null = null
): PersonalKandidat | null {
  const n = normalisiereName(person.name);
  const v = normalisiereName(person.vorname);
  return (
    kandidaten.find((k) => {
      if (k.id === ausserId || k.platzhalter) return false;
      if (k.saison_jahr !== person.saison_jahr || !istAktivePlanung(k)) return false;
      if (
        person.verknuepfter_employee_id &&
        (k.verknuepfter_employee_id === person.verknuepfter_employee_id ||
          k.aktivierter_employee_id === person.verknuepfter_employee_id)
      ) {
        return true;
      }
      if (!n || !v) return false;
      if (normalisiereName(k.name ?? "") !== n || normalisiereName(k.vorname ?? "") !== v) {
        return false;
      }
      return !person.geburtsdatum || !k.geburtsdatum || person.geburtsdatum === k.geburtsdatum;
    }) ?? null
  );
}

export const KANDIDAT_STATUS_TEXT: Record<PersonalKandidat["status"], string> = {
  geplant: "geplant",
  anreiseliste: "auf der Anreiseliste",
  storniert: "storniert",
  abgelehnt: "abgelehnt",
};

// "Mit Führerschein B" = B oder höher (BE/C/CE setzen B voraus).
export function hatFuehrerscheinB(k: PersonalKandidat): boolean {
  return (k.fuehrerschein_kategorien ?? []).length > 0;
}

// Nutzer-Vorgabe: je Herkunft grob 20 % mit Führerschein B, also pro 5
// Personen einer - aufgerundet (lieber ein Fahrer mehr als einer zu wenig).
export const FUEHRERSCHEIN_ANTEIL = 0.2;
export function fuehrerscheinZiel(basis: number): number {
  return basis > 0 ? Math.ceil(basis * FUEHRERSCHEIN_ANTEIL - 1e-9) : 0;
}

// Anwesenheitszeitraum für den Zeitstrahl: ab geplanter Ankunft (sonst
// Arbeitsbeginn) bis Arbeitsende (sonst automatisch Beginn + 104 Tage).
export function anwesenheit(
  k: PersonalKandidat
): { von: string; bis: string } | null {
  const von = k.geplante_ankunft ?? k.arbeitsbeginn_datum;
  if (!von) return null;
  return { von, bis: k.arbeitsende_datum ?? arbeitsendeAuto(von) };
}

// Kategorische Farben (Referenzpalette der Diagramm-Richtlinie, feste
// Reihenfolge). Die Farbe hängt an der Herkunft (Position in der festen
// Herkünfte-Liste), nicht an der Anzahl - ab der 9. Herkunft grau.
export const HERKUNFT_FARBEN = [
  "#2a78d6",
  "#eb6834",
  "#1baf7a",
  "#eda100",
  "#e87ba4",
  "#008300",
  "#6250d6",
  "#e34948",
];
export const FARBE_WEITERE = "#8a8984";

export function herkunftFarbe(herkunftListe: string[], herkunft: string | null) {
  const i = herkunft ? herkunftListe.indexOf(herkunft) : -1;
  return i >= 0 && i < HERKUNFT_FARBEN.length ? HERKUNFT_FARBEN[i] : FARBE_WEITERE;
}

// Anzeigename einer Zeile - Platzhalter heißen "N.N.".
export function kandidatAnzeige(k: PersonalKandidat): string {
  if (k.platzhalter) return "N.N. (Platzhalter)";
  return `${k.name ?? ""}, ${k.vorname ?? ""}`;
}

// Farbe eines Einsatzbereichs (einsatzbereiche.farbe, in den Einstellungen
// änderbar) - ohne Bereich bzw. ohne Farbe grau.
export function bereichFarbe(
  bereiche: { wert: string; farbe: string | null }[],
  wert: string | null
): string {
  if (!wert) return FARBE_WEITERE;
  return bereiche.find((b) => b.wert === wert)?.farbe || FARBE_WEITERE;
}
