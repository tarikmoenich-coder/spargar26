// Google-Abgleich der Stände (Nutzer 2026-12-04): Die App ist die einzige
// Quelle für Öffnungszeiten und offen/zu. Hier wird je Stand berechnet, was
// im Google-Unternehmensprofil stehen muss ("Soll"). Bis die Google-
// Schnittstelle freigeschaltet ist, überträgt das Büro von Hand und markiert
// den Stand als übertragen (vt_google_abgleich.soll = Momentaufnahme); danach
// sendet die App dasselbe Soll per API.
//
// Abbildung auf Google (Business Information API, locations.patch):
//   vt_stand_zeit (VM/NM je Wochentag)        -> regularHours
//   Feiertage (gelten wie Sonntag, s. tagesplan.ts)
//   + vt_tag_aenderung "geschlossen"          -> specialHours
//   vt_stand_saison eroeffnung/schluss        -> openInfo OPEN / CLOSED_TEMPORARILY
// Nutzer: "Ohne Verkäufer gibt es keine Eröffnung" - ohne eingetragene
// Eröffnung bleibt der Stand bei Google geschlossen.
// Unbesetzte Halbtage (Vertretung fehlt) schließen NICHT automatisch, sie
// werden nur als Hinweis gezeigt.

import type { VtFeiertag, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";
import { datumKurz, wochentagVon } from "@/lib/tagesplan";

export type GoogleStatus = "OPEN" | "CLOSED_TEMPORARILY";
export interface GooglePeriode {
  von: string; // "HH:MM"
  bis: string;
}
export interface GoogleSondertag {
  datum: string;
  perioden: GooglePeriode[]; // leer = ganzer Tag geschlossen
  grund: string;
}
// Das, was bei Google stehen muss - wird so auch als Momentaufnahme gespeichert.
export interface GoogleSoll {
  status: GoogleStatus;
  woche: Record<string, GooglePeriode[]>; // "1" (Mo) ... "7" (So)
  sondertage: GoogleSondertag[];
}
export interface GoogleSollInfo {
  soll: GoogleSoll;
  statusGrund: string;
  naechsterWechsel: { datum: string; status: GoogleStatus; text: string } | null;
  hinweise: string[];
}

export const WOCHENTAG_LANG = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
export const STATUS_TEXT: Record<GoogleStatus, string> = {
  OPEN: "Geöffnet",
  CLOSED_TEMPORARILY: "Vorübergehend geschlossen",
};
// Ohne eingetragenen Schluss werden Sondertage so weit im Voraus berechnet
const SONDERTAGE_VORAUS_TAGE = 120;
export const OHNE_EROEFFNUNG = "noch keine Eröffnung eingetragen";

function plusTage(datum: string, n: number): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const hhmm = (t: string) => t.slice(0, 5);

// Perioden eines Plan-Wochentags; Vormittag und Nachmittag, die nahtlos
// aneinanderstoßen, werden zu einer Periode (so zeigt Google es ohnehin).
export function periodenAm(zeiten: VtStandZeit[], planTag: number, ohne: Set<string> = new Set()): GooglePeriode[] {
  const p = zeiten
    .filter((z) => z.wochentag === planTag && !ohne.has(z.halbtag))
    .sort((a, b) => a.von.localeCompare(b.von))
    .map((z) => ({ von: hhmm(z.von), bis: hhmm(z.bis) }));
  const res: GooglePeriode[] = [];
  for (const x of p) {
    const letzte = res[res.length - 1];
    if (letzte && letzte.bis === x.von) letzte.bis = x.bis;
    else res.push({ ...x });
  }
  return res;
}
const gleich = (a: GooglePeriode[], b: GooglePeriode[]) => JSON.stringify(a) === JSON.stringify(b);

export function periodenText(p: GooglePeriode[]): string {
  return p.length ? p.map((x) => `${x.von}–${x.bis}`).join(", ") : "geschlossen";
}

export function googleSollBerechnen(o: {
  heute: string;
  zeiten: VtStandZeit[]; // dieses Stands
  standSaison: VtStandSaison[]; // dieses Stands, alle geladenen Jahre
  feiertage: VtFeiertag[];
  aenderungen: VtTagAenderung[]; // dieses Stands
}): GoogleSollInfo {
  const { heute } = o;
  const jahr = Number(heute.slice(0, 4));
  const hinweise: string[] = [];

  // --- offen / vorübergehend geschlossen -------------------------------------------
  const s = o.standSaison.find((x) => x.saison_jahr === jahr) ?? null;
  const offen = !!s?.eroeffnung && s.eroeffnung <= heute && (!s.schluss || heute <= s.schluss);
  let statusGrund: string;
  if (offen) statusGrund = s?.schluss ? `Saison bis ${datumKurz(s.schluss)}` : "kein Schluss eingetragen";
  else if (s?.eroeffnung && heute < s.eroeffnung) statusGrund = `öffnet am ${datumKurz(s.eroeffnung)}`;
  else if (s?.schluss && heute > s.schluss) statusGrund = `Saison seit ${datumKurz(plusTage(s.schluss, 1))} beendet`;
  // Nutzer-Rückmeldung 2026-12-08: "geschlossen" wirkte wie ein Fehler
  else statusGrund = OHNE_EROEFFNUNG;

  let naechsterWechsel: GoogleSollInfo["naechsterWechsel"] = null;
  if (offen && s?.schluss) {
    naechsterWechsel = { datum: plusTage(s.schluss, 1), status: "CLOSED_TEMPORARILY", text: `ab ${datumKurz(plusTage(s.schluss, 1))} geschlossen` };
  } else if (!offen) {
    const kommend = o.standSaison
      .filter((x) => x.eroeffnung && x.eroeffnung > heute)
      .sort((a, b) => (a.eroeffnung ?? "").localeCompare(b.eroeffnung ?? ""))[0];
    if (kommend?.eroeffnung) {
      const d = kommend.eroeffnung.startsWith(String(jahr)) ? datumKurz(kommend.eroeffnung) : `${datumKurz(kommend.eroeffnung)}${kommend.eroeffnung.slice(0, 4)}`;
      naechsterWechsel = { datum: kommend.eroeffnung, status: "OPEN", text: `ab ${d} geöffnet` };
      statusGrund = `öffnet am ${d}`;
    }
  }

  // --- Wochenzeiten ------------------------------------------------------------------
  const woche: Record<string, GooglePeriode[]> = {};
  for (let t = 1; t <= 7; t++) woche[String(t)] = periodenAm(o.zeiten, t);
  if (o.zeiten.length === 0) hinweise.push("Keine Öffnungszeiten eingetragen.");

  // --- Sondertage: Feiertage (wie Sonntag) und geschlossene Halbtage ------------------
  // Zeitraum: die laufende bzw. die nächste Stand-Saison ab heute
  const bezug = offen ? s : o.standSaison.find((x) => x.eroeffnung && x.eroeffnung > heute) ?? null;
  const sondertage: GoogleSondertag[] = [];
  if (bezug?.eroeffnung) {
    const ab = bezug.eroeffnung > heute ? bezug.eroeffnung : heute;
    const bis = bezug.schluss ?? plusTage(ab, SONDERTAGE_VORAUS_TAGE);
    const feiertag = new Map(o.feiertage.map((f) => [f.datum, f]));
    const zu = new Map<string, Set<string>>();
    for (const a of o.aenderungen) {
      if (a.datum < ab || a.datum > bis) continue;
      if (a.geschlossen) {
        const m = zu.get(a.datum) ?? new Set<string>();
        m.add(a.halbtag);
        zu.set(a.datum, m);
      } else if (!a.employee_id) {
        hinweise.push(`${datumKurz(a.datum)} ${a.halbtag === "VM" ? "Vormittag" : "Nachmittag"} unbesetzt – bleibt bei Google offen.`);
      }
    }
    const tage = [...new Set([...feiertag.keys(), ...zu.keys()])].filter((d) => d >= ab && d <= bis).sort();
    for (const d of tage) {
      const f = feiertag.get(d);
      const planTag = f ? 7 : wochentagVon(d);
      const halbZu = zu.get(d) ?? new Set<string>();
      const perioden = periodenAm(o.zeiten, planTag, halbZu);
      // Nur eintragen, wenn es vom normalen Wochentag abweicht
      if (gleich(perioden, woche[String(wochentagVon(d))])) continue;
      const gruende = [f ? `${f.name} (Sonntagszeiten)` : "", halbZu.size ? (halbZu.size === 2 ? "Stand geschlossen" : `${halbZu.has("VM") ? "Vormittag" : "Nachmittag"} geschlossen`) : ""];
      sondertage.push({ datum: d, perioden, grund: gruende.filter(Boolean).join(" · ") });
    }
  }

  return { soll: { status: offen ? "OPEN" : "CLOSED_TEMPORARILY", woche, sondertage }, statusGrund, naechsterWechsel, hinweise };
}

export type AbgleichZustand = "nie" | "geaendert" | "aktuell";

// Was hat sich seit dem letzten Übertragen geändert? Vergangene Sondertage
// zählen nicht (die fallen von selbst weg).
export function abgleichUnterschiede(soll: GoogleSoll, uebertragen: GoogleSoll | null, heute: string, wort = "übertragen"): string[] {
  if (!uebertragen) return [];
  const res: string[] = [];
  if (soll.status !== uebertragen.status) res.push(`Status: ${STATUS_TEXT[soll.status]} (${wort}: ${STATUS_TEXT[uebertragen.status]})`);
  for (let t = 1; t <= 7; t++) {
    const a = soll.woche[String(t)] ?? [];
    const b = uebertragen.woche?.[String(t)] ?? [];
    if (!gleich(a, b)) res.push(`${WOCHENTAG_LANG[t]}: ${periodenText(a)} (${wort}: ${periodenText(b)})`);
  }
  const zukunft = (l: GoogleSondertag[]) => new Map((l ?? []).filter((x) => x.datum >= heute).map((x) => [x.datum, x]));
  const neu = zukunft(soll.sondertage);
  const alt = zukunft(uebertragen.sondertage);
  for (const d of [...new Set([...neu.keys(), ...alt.keys()])].sort()) {
    const n = neu.get(d);
    const a = alt.get(d);
    if (n && a && gleich(n.perioden, a.perioden)) continue;
    if (n && !a) res.push(`Sondertag ${datumKurz(d)}: ${periodenText(n.perioden)} (${wort}: kein Sondertag)`);
    else if (!n) res.push(`Sondertag ${datumKurz(d)} entfällt (${wort}: ${periodenText(a!.perioden)})`);
    else res.push(`Sondertag ${datumKurz(d)}: ${periodenText(n!.perioden)} (${wort}: ${periodenText(a!.perioden)})`);
  }
  return res;
}

// Zum Abtippen / Kopieren ins Unternehmensprofil
export function sollAlsText(name: string, soll: GoogleSoll): string {
  const z = [`${name}`, `Status: ${STATUS_TEXT[soll.status]}`, "", "Öffnungszeiten:"];
  for (let t = 1; t <= 7; t++) z.push(`${WOCHENTAG_LANG[t]}: ${periodenText(soll.woche[String(t)] ?? [])}`);
  if (soll.sondertage.length) {
    z.push("", "Besondere Öffnungszeiten:");
    for (const s of soll.sondertage) z.push(`${datumKurz(s.datum)}${s.datum.slice(0, 4)} ${WOCHENTAG_LANG[wochentagVon(s.datum)]}: ${periodenText(s.perioden)}`);
  }
  return z.join("\n");
}

// ---------------------------------------------------------------------------
// Umrechnung App <-> Google Business Information API (v1, Location)
// ---------------------------------------------------------------------------
const GOOGLE_TAG = ["", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
type GZeit = { hours?: number; minutes?: number };
type GDatum = { year: number; month: number; day: number };
export interface GoogleLocation {
  name: string; // "locations/123"
  title?: string;
  storefrontAddress?: { postalCode?: string; locality?: string; addressLines?: string[] };
  regularHours?: { periods?: { openDay: string; openTime?: GZeit; closeDay: string; closeTime?: GZeit }[] };
  specialHours?: { specialHourPeriods?: { startDate: GDatum; endDate?: GDatum; openTime?: GZeit; closeTime?: GZeit; closed?: boolean }[] };
  openInfo?: { status?: string };
}

const zuGZeit = (t: string): GZeit => {
  const [h, m] = t.split(":").map(Number);
  return m ? { hours: h, minutes: m } : { hours: h };
};
const ausGZeit = (z: GZeit | undefined): string => `${String(z?.hours ?? 0).padStart(2, "0")}:${String(z?.minutes ?? 0).padStart(2, "0")}`;
const zuGDatum = (d: string): GDatum => {
  const [year, month, day] = d.split("-").map(Number);
  return { year, month, day };
};
const ausGDatum = (d: GDatum): string => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

function zusammenfassen(p: GooglePeriode[]): GooglePeriode[] {
  const res: GooglePeriode[] = [];
  for (const x of [...p].sort((a, b) => a.von.localeCompare(b.von))) {
    const letzte = res[res.length - 1];
    if (letzte && letzte.bis === x.von) letzte.bis = x.bis;
    else res.push({ ...x });
  }
  return res;
}

// Soll -> Felder für locations.patch (updateMask "regularHours,specialHours").
// Nur Sondertage ab heute (Google ersetzt die ganze Liste).
export function sollZuGoogle(soll: GoogleSoll, heute: string) {
  const periods = [];
  for (let t = 1; t <= 7; t++)
    for (const p of soll.woche[String(t)] ?? [])
      periods.push({ openDay: GOOGLE_TAG[t], openTime: zuGZeit(p.von), closeDay: GOOGLE_TAG[t], closeTime: zuGZeit(p.bis) });
  const specialHourPeriods = [];
  for (const s of soll.sondertage.filter((x) => x.datum >= heute)) {
    if (s.perioden.length === 0) specialHourPeriods.push({ startDate: zuGDatum(s.datum), endDate: zuGDatum(s.datum), closed: true });
    else
      for (const p of s.perioden)
        specialHourPeriods.push({ startDate: zuGDatum(s.datum), endDate: zuGDatum(s.datum), openTime: zuGZeit(p.von), closeTime: zuGZeit(p.bis) });
  }
  return { regularHours: { periods }, specialHours: { specialHourPeriods } };
}

// Google-Standort -> gleiche Form wie das Soll (für den Vergleich mit
// abgleichUnterschiede). Status außer OPEN zählt als geschlossen.
export function googleZuSoll(loc: GoogleLocation, heute: string): GoogleSoll {
  const woche: Record<string, GooglePeriode[]> = {};
  for (let t = 1; t <= 7; t++) {
    const p = (loc.regularHours?.periods ?? [])
      .filter((x) => x.openDay === GOOGLE_TAG[t])
      .map((x) => ({ von: ausGZeit(x.openTime), bis: ausGZeit(x.closeTime) }));
    woche[String(t)] = zusammenfassen(p);
  }
  const tage = new Map<string, { perioden: GooglePeriode[]; zu: boolean }>();
  for (const s of loc.specialHours?.specialHourPeriods ?? []) {
    const d = ausGDatum(s.startDate);
    if (d < heute) continue;
    const e = tage.get(d) ?? { perioden: [], zu: false };
    if (s.closed) e.zu = true;
    else e.perioden.push({ von: ausGZeit(s.openTime), bis: ausGZeit(s.closeTime) });
    tage.set(d, e);
  }
  const sondertage: GoogleSondertag[] = [...tage.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([datum, e]) => ({ datum, perioden: e.zu ? [] : zusammenfassen(e.perioden), grund: "" }));
  return { status: loc.openInfo?.status === "OPEN" ? "OPEN" : "CLOSED_TEMPORARILY", woche, sondertage };
}

export const googleStandortId = (name: string) => name.replace(/^.*locations\//, "");

// Vorschlag Stand <-> Google-Standort: Stand-Name im Titel oder in der
// Adresse; bei mehreren Treffern entscheidet die PLZ aus der Stand-Adresse.
export interface GoogleStandortKurz {
  id: string;
  titel: string;
  adresse: string;
  plz: string | null;
}
export function standortVorschlag<T extends GoogleStandortKurz>(stand: { name: string; adresse: string | null }, standorte: T[]): T | null {
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
  const n = norm(stand.name);
  if (!n) return null;
  const treffer = standorte.filter((l) => ` ${norm(l.titel)} ${norm(l.adresse)} `.includes(` ${n} `) || norm(l.titel).includes(n));
  if (treffer.length === 1) return treffer[0];
  // "Bad Kreuznach" vs. "Bad Kreuznach Forum": Titel, der genau auf den Namen endet
  const genau = treffer.filter((l) => norm(l.titel).endsWith(` ${n}`) || norm(l.titel) === n);
  if (genau.length === 1) return genau[0];
  const plz = stand.adresse?.match(/\b\d{5}\b/)?.[0];
  if (plz) {
    const t = (treffer.length ? treffer : standorte).filter((l) => l.plz === plz);
    if (t.length === 1) return t[0];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Aktualität bei Google (Stände-Liste, Nutzer 2026-12-04): zuletzt gelesener
// Google-Stand (vt_google_ist) gegen das aktuelle Soll der App.
// ---------------------------------------------------------------------------
export interface GoogleIst {
  stand_id: number;
  google_id: string;
  ist: GoogleSoll;
  geprueft_am: string;
}
export interface GoogleAktualitaet {
  art: "aktuell" | "abweichend" | "ungeprueft" | "ohne";
  kurz: string; // z. B. "Öffnungszeiten, Status"
  details: string[];
  geprueft_am: string | null;
}
export function googleAktualitaet(googleId: string | null | undefined, ist: GoogleIst | null | undefined, soll: GoogleSoll, heute: string): GoogleAktualitaet {
  if (!googleId) return { art: "ohne", kurz: "", details: [], geprueft_am: null };
  if (!ist || ist.google_id !== googleId) return { art: "ungeprueft", kurz: "", details: [], geprueft_am: null };
  const details = abgleichUnterschiede(soll, ist.ist, heute, "bei Google");
  if (!details.length) return { art: "aktuell", kurz: "", details, geprueft_am: ist.geprueft_am };
  const teile = [
    details.some((d) => d.startsWith("Status")) ? "Status" : "",
    details.some((d) => WOCHENTAG_LANG.some((w) => w && d.startsWith(`${w}:`))) ? "Öffnungszeiten" : "",
    details.some((d) => d.startsWith("Sondertag")) ? "Sondertage" : "",
  ].filter(Boolean);
  return { art: "abweichend", kurz: teile.join(", "), details, geprueft_am: ist.geprueft_am };
}
