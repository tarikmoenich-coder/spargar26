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

function plusTage(datum: string, n: number): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const hhmm = (t: string) => t.slice(0, 5);

// Perioden eines Plan-Wochentags; Vormittag und Nachmittag, die nahtlos
// aneinanderstoßen, werden zu einer Periode (so zeigt Google es ohnehin).
function periodenAm(zeiten: VtStandZeit[], planTag: number, ohne: Set<string> = new Set()): GooglePeriode[] {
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
  else statusGrund = "keine Eröffnung eingetragen";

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
export function abgleichUnterschiede(soll: GoogleSoll, uebertragen: GoogleSoll | null, heute: string): string[] {
  if (!uebertragen) return [];
  const res: string[] = [];
  if (soll.status !== uebertragen.status) res.push(`Status: ${STATUS_TEXT[soll.status]} (übertragen: ${STATUS_TEXT[uebertragen.status]})`);
  for (let t = 1; t <= 7; t++) {
    const a = soll.woche[String(t)] ?? [];
    const b = uebertragen.woche?.[String(t)] ?? [];
    if (!gleich(a, b)) res.push(`${WOCHENTAG_LANG[t]}: ${periodenText(a)} (übertragen: ${periodenText(b)})`);
  }
  const zukunft = (l: GoogleSondertag[]) => new Map((l ?? []).filter((x) => x.datum >= heute).map((x) => [x.datum, x]));
  const neu = zukunft(soll.sondertage);
  const alt = zukunft(uebertragen.sondertage);
  for (const d of [...new Set([...neu.keys(), ...alt.keys()])].sort()) {
    const n = neu.get(d);
    const a = alt.get(d);
    if (n && a && gleich(n.perioden, a.perioden)) continue;
    if (n && !a) res.push(`Sondertag ${datumKurz(d)} neu: ${periodenText(n.perioden)}`);
    else if (!n) res.push(`Sondertag ${datumKurz(d)} entfällt`);
    else res.push(`Sondertag ${datumKurz(d)}: ${periodenText(n!.perioden)} (übertragen: ${periodenText(a!.perioden)})`);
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
