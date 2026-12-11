// Rückweg einer Vertriebs-Tour prüfen (Vorschlag #22, Nutzer 2026-12-11).
//
// Vorgaben:
// - Rückweg = Hinfahrt genau rückwärts (Nutzer 2026-12-11: der Fahrer hält
//   in umgekehrter Reihenfolge bei jedem Stand der Hinfahrt). Die Hinfahrt
//   endet immer am Fahrer-Stand (fahrtFolge in lib/vertrieb.ts), der
//   Rückweg beginnt also dort: z. B. Liste A, B (Fahrer), C, D ->
//   Hinfahrt A → C → D → B, Rückweg B → D → C → A → Hof.
// - Abfahrt am Fahrer-Stand = dessen Schließzeit + Einladezeit
//   (vt_stand.ausladen_min, wie beim Hinweg).
// - Geprüft wird je Stand der ungünstigste Tag der Tagesart.
// - Warnungen: Abholung vor Schließzeit, lange Wartezeit, ein Stand schließt
//   früher als der Fahrer-Stand („letzter Stand macht zuerst zu“).
// „Nur Ware“-Stände sind zeitlich ein normaler Halt (Nutzer 2026-12-11: der
// Fahrer lädt leere Kisten und Restware ein) - gleiche Einladezeit und
// gleiche Prüfungen wie alle anderen Stände.
//
// Reine Funktion (keine Datenbank, kein React) - die Seite liefert die
// Fahrzeiten der Rückweg-Route (Abschnitt i = Halt i → Halt i+1, der letzte
// Abschnitt endet am Hof).

import type { VtStandZeit } from "@/lib/types";

export const WARTEZEIT_MAX_MIN = 30;

export interface RueckwegHalt {
  standId: number;
  fahrer: boolean;
  nurWare: boolean;
  // ungünstigster Tag (Wochentag 1-7), null = an keinem Tag geprüft
  tag: number | null;
  // alle geprüften Tage ergeben dasselbe -> Tag nicht nennen
  einheitlich: boolean;
  schliesst: string | null; // "HH:MM"
  abholung: string | null; // Ankunft des Autos ("HH:MM"); beim Fahrer-Stand = Abfahrt
  // Abholung - Schließzeit in Minuten (negativ = Auto kommt vor Schließzeit)
  differenzMin: number | null;
}

export interface RueckwegErgebnis {
  halte: RueckwegHalt[];
  hofAn: string | null; // späteste Rückkehr am Hof
  hofTag: number | null;
  hinweise: string[];
}

const zuMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
export const minZuZeit = (min: number) => {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
};

// Schließzeit eines Stands an einem Wochentag (späteste „bis“ aller Halbtage)
export function schliesstUm(zeiten: VtStandZeit[], standId: number, tag: number): number | null {
  const bis = zeiten.filter((z) => z.stand_id === standId && z.wochentag === tag).map((z) => zuMin(z.bis.slice(0, 5)));
  return bis.length ? Math.max(...bis) : null;
}

// Halte des Rückwegs: Fahrer-Stand, dann alle übrigen in umgekehrter
// Listen-Reihenfolge (= fahrtFolge rückwärts). eintraege in Listen-Reihenfolge.
export function rueckwegFolge<T extends { stand_id: number }>(eintraege: T[], fahrerId: number | null): T[] {
  const f = eintraege.find((e) => e.stand_id === fahrerId);
  if (fahrerId == null || !f) return [];
  return [f, ...eintraege.filter((e) => e.stand_id !== fahrerId).reverse()];
}

export function rueckwegPruefen(args: {
  // Hinweg-Reihenfolge
  eintraege: { stand_id: number; nur_ware: boolean }[];
  fahrerId: number | null;
  tage: number[];
  zeiten: VtStandZeit[];
  einladenMin: (standId: number) => number;
  // Fahrzeit je Abschnitt in Sekunden, null = keine Route
  abschnitteSek: number[] | null;
  standName: (standId: number) => string;
  tagKurz: (tag: number) => string;
}): RueckwegErgebnis {
  const { eintraege, fahrerId, tage, zeiten, einladenMin, abschnitteSek, standName, tagKurz } = args;
  const folge = rueckwegFolge(eintraege, fahrerId); // Fahrer zuerst
  if (fahrerId == null || folge.length === 0) return { halte: [], hofAn: null, hofTag: null, hinweise: [] };
  const hinweise: string[] = [];

  const route = abschnitteSek && abschnitteSek.length === folge.length ? abschnitteSek : null;

  // je Halt alle Tagesergebnisse sammeln
  type TagWert = { tag: number; schliesst: number; abholung: number | null; diff: number | null };
  const proHalt: TagWert[][] = folge.map(() => []);
  const hofJeTag: { tag: number; an: number }[] = [];
  const schliesstFrueher = new Map<number, number[]>(); // standId -> Tage

  for (const tag of tage) {
    const fZu = schliesstUm(zeiten, fahrerId, tag);
    if (fZu == null) continue; // Fahrer-Stand an dem Tag zu - eigener Hinweis auf der Seite
    let t = fZu + einladenMin(fahrerId);
    proHalt[0].push({ tag, schliesst: fZu, abholung: t, diff: null });
    folge.forEach((e, i) => {
      if (i === 0) return;
      if (route) t += route[i - 1] / 60;
      const zu = schliesstUm(zeiten, e.stand_id, tag);
      if (zu == null) return; // an dem Tag geschlossen - kein Halt
      if (zu < fZu) schliesstFrueher.set(e.stand_id, [...(schliesstFrueher.get(e.stand_id) ?? []), tag]);
      if (!route) {
        proHalt[i].push({ tag, schliesst: zu, abholung: null, diff: null });
        return;
      }
      const ankunft = t;
      proHalt[i].push({ tag, schliesst: zu, abholung: ankunft, diff: Math.round(ankunft - zu) });
      // kommt das Auto zu früh, wartet es bis zur Schließzeit
      t = Math.max(ankunft, zu) + einladenMin(e.stand_id);
    });
    if (route) hofJeTag.push({ tag, an: t + route[route.length - 1] / 60 });
  }

  // ungünstigster Tag: zu frühe Abholung schlägt Wartezeit
  const schwere = (w: TagWert) => (w.diff == null ? -1 : w.diff < 0 ? 100000 - w.diff : w.diff);
  const halte: RueckwegHalt[] = folge.map((e, i) => {
    const werte = proHalt[i];
    const fahrer = i === 0;
    const schlimmster = fahrer
      ? [...werte].sort((a, b) => a.schliesst - b.schliesst)[0] // Fahrer: früheste Abfahrt zeigen
      : [...werte].sort((a, b) => schwere(b) - schwere(a))[0];
    const einheitlich = werte.every((w) => w.schliesst === werte[0].schliesst && w.diff === werte[0].diff);
    return {
      standId: e.stand_id,
      fahrer,
      nurWare: e.nur_ware,
      tag: schlimmster?.tag ?? null,
      einheitlich,
      schliesst: schlimmster ? minZuZeit(schlimmster.schliesst) : null,
      abholung: schlimmster?.abholung != null ? minZuZeit(schlimmster.abholung) : null,
      differenzMin: schlimmster?.diff ?? null,
    };
  });

  // Warnungen über ALLE Tage (der angezeigte ungünstigste Tag deckt z. B. eine
  // lange Wartezeit an einem anderen Tag nicht ab)
  const tagListe = (w: TagWert[]) => (w.length < tage.length ? ` (${w.map((x) => tagKurz(x.tag)).join(", ")})` : "");
  const zuFrueh: string[] = [];
  const warten: string[] = [];
  folge.forEach((e, i) => {
    if (i === 0) return;
    const werte = proHalt[i].filter((w) => w.diff != null);
    const frueh = werte.filter((w) => w.diff! < 0);
    if (frueh.length) {
      const max = Math.max(...frueh.map((w) => -w.diff!));
      zuFrueh.push(`${standName(e.stand_id)}${tagListe(frueh)} bis ${max} min zu früh`);
    }
    const lang = werte.filter((w) => w.diff! > WARTEZEIT_MAX_MIN);
    if (lang.length) {
      const max = Math.max(...lang.map((w) => w.diff!));
      warten.push(`${standName(e.stand_id)}${tagListe(lang)} bis ${max} min`);
    }
  });
  if (zuFrueh.length) hinweise.push(`Abholung vor Schließzeit: ${zuFrueh.join("; ")} - der Stand müsste früher schließen.`);
  if (warten.length) hinweise.push(`Lange Wartezeit nach Schließung (über ${WARTEZEIT_MAX_MIN} min): ${warten.join("; ")}.`);
  if (schliesstFrueher.size)
    hinweise.push(
      `Schließt früher als der Fahrer-Stand: ${[...schliesstFrueher.entries()]
        .map(([id, t]) => `${standName(id)}${t.length < tage.length ? ` (${t.map(tagKurz).join(", ")})` : ""}`)
        .join(", ")} - der Fahrer-Stand sollte zuerst zumachen.`
    );

  const spaeteste = [...hofJeTag].sort((a, b) => b.an - a.an)[0];
  return {
    halte,
    hofAn: spaeteste ? minZuZeit(spaeteste.an) : null,
    hofTag: spaeteste && !hofJeTag.every((h) => Math.round(h.an) === Math.round(spaeteste.an)) ? spaeteste.tag : null,
    hinweise,
  };
}
