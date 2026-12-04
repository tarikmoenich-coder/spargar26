// Live-Daten vom DWD (Geoserver maps.dwd.de, Open Data, CORS offen) - direkt
// aus dem Browser, ohne Poller und ohne Datenbank (docs/wetter-konzept.md,
// Ausbau 2026-11-28):
//  - Regenradar mit Kurzfristvorhersage (RV-Produkt, 1 km, 5 Minuten,
//    ca. 30 min Rückblick + 2 h Vorhersage) je Feldgruppe,
//  - amtliche Wetterwarnungen auf Gemeindeebene für die Feldpunkte.
// Die Feldkoordinaten gehen dabei als Abfragepunkt an den DWD.

const DWD = "https://maps.dwd.de/geoserver/dwd";
export const RADAR_LAYER = "dwd:Niederschlagsradar";

// Ab hier zählt es als Regen (kleinste Stufe der DWD-Legende).
export const REGEN_AB_MMH = 0.1;

export type PunktFeld = { feld_id: number; bezeichnung: string; lat: number | null; lng: number | null };

export type RegenPunkt = {
  key: string;
  lat: number;
  lng: number;
  felder: { feld_id: number; bezeichnung: string }[];
};

export type RegenWert = { zeit: string; mmh: number | null; vorhersage: boolean };

export type RegenLage = {
  punkt: RegenPunkt;
  werte: RegenWert[];
  referenz: string | null; // Zeitpunkt der letzten Radarmessung
  jetzt: number | null; // mm/h zur letzten Messung
  start: string | null; // erster Regen in der Vorhersage (wenn jetzt trocken)
  ende: string | null; // Regenende in der Vorhersage (wenn es jetzt regnet)
  max: number; // höchste Intensität der Vorhersage, mm/h
  summe: number; // erwartete Menge der Vorhersage, l/m²
  fehler: string | null;
};

export type DwdWarnung = {
  id: string;
  event: string;
  gruppe: string;
  headline: string;
  beschreibung: string;
  hinweis: string;
  stufe: 1 | 2 | 3 | 4;
  vorab: boolean;
  beginn: string | null;
  ende: string | null;
  gemeinden: string[];
  felder: string[];
};

export const WARNSTUFE: Record<number, { text: string; klasse: string }> = {
  1: { text: "Wetterwarnung", klasse: "bg-yellow-100 text-yellow-900 border-yellow-300" },
  2: { text: "Markante Wetterwarnung", klasse: "bg-orange-100 text-orange-900 border-orange-300" },
  3: { text: "Unwetterwarnung", klasse: "bg-red-100 text-red-900 border-red-300" },
  4: { text: "Extremes Unwetter", klasse: "bg-fuchsia-100 text-fuchsia-900 border-fuchsia-300" },
};

const STUFE: Record<string, 1 | 2 | 3 | 4> = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };

// Legende des DWD-Radars (mm/h), für Zellen und Kartenlegende.
const LEGENDE: [number, string][] = [
  [0.1, "#33FFFF"],
  [0.2, "#1ACC9A"],
  [0.4, "#019934"],
  [1, "#4DB31B"],
  [2, "#99CC01"],
  [3, "#CCE601"],
  [5, "#FFFF01"],
  [7.5, "#FFC401"],
  [10, "#FF8901"],
  [15, "#FF4501"],
  [30, "#FE0000"],
  [45, "#E5004C"],
  [75, "#CC0098"],
  [100, "#6600CB"],
  [150, "#0000FE"],
];
export const RADAR_LEGENDE = LEGENDE;

export function regenFarbe(mmh: number | null): string | null {
  if (mmh === null || mmh < REGEN_AB_MMH) return null;
  let farbe = LEGENDE[0][1];
  for (const [ab, f] of LEGENDE) if (mmh >= ab) farbe = f;
  return farbe;
}

export function regenStaerke(mmh: number): string {
  if (mmh < 0.5) return "Niesel";
  if (mmh < 2.5) return "leichter Regen";
  if (mmh < 10) return "mäßiger Regen";
  if (mmh < 30) return "starker Regen";
  return "sehr starker Regen";
}

// Felder zu Gruppen von ca. 3 x 3 km zusammenfassen - Regenzellen sind
// größer, und so bleiben es wenige Abfragen beim DWD.
export function regenPunkte(felder: PunktFeld[]): RegenPunkt[] {
  const m = new Map<string, { lat: number[]; lng: number[]; felder: RegenPunkt["felder"] }>();
  for (const f of felder) {
    if (f.lat === null || f.lng === null) continue;
    const key = `${Math.round(f.lat / 0.027)}_${Math.round(f.lng / 0.04)}`;
    const g = m.get(key) ?? { lat: [], lng: [], felder: [] };
    g.lat.push(Number(f.lat));
    g.lng.push(Number(f.lng));
    g.felder.push({ feld_id: f.feld_id, bezeichnung: f.bezeichnung });
    m.set(key, g);
  }
  const mittel = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  return [...m.entries()].map(([key, g]) => ({
    key,
    lat: mittel(g.lat),
    lng: mittel(g.lng),
    felder: g.felder.sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de")),
  }));
}

async function holeJson(url: string, ms = 10000): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`DWD antwortet mit ${r.status}`);
    return await r.json();
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("DWD antwortet nicht");
    throw e;
  } finally {
    clearTimeout(t);
  }
}

async function mitHoechstens<T, R>(liste: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const erg: R[] = new Array(liste.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, liste.length) }, async () => {
      while (i < liste.length) {
        const k = i++;
        erg[k] = await f(liste[k]);
      }
    })
  );
  return erg;
}

type RvFeature = { properties: { RV_ANALYSIS: number; TIME: string; REFERENCE_TIME: string } };

async function radarReihe(p: RegenPunkt): Promise<{ werte: RegenWert[]; referenz: string | null }> {
  const d = 0.005;
  const von = new Date(Math.floor((Date.now() - 35 * 60e3) / 300e3) * 300e3).toISOString();
  const bis = new Date(Date.now() + 3 * 3600e3).toISOString();
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetFeatureInfo",
    layers: RADAR_LAYER,
    query_layers: RADAR_LAYER,
    crs: "EPSG:4326",
    bbox: `${p.lat - d},${p.lng - d},${p.lat + d},${p.lng + d}`,
    width: "3",
    height: "3",
    i: "1",
    j: "1",
    info_format: "application/json",
    feature_count: "100",
    time: `${von}/${bis}`,
  });
  const j = (await holeJson(`${DWD}/wms?${q}`)) as { features?: RvFeature[] };
  const fs = j.features ?? [];
  const referenz = fs[0]?.properties.REFERENCE_TIME ?? null;
  const werte = fs
    .map((f) => {
      const v = Number(f.properties.RV_ANALYSIS);
      return {
        zeit: f.properties.TIME,
        // -10 = keine Daten; Werte sind mm je 5 Minuten -> x12 = mm/h
        mmh: v <= -9 ? null : Math.max(0, v) * 12,
        vorhersage: !!referenz && f.properties.TIME > referenz,
      };
    })
    .sort((a, b) => a.zeit.localeCompare(b.zeit));
  return { werte, referenz };
}

export function regenAuswerten(punkt: RegenPunkt, werte: RegenWert[], referenz: string | null): RegenLage {
  const gemessen = werte.filter((w) => !w.vorhersage && w.mmh !== null);
  const jetzt = gemessen.length ? gemessen[gemessen.length - 1].mmh : null;
  const vorher = werte.filter((w) => w.vorhersage);
  const nass = (w: RegenWert) => (w.mmh ?? 0) >= REGEN_AB_MMH;
  const regnetJetzt = (jetzt ?? 0) >= REGEN_AB_MMH;
  return {
    punkt,
    werte,
    referenz,
    jetzt,
    start: regnetJetzt ? null : vorher.find(nass)?.zeit ?? null,
    ende: regnetJetzt ? vorher.find((w) => !nass(w))?.zeit ?? null : null,
    max: Math.max(0, ...vorher.map((w) => w.mmh ?? 0)),
    summe: vorher.reduce((s, w) => s + (w.mmh ?? 0) / 12, 0),
    fehler: null,
  };
}

// Kurz zwischenspeichern: das Radar kommt alle 5 Minuten neu.
let radarCache: { key: string; zeit: number; lagen: RegenLage[] } | null = null;

export async function regenLagen(punkte: RegenPunkt[]): Promise<RegenLage[]> {
  const key = punkte.map((p) => p.key).join(",");
  if (radarCache && radarCache.key === key && Date.now() - radarCache.zeit < 3 * 60e3) return radarCache.lagen;
  const lagen = await mitHoechstens(punkte, 6, async (p) => {
    try {
      const r = await radarReihe(p);
      return regenAuswerten(p, r.werte, r.referenz);
    } catch (e) {
      return { ...regenAuswerten(p, [], null), fehler: (e as Error).message };
    }
  });
  if (lagen.some((l) => !l.fehler)) radarCache = { key, zeit: Date.now(), lagen };
  return lagen;
}

// ---- Amtliche Warnungen ----------------------------------------------------

type Ring = [number, number][];
type WarnFeature = {
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: Ring[] | Ring[][] } | null;
  properties: Record<string, string | number | null>;
};

function imRing(lng: number, lat: number, ring: Ring): boolean {
  let drin = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) drin = !drin;
  }
  return drin;
}

function imGebiet(lng: number, lat: number, g: WarnFeature["geometry"]): boolean {
  if (!g) return false;
  const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Ring[][];
  return polys.some((rings) => rings.length > 0 && imRing(lng, lat, rings[0]) && !rings.slice(1).some((r) => imRing(lng, lat, r)));
}

let warnCache: { key: string; zeit: number; warnungen: DwdWarnung[] } | null = null;

export async function warnungenLaden(felder: PunktFeld[]): Promise<DwdWarnung[]> {
  const pkt = felder.filter((f) => f.lat !== null && f.lng !== null) as (PunktFeld & { lat: number; lng: number })[];
  if (pkt.length === 0) return [];
  // doppelte Punkte (auf ~100 m) nur einmal abfragen
  const eindeutig = [...new Set(pkt.map((f) => `${Number(f.lat).toFixed(3)} ${Number(f.lng).toFixed(3)}`))];
  const key = eindeutig.join(",");
  if (warnCache && warnCache.key === key && Date.now() - warnCache.zeit < 5 * 60e3) return warnCache.warnungen;
  const q = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeName: "dwd:Warnungen_Gemeinden",
    outputFormat: "application/json",
    CQL_FILTER: `INTERSECTS(THE_GEOM,MULTIPOINT(${eindeutig.map((p) => `(${p})`).join(",")}))`,
  });
  const j = (await holeJson(`${DWD}/ows?${q}`)) as { features?: WarnFeature[] };
  const m = new Map<string, DwdWarnung>();
  for (const f of j.features ?? []) {
    const p = f.properties;
    if (p.STATUS !== "Actual" || p.MSGTYPE === "Cancel") continue;
    const id = String(p.IDENTIFIER ?? `${p.EVENT}-${p.ONSET}`);
    const w = m.get(id) ?? {
      id,
      event: String(p.EVENT ?? ""),
      gruppe: String(p.EC_GROUP ?? ""),
      headline: String(p.HEADLINE ?? ""),
      beschreibung: String(p.DESCRIPTION ?? ""),
      hinweis: String(p.INSTRUCTION ?? ""),
      stufe: STUFE[String(p.SEVERITY)] ?? 1,
      vorab: /vorabinformation/i.test(String(p.HEADLINE ?? "")),
      beginn: (p.ONSET as string) ?? null,
      ende: (p.EXPIRES as string) ?? null,
      gemeinden: [],
      felder: [],
    };
    const gemeinde = String(p.AREADESC ?? p.NAME ?? "");
    if (gemeinde && !w.gemeinden.includes(gemeinde)) w.gemeinden.push(gemeinde);
    for (const fe of pkt)
      if (!w.felder.includes(fe.bezeichnung) && imGebiet(Number(fe.lng), Number(fe.lat), f.geometry)) w.felder.push(fe.bezeichnung);
    m.set(id, w);
  }
  const warnungen = [...m.values()]
    .filter((w) => !w.ende || new Date(w.ende).getTime() > Date.now())
    .sort((a, b) => b.stufe - a.stufe || (a.beginn ?? "").localeCompare(b.beginn ?? ""));
  warnCache = { key, zeit: Date.now(), warnungen };
  return warnungen;
}

// Für die Startseite: leichter Frost (Stufe 1) steht im Winter fast jeden
// Tag drin - feldgenauer Frost kommt aus der eigenen Frostregel.
export function warnungWichtig(w: DwdWarnung): boolean {
  return !(w.stufe === 1 && /FROST/i.test(w.gruppe || w.event));
}

// Web-Mercator für das Radarbild auf der Karte.
export function mercator(lng: number, lat: number): [number, number] {
  const x = (lng * 20037508.34) / 180;
  const y = (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 20037508.34) / Math.PI;
  return [x, y];
}

export function radarBildUrl(zeit: string, west: number, sued: number, ost: number, nord: number, px = 512): string {
  const [x1, y1] = mercator(west, sued);
  const [x2, y2] = mercator(ost, nord);
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: RADAR_LAYER,
    styles: "",
    crs: "EPSG:3857",
    bbox: `${x1},${y1},${x2},${y2}`,
    width: String(px),
    height: String(Math.round((px * (y2 - y1)) / (x2 - x1))),
    format: "image/png",
    transparent: "true",
    time: zeit,
  });
  return `${DWD}/wms?${q}`;
}

// --- Radar-Puffer (tools/wetter-poller/radar.mjs) ------------------------------
// Der Hetzner-Server legt alle 5 Minuten die Radarbilder in den öffentlichen
// Supabase-Speicher "wetter-radar"; die Karte lädt sie von dort sofort statt
// beim langsamen DWD-Geoserver. Fehlt der Puffer oder ist er veraltet, holt
// die Karte die Bilder wie bisher direkt beim DWD.
export type RadarRahmen = { west: number; sued: number; ost: number; nord: number };
export type RadarPuffer = {
  referenz: string;
  rahmen: RadarRahmen;
  px: number;
  bilder: { zeit: string; url: string }[];
};

const PUFFER_BASIS = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/wetter-radar`;
// älter als das (letzte Messung) -> lieber direkt beim DWD
const PUFFER_HOECHSTENS_MIN = 25;

export async function radarPufferLaden(ms = 2500): Promise<RadarPuffer | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    // Minutenstempel gegen zu lang zwischengespeicherte index.json (CDN/Browser)
    const r = await fetch(`${PUFFER_BASIS}/index.json?m=${Math.floor(Date.now() / 60e3)}`, { signal: ctl.signal });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      version?: number;
      referenz?: string;
      rahmen?: RadarRahmen;
      px?: number;
      bilder?: { zeit: string; pfad: string | null }[];
    };
    if (j.version !== 1 || !j.referenz || !j.rahmen || !Array.isArray(j.bilder) || j.bilder.length !== 11) return null;
    if (Date.now() - new Date(j.referenz).getTime() > PUFFER_HOECHSTENS_MIN * 60e3) return null;
    const { west, sued, ost, nord } = j.rahmen;
    if (![west, sued, ost, nord].every((x) => typeof x === "number" && Number.isFinite(x))) return null;
    const px = j.px ?? 640;
    return {
      referenz: j.referenz,
      rahmen: j.rahmen,
      px,
      bilder: j.bilder.map((b) => ({
        zeit: b.zeit,
        // nur Pfade aus dem eigenen Puffer (r/<referenz>/<n>.png) - sonst DWD
        url: b.pfad && /^r\/\d{8}T\d{6}Z\/\d{1,2}\.png$/.test(b.pfad) ? `${PUFFER_BASIS}/${b.pfad}` : radarBildUrl(b.zeit, west, sued, ost, nord, px),
      })),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
