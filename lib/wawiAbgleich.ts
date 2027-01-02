// Stand-Abgleich mit der Warenwirtschaft (Migration 2027-01-02b,
// docs/verkaufssteuerung-plan.md). Reine Rechenlogik für die Seite
// Vertrieb → WaWi: Zuordnungsvorschlag und Abweichungen.
//
// Führung (Nutzer 2027-01-02): Nummer/Name an der Kasse, Preisgruppe,
// Sortiment führt die WaWi; Koordinaten und Öffnungszeiten führt spargar26.
// Abweichungen werden nur angezeigt - korrigiert wird von Hand.

import type { VtStand, VtStandZeit } from "./types";

export interface WawiStand {
  wawi_id: number;
  nr: number;
  name: string;
  status: string | null;
  lat: number | null;
  lng: number | null;
  adresse: { street?: string; house_no?: string; zip?: string; city?: string } | null;
  oeffnung: Record<string, unknown> | null;
  preisgruppe: string | null;
  sortiment: string | null;
  erstmals_am: string;
  zuletzt_am: string;
}

export interface WawiLauf {
  id: number;
  zeit: string;
  ok: boolean;
  anzahl: number;
  meldung: string | null;
}

// Ab dieser Entfernung gilt die Lage als abweichend.
export const LAGE_GRENZE_M = 200;
// Bis zu dieser Entfernung zählt die Lage beim Vorschlag als Treffer.
const VORSCHLAG_NAH_M = 300;

export const WOCHENTAG_KURZ = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const WAWI_TAGE: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

export function distanzM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function nameTrifft(a: string, b: string): boolean {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  return x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
}

function abstand(s: Pick<VtStand, "lat" | "lng">, w: Pick<WawiStand, "lat" | "lng">): number | null {
  if (s.lat == null || s.lng == null || w.lat == null || w.lng == null) return null;
  return distanzM({ lat: s.lat, lng: s.lng }, { lat: w.lat, lng: w.lng });
}

// "08:00:00" / "8:00" -> "08:00"
function hhmm(t: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t.trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : t.trim();
}

export type Spanne = { von: string; bis: string } | null;

// WaWi: {mon: ["08:00","18:00",true], ...}. Drittes Feld = Tag aktiv
// (fehlt es, gilt der Tag als offen - so macht es auch die WaWi-Oberfläche).
// Fehlender Tag oder false = geschlossen.
export function oeffnungWawi(o: WawiStand["oeffnung"]): Map<number, Spanne> {
  const m = new Map<number, Spanne>();
  for (let t = 1; t <= 7; t++) m.set(t, null);
  if (!o || typeof o !== "object") return m;
  for (const [k, v] of Object.entries(o)) {
    const tag = WAWI_TAGE[k];
    if (!tag || !Array.isArray(v) || typeof v[0] !== "string" || typeof v[1] !== "string") continue;
    if (v.length >= 3 && v[2] === false) continue;
    m.set(tag, { von: hhmm(v[0]), bis: hhmm(v[1]) });
  }
  return m;
}

// spargar26: je Wochentag VM/NM -> eine Spanne frühestes von bis spätestes bis.
export function oeffnungApp(zeiten: Pick<VtStandZeit, "wochentag" | "von" | "bis">[]): Map<number, Spanne> {
  const m = new Map<number, Spanne>();
  for (let t = 1; t <= 7; t++) {
    const z = zeiten.filter((x) => x.wochentag === t);
    if (!z.length) {
      m.set(t, null);
      continue;
    }
    const von = z.map((x) => hhmm(x.von)).sort()[0];
    const bis = z.map((x) => hhmm(x.bis)).sort().at(-1)!;
    m.set(t, { von, bis });
  }
  return m;
}

function spanneText(s: Spanne): string {
  return s ? `${s.von}–${s.bis}` : "zu";
}

export function adresseText(a: WawiStand["adresse"]): string {
  if (!a) return "";
  const strasse = [a.street, a.house_no].filter(Boolean).join(" ");
  const ort = [a.zip, a.city].filter(Boolean).join(" ");
  return [strasse, ort].filter(Boolean).join(", ");
}

// Abweichungen zwischen einem zugeordneten Stand und seinem WaWi-Standort.
export function unterschiede(
  s: Pick<VtStand, "name" | "lat" | "lng">,
  zeiten: Pick<VtStandZeit, "wochentag" | "von" | "bis">[],
  w: WawiStand
): string[] {
  const u: string[] = [];
  if (!nameTrifft(s.name, w.name)) u.push(`Name: „${s.name}“ / WaWi „${w.name}“`);
  const d = abstand(s, w);
  if (d === null) {
    if (s.lat == null && w.lat != null) u.push("Lage: nur in der WaWi eingetragen");
    else if (s.lat != null && w.lat == null) u.push("Lage: fehlt in der WaWi");
  } else if (d > LAGE_GRENZE_M) {
    u.push(`Lage: ${d >= 10000 ? `${Math.round(d / 1000)} km` : `${Math.round(d)} m`} auseinander`);
  }
  const app = oeffnungApp(zeiten);
  const ww = oeffnungWawi(w.oeffnung);
  // Ohne gepflegte Zeiten auf einer Seite kein Tagesvergleich (sonst 7 Meldungen)
  const appLeer = [...app.values()].every((x) => x === null);
  const wawiLeer = [...ww.values()].every((x) => x === null);
  if (appLeer && !wawiLeer) u.push("Öffnungszeiten: in spargar26 nicht gepflegt");
  else if (!appLeer && wawiLeer) u.push("Öffnungszeiten: in der WaWi nicht gepflegt");
  else if (!appLeer) {
    for (let t = 1; t <= 7; t++) {
      const a = app.get(t) ?? null;
      const b = ww.get(t) ?? null;
      if (spanneText(a) !== spanneText(b)) u.push(`${WOCHENTAG_KURZ[t]}: ${spanneText(a)} / WaWi ${spanneText(b)}`);
    }
  }
  return u;
}

export interface Vorschlag {
  wawi: WawiStand;
  grund: string;
  sicher: boolean;
}

// Zuordnungsvorschlag für einen noch nicht zugeordneten Stand. "sicher" =
// zwei Merkmale treffen (Nummer, Name, Lage) und es gibt genau einen solchen
// Kandidaten - die nur darf "alle sicheren übernehmen".
export function vorschlag(
  s: Pick<VtStand, "nummer" | "name" | "lat" | "lng">,
  frei: WawiStand[]
): Vorschlag | null {
  const bewertet = frei
    .map((w) => {
      const gruende: string[] = [];
      if (w.nr === s.nummer) gruende.push("gleiche Nummer");
      if (nameTrifft(s.name, w.name)) gruende.push("Name");
      const d = abstand(s, w);
      if (d !== null && d <= VORSCHLAG_NAH_M) gruende.push(`${Math.round(d)} m entfernt`);
      return { w, gruende };
    })
    .filter((x) => x.gruende.length > 0)
    .sort((a, b) => b.gruende.length - a.gruende.length);
  if (!bewertet.length) return null;
  const beste = bewertet[0];
  const gleichGut = bewertet.filter((x) => x.gruende.length === beste.gruende.length);
  if (gleichGut.length > 1) return null;
  // Nur die Nummer allein ist zu schwach (Nummern wurden unabhängig vergeben)
  if (beste.gruende.length === 1 && beste.gruende[0] === "gleiche Nummer") return null;
  return { wawi: beste.w, grund: beste.gruende.join(", "), sicher: beste.gruende.length >= 2 };
}
