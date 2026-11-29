// Wetter & Frost (docs/wetter-konzept.md): gemeinsame Typen und Auswertung
// für /wetter und die Startseiten-Kachel. Quelle: DWD MOSMIX (wetter-poller).

import { getSupabaseClient } from "@/lib/supabase/client";

export type WetterStation = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  hoehe_m: number | null;
  ausgabe: string | null;
  geladen_am: string | null;
};

export type WetterStunde = {
  station_id: string;
  zeit: string;
  t2m: number | null;
  t5cm: number | null;
  td: number | null;
  regen_mm: number | null;
  regen_wahrsch: number | null;
  sonne_min: number | null;
  wolken_proz: number | null;
  wind_ms: number | null;
  // seit Migration 2026-11-29 (vorher undefined)
  boeen_ms?: number | null;
  wind_richtung?: number | null;
  ww?: number | null;
};

export type FeldWetter = {
  feld_id: number;
  bezeichnung: string;
  kultur: string | null;
  station_id: string | null;
  station_name: string | null;
  entfernung_km: number | null;
  lat: number | null;
  lng: number | null;
};

export type FrostStunde = {
  feld_id: number;
  bezeichnung: string;
  kultur: "erdbeeren" | "gruenspargel";
  zeit: string;
  t5cm: number;
  td: number | null;
  stufe: "kritisch" | "vorwarnung";
  grund: string;
};

// Eine Frostwarnung je Feld und Nacht (zusammenhängende Warnstunden).
export type FrostNacht = {
  feld_id: number;
  bezeichnung: string;
  kultur: "erdbeeren" | "gruenspargel";
  von: string;
  bis: string;
  tiefst: number;
  stufe: "kritisch" | "vorwarnung";
  gruende: string[];
};

export type WetterTag = {
  datum: string; // YYYY-MM-DD (Ortszeit)
  tmin: number | null;
  tmax: number | null;
  t5min: number | null;
  regen: number;
  sonne_h: number;
  regen_wahrsch_max: number | null;
  wolken: number | null; // mittlere Bedeckung % tagsüber (8-18 Uhr), sonst ganzer Tag
  wind_max: number | null; // m/s, höchstes Stundenmittel (keine Böen)
  td_min: number | null; // tiefster Taupunkt °C
  td_max: number | null;
  boeen_max: number | null; // m/s, stärkste Böe des Tages
  wind_richtung: number | null; // Grad, vorherrschend (nach Windstärke gewichtet)
  ww: WwTag | null; // null = keine Wetterkürzel (vor Migration 2026-11-29)
  stunden: number;
};

// Was das DWD-Wetterkürzel (ww) an einem Tag gemeldet hat.
export type WwTag = {
  gewitter: boolean; // 95-99
  hagel: boolean; // 96, 99
  schnee: boolean; // 70-79, 85-86
  schneeregen: boolean; // 68-69, 83-84
  glatteis: boolean; // 56-57, 66-67 (gefrierender Regen/Sprühregen)
  nebel_h: number; // Stunden mit Nebel (45, 49) tagsüber
};

export type Umschwung = {
  datum: string;
  art: "sturz" | "waerme" | "starkregen" | "hitze" | "regen_samstag" | "frost";
  text: string;
};

export const KULTUR_TEXT: Record<string, string> = { erdbeeren: "Erdbeeren (Blüte)", gruenspargel: "Grünspargel" };

export function ortsDatum(iso: string): string {
  return new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
}
export function ortsStunde(iso: string): string {
  return new Date(iso).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
}

// Warnstunden je Feld zu Nächten bündeln: Lücke > 3 h = neue Warnung.
export function frostNaechte(stunden: FrostStunde[]): FrostNacht[] {
  const nachFeld = new Map<number, FrostStunde[]>();
  for (const s of [...stunden].sort((a, b) => a.zeit.localeCompare(b.zeit))) {
    nachFeld.set(s.feld_id, [...(nachFeld.get(s.feld_id) ?? []), s]);
  }
  const ergebnis: FrostNacht[] = [];
  for (const liste of nachFeld.values()) {
    let akt: FrostNacht | null = null;
    for (const s of liste) {
      if (akt && new Date(s.zeit).getTime() - new Date(akt.bis).getTime() <= 3 * 3600e3) {
        akt.bis = s.zeit;
        akt.tiefst = Math.min(akt.tiefst, Number(s.t5cm));
        if (s.stufe === "kritisch") akt.stufe = "kritisch";
        if (!akt.gruende.includes(s.grund)) akt.gruende.push(s.grund);
      } else {
        akt = {
          feld_id: s.feld_id,
          bezeichnung: s.bezeichnung,
          kultur: s.kultur,
          von: s.zeit,
          bis: s.zeit,
          tiefst: Number(s.t5cm),
          stufe: s.stufe,
          gruende: [s.grund],
        };
        ergebnis.push(akt);
      }
    }
  }
  return ergebnis.sort((a, b) => (a.stufe === b.stufe ? a.von.localeCompare(b.von) : a.stufe === "kritisch" ? -1 : 1));
}

export function tageswerte(stunden: WetterStunde[]): WetterTag[] {
  const m = new Map<string, WetterStunde[]>();
  // DWD-Zeitschritt = Ende der Stunde -> eine Minute zurück für die Tageszuordnung
  for (const s of stunden) {
    const d = ortsDatum(new Date(new Date(s.zeit).getTime() - 60e3).toISOString());
    m.set(d, [...(m.get(d) ?? []), s]);
  }
  const min = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null).map(Number);
    return v.length ? Math.min(...v) : null;
  };
  const max = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null).map(Number);
    return v.length ? Math.max(...v) : null;
  };
  return [...m.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([datum, l]) => ({
      datum,
      tmin: min(l.map((x) => x.t2m)),
      tmax: max(l.map((x) => x.t2m)),
      t5min: min(l.map((x) => x.t5cm)),
      regen: l.reduce((s, x) => s + Number(x.regen_mm ?? 0), 0),
      sonne_h: l.reduce((s, x) => s + Number(x.sonne_min ?? 0), 0) / 60,
      regen_wahrsch_max: max(l.map((x) => x.regen_wahrsch)),
      wolken: mittel(tagsueber(l).map((x) => x.wolken_proz)),
      wind_max: max(l.map((x) => x.wind_ms)),
      td_min: min(l.map((x) => x.td)),
      td_max: max(l.map((x) => x.td)),
      boeen_max: max(l.map((x) => x.boeen_ms ?? null)),
      wind_richtung: hauptrichtung(l),
      ww: wwTag(l),
      stunden: l.length,
    }));
}

function hauptrichtung(l: WetterStunde[]): number | null {
  let x = 0;
  let y = 0;
  for (const s of l) {
    if (s.wind_richtung == null || s.wind_ms == null) continue;
    const r = (Number(s.wind_richtung) * Math.PI) / 180;
    x += Math.sin(r) * Number(s.wind_ms);
    y += Math.cos(r) * Number(s.wind_ms);
  }
  if (x === 0 && y === 0) return null;
  return Math.round(((Math.atan2(x, y) * 180) / Math.PI + 360) % 360);
}

function wwTag(l: WetterStunde[]): WwTag | null {
  const codes = l.map((s) => s.ww).filter((c): c is number => c != null).map(Number);
  if (codes.length === 0) return null;
  const hat = (f: (c: number) => boolean) => codes.some(f);
  return {
    gewitter: hat((c) => c >= 95),
    hagel: hat((c) => c === 96 || c === 99),
    schnee: hat((c) => (c >= 70 && c <= 79) || c === 85 || c === 86),
    schneeregen: hat((c) => c === 68 || c === 69 || c === 83 || c === 84),
    glatteis: hat((c) => c === 56 || c === 57 || c === 66 || c === 67),
    nebel_h: tagsueber(l).filter((s) => s.ww === 45 || s.ww === 49).length,
  };
}

const HIMMEL = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
export function himmelsrichtung(grad: number | null | undefined): string {
  if (grad === null || grad === undefined) return "";
  return HIMMEL[Math.round(Number(grad) / 45) % 8];
}

function mittel(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null).map(Number);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
// Stunden 8-18 Uhr Ortszeit; liegt davon nichts mehr in der Vorhersage
// (heute abends), zählen alle übrigen Stunden.
function tagsueber(l: WetterStunde[]): WetterStunde[] {
  const t = l.filter((x) => {
    const h = Number(new Date(x.zeit).toLocaleString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false }));
    return h >= 9 && h <= 18; // Zeitschritt = Ende der Stunde -> 8:00-18:00
  });
  return t.length > 0 ? t : l;
}

// Wetterbild für einen Tag. Art des Niederschlags, Gewitter und Nebel aus
// dem DWD-Wetterkürzel (ww, seit 2026-11-29), Menge/Bewölkung aus den
// Stundenwerten. Ohne ww (ältere Daten) nur aus Bewölkung, Regen, Temperatur.
export type WetterArt =
  | "sonne"
  | "heiter"
  | "wolkig"
  | "bedeckt"
  | "nebel"
  | "schauer"
  | "niesel"
  | "regen"
  | "starkregen"
  | "schneeregen"
  | "glatteis"
  | "schnee"
  | "gewitter";

export const WETTER_ART_TEXT: Record<WetterArt, string> = {
  sonne: "Sonnig",
  heiter: "Heiter",
  wolkig: "Wolkig",
  bedeckt: "Bedeckt",
  nebel: "Nebel",
  schauer: "Schauer",
  niesel: "Leichter Regen",
  regen: "Regen",
  starkregen: "Viel Regen",
  schneeregen: "Schneeregen",
  glatteis: "Gefrierender Regen",
  schnee: "Schnee",
  gewitter: "Gewitter",
};

export function wetterArt(t: WetterTag): WetterArt {
  const wolken = t.wolken ?? (t.stunden > 0 ? 100 - Math.min(100, (t.sonne_h / Math.max(1, t.stunden * 0.5)) * 100) : 50);
  const nass = t.regen >= 0.5 && (t.regen_wahrsch_max ?? 100) >= 30;
  const w = t.ww;
  if (w?.gewitter) return "gewitter";
  if (nass || (w && (w.schnee || w.glatteis) && t.regen >= 0.1)) {
    if (w) {
      if (w.glatteis) return "glatteis";
      if (w.schnee && !w.schneeregen) return "schnee";
      if (w.schneeregen || w.schnee) return "schneeregen";
    } else if (t.tmax !== null && t.tmax <= 2) return "schnee";
    if (t.regen >= 10) return "starkregen";
    if (t.regen < 3 && wolken < 75) return "schauer";
    if (t.regen < 2) return "niesel";
    return "regen";
  }
  if (w && w.nebel_h >= 3) return "nebel";
  if (wolken < 25) return "sonne";
  if (wolken < 55) return "heiter";
  if (wolken < 85) return "wolkig";
  return "bedeckt";
}

// Wetterbild für eine Stunde (Stundenansicht): aus ww, sonst aus Regen/Bewölkung.
export function stundenArt(s: WetterStunde): WetterArt {
  const c = s.ww == null ? null : Number(s.ww);
  if (c !== null) {
    if (c >= 95) return "gewitter";
    if ((c >= 70 && c <= 79) || c === 85 || c === 86) return "schnee";
    if (c === 68 || c === 69 || c === 83 || c === 84) return "schneeregen";
    if (c === 56 || c === 57 || c === 66 || c === 67) return "glatteis";
    if (c >= 80 && c <= 82) return "schauer";
    if (c === 65) return "starkregen";
    if (c >= 61 && c <= 64) return "regen";
    if (c >= 50 && c <= 55) return "niesel";
    if (c === 45 || c === 49) return "nebel";
    if (c === 0) return "sonne";
    if (c === 1) return "heiter";
    if (c === 2) return "wolkig";
    if (c === 3) return "bedeckt";
  }
  const regen = Number(s.regen_mm ?? 0);
  if (regen >= 0.1) return regen >= 2 ? "regen" : "niesel";
  const w = s.wolken_proz ?? 50;
  return w < 25 ? "sonne" : w < 55 ? "heiter" : w < 85 ? "wolkig" : "bedeckt";
}

// Nacht? Grobe Sonnenstandsrechnung (Tageslänge aus der Deklination), reicht
// für Mond- statt Sonnensymbol. zeit = Ende der Stunde -> Mitte der Stunde.
export function istNacht(zeit: string, lat: number | null, lng: number | null): boolean {
  const t = new Date(new Date(zeit).getTime() - 30 * 60e3);
  const la = ((lat ?? 50) * Math.PI) / 180;
  const start = Date.UTC(t.getUTCFullYear(), 0, 0);
  const tagImJahr = Math.floor((t.getTime() - start) / 86400e3);
  const dekl = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + tagImJahr)) / 365);
  const cosH = -Math.tan(la) * Math.tan(dekl);
  const halbTag = cosH <= -1 ? 12 : cosH >= 1 ? 0 : (Math.acos(cosH) * 180) / Math.PI / 15; // Stunden
  const mittagUtc = 12 - (lng ?? 9) / 15;
  const h = t.getUTCHours() + t.getUTCMinutes() / 60;
  return Math.abs(h - mittagUtc) > halbTag;
}

// Stunden eines Ortstags (Zeitschritt = Ende der Stunde)
export function stundenVonTag(stunden: WetterStunde[], datum: string): WetterStunde[] {
  return stunden.filter((s) => ortsDatum(new Date(new Date(s.zeit).getTime() - 60e3).toISOString()) === datum);
}

// Umschwünge, die Ernte und Vertrieb betreffen (Schwellen siehe Konzept).
// Nur vollständige Tage (>= 20 Stunden), damit der angebrochene heutige Tag
// keinen falschen "Sturz" erzeugt.
export function umschwuenge(tage: WetterTag[]): Umschwung[] {
  const voll = tage.filter((t) => t.stunden >= 20);
  const r: Umschwung[] = [];
  const wt = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  voll.forEach((t, i) => {
    const vor = voll[i - 1];
    if (vor && t.tmax !== null && vor.tmax !== null) {
      const diff = t.tmax - vor.tmax;
      if (diff <= -7) r.push({ datum: t.datum, art: "sturz", text: `Temperatursturz: ${fmtGrad(vor.tmax)} → ${fmtGrad(t.tmax)}` });
      if (diff >= 7) r.push({ datum: t.datum, art: "waerme", text: `Wärmeschub: ${fmtGrad(vor.tmax)} → ${fmtGrad(t.tmax)}` });
    }
    if (t.regen >= 10) r.push({ datum: t.datum, art: "starkregen", text: `Viel Regen: ${fmtMm(t.regen)}` });
    if (t.tmax !== null && t.tmax >= 30) r.push({ datum: t.datum, art: "hitze", text: `Hitze: bis ${fmtGrad(t.tmax)}` });
    if (wt(t.datum) === 6 && t.regen >= 2) r.push({ datum: t.datum, art: "regen_samstag", text: `Regen am Samstag (Verkauf): ${fmtMm(t.regen)}` });
    // Bodenfrost nur beim Wechsel melden (frostfrei -> Frost), sonst steht
    // im Winter an jedem Tag derselbe Hinweis.
    if (t.t5min !== null && t.t5min <= 0 && (!vor || vor.t5min === null || vor.t5min > 0))
      r.push({ datum: t.datum, art: "frost", text: `Bodenfrost kommt: bis ${fmtGrad(t.t5min)} in 5 cm` });
  });
  return r;
}

export function fmtGrad(v: number | null | undefined): string {
  if (v === null || v === undefined) return "–";
  return `${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 1, minimumFractionDigits: 0 })} °C`;
}
export function fmtWind(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  return `${Math.round(Number(ms) * 3.6)} km/h`;
}
// "SW 23, Böen 55 km/h" (Richtung/Böen nur, wenn vorhanden)
export function fmtWindVoll(t: { wind_max: number | null; boeen_max: number | null; wind_richtung: number | null }): string {
  if (t.wind_max === null) return "–";
  const r = himmelsrichtung(t.wind_richtung);
  const kmh = (ms: number) => Math.round(ms * 3.6);
  return `${r ? `${r} ` : ""}${kmh(t.wind_max)}${t.boeen_max !== null ? `, Böen ${kmh(t.boeen_max)}` : ""} km/h`;
}
// Böen ab 50 km/h (Bft 7) gelb, ab 75 km/h (Sturmböen Bft 9) rot
export function boeenStufe(ms: number | null): "ruhig" | "gelb" | "rot" {
  if (ms === null) return "ruhig";
  const kmh = ms * 3.6;
  return kmh >= 75 ? "rot" : kmh >= 50 ? "gelb" : "ruhig";
}
export function fmtSonne(h: number): string {
  return `${h.toLocaleString("de-DE", { maximumFractionDigits: 1 })} h`;
}
export function fmtMm(v: number | null | undefined): string {
  if (v === null || v === undefined) return "–";
  return `${Number(v).toLocaleString("de-DE", { maximumFractionDigits: 1 })} l/m²`;
}

// Hauptort = Vorhersagepunkt mit den meisten Feldern.
export function hauptStation(felder: FeldWetter[], stationen: WetterStation[]): string | null {
  const zaehl = new Map<string, number>();
  for (const f of felder) if (f.station_id) zaehl.set(f.station_id, (zaehl.get(f.station_id) ?? 0) + 1);
  const best = [...zaehl.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best ?? stationen[0]?.id ?? null;
}

// Für Startseite und Seite: alles Nötige in einem Rutsch.
export async function wetterLaden(stationId?: string | null) {
  const sb = getSupabaseClient();
  const [st, fe, fr] = await Promise.all([
    sb.from("wetter_station").select("*").order("name"),
    sb.from("feld_wetter").select("feld_id, bezeichnung, kultur, station_id, station_name, entfernung_km, lat, lng").order("bezeichnung"),
    sb.from("wetter_frost").select("feld_id, bezeichnung, kultur, zeit, t5cm, td, stufe, grund").order("zeit"),
  ]);
  const stationen = (st.data as WetterStation[]) ?? [];
  const felder = (fe.data as FeldWetter[]) ?? [];
  const sid = stationId ?? hauptStation(felder, stationen);
  let stunden: WetterStunde[] = [];
  let fehler = st.error?.message ?? fe.error?.message ?? fr.error?.message ?? null;
  if (sid) {
    const { data, error } = await sb
      .from("wetter_stunde")
      .select("*")
      .eq("station_id", sid)
      .gt("zeit", new Date().toISOString())
      .order("zeit")
      .limit(260);
    stunden = (data as WetterStunde[]) ?? [];
    fehler = fehler ?? error?.message ?? null;
  }
  return {
    stationen,
    felder,
    frost: frostNaechte((fr.data as FrostStunde[]) ?? []),
    stationId: sid,
    stunden,
    fehler,
  };
}

// Daten älter als 12 h -> Poller läuft vermutlich nicht.
export function veraltet(station: WetterStation | undefined): boolean {
  if (!station?.ausgabe) return true;
  return Date.now() - new Date(station.ausgabe).getTime() > 12 * 3600e3;
}
