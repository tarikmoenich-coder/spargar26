// Vertrieb Paket 2 (docs/vertrieb-anregungen-plan.md, Nutzer 2026-12-02):
// Vertretung für einen ganzen Zeitraum statt Feld für Feld. Reine
// Rechenfunktionen auf dem Tagesplan (lib/tagesplan.ts) - Seite
// app/vertrieb/vertretung schreibt das Ergebnis als Tagesänderungen
// (vt_tag_aenderung). Der Grundplan bleibt unverändert.

import type { VtHalbtag } from "@/lib/types";
import { fahrerStandId } from "@/lib/vertrieb";
import { datumPlusTageIso } from "@/lib/datum";
import { montagVon, tagesplanBerechnen, type Tagesplan, grundplanAm, nochDabei } from "@/lib/tagesplan";

const datumKurzDE = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
import { saisonVon, tagesplanDatenLaden, type TagesplanDaten } from "@/lib/tagesplanLaden";

export interface BetroffenesFeld {
  key: string; // datum|stand|halbtag
  datum: string;
  montag: string;
  planTag: number;
  stand_id: number;
  halbtag: VtHalbtag;
  von: string | null;
  bis: string | null;
  // jetzt eingetragen: die abwesende Person selbst, jemand anderes (schon
  // vertreten) oder niemand ("fehlt")
  jetzt: string | null;
}

export const feldKey = (datum: string, standId: number, h: VtHalbtag) => `${datum}|${standId}|${h}`;

// Alle offenen Felder, an denen die Person laut Grundplan steht oder per
// Tagesänderung eingetragen ist - im Zeitraum und ggf. nur im Halbtag.
export function betroffeneFelder(plaene: Tagesplan[], emp: string, von: string, bis: string, halbtag: VtHalbtag | null): BetroffenesFeld[] {
  const res: BetroffenesFeld[] = [];
  for (const tp of plaene) {
    if (tp.datum < von || tp.datum > bis) continue;
    for (const f of tp.felder.values()) {
      if (halbtag && f.halbtag !== halbtag) continue;
      if (!f.offen || f.zu || f.ausserSaison) continue;
      if (f.grundEmp !== emp && f.emp !== emp) continue;
      res.push({
        key: feldKey(tp.datum, f.stand_id, f.halbtag),
        datum: tp.datum,
        montag: montagVon(tp.datum),
        planTag: tp.planTag,
        stand_id: f.stand_id,
        halbtag: f.halbtag,
        von: f.von,
        bis: f.bis,
        jetzt: f.emp,
      });
    }
  }
  return res.sort((a, b) => a.datum.localeCompare(b.datum) || a.stand_id - b.stand_id || (a.halbtag === "VM" ? -1 : 1));
}

export interface Pruefung {
  status: "ja" | "?" | "nein";
  gruende: string[];
}

export interface PruefKontext {
  d: TagesplanDaten;
  plaene: Map<string, Tagesplan>;
  abwesend: string; // die vertretene Person
  hatFs: (id: string) => boolean;
  standName: (id: number) => string;
}

// Fahrer-Stände je Tagesart (dort braucht der Vertreter Führerschein)
export function fahrerStaende(d: TagesplanDaten): { MO_SA: Set<number>; SO: Set<number> } {
  const r = { MO_SA: new Set<number>(), SO: new Set<number>() };
  for (const t of d.touren) {
    if (!t.aktiv) continue;
    const f = fahrerStandId(d.tourStaende.filter((x) => x.tour_id === t.id));
    if (f != null) r[t.tagesart].add(f);
  }
  return r;
}

// Halbtage je Person und Woche laut aktuellem Plan (ohne die Felder, die
// gerade neu vergeben werden)
export function halbtageJeWoche(plaene: Tagesplan[], ohne: Set<string>): Map<string, number> {
  const m = new Map<string, number>();
  for (const tp of plaene)
    for (const f of tp.felder.values()) {
      if (!f.emp || !f.offen || f.zu || ohne.has(feldKey(tp.datum, f.stand_id, f.halbtag))) continue;
      const k = `${f.emp}|${montagVon(tp.datum)}`;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
  return m;
}

// Passt Person "emp" auf das Feld? "zuweisung" = schon vorgesehene
// Vertretungen auf dieser Seite (Feld -> Person), damit niemand doppelt
// oder über sein Wochenmaximum verplant wird.
export function pruefen(
  k: PruefKontext & { fahrer: { MO_SA: Set<number>; SO: Set<number> }; wochen: Map<string, number> },
  f: BetroffenesFeld,
  emp: string,
  zuweisung: Map<string, string>,
  felderByKey: Map<string, BetroffenesFeld>
): Pruefung {
  const gruende: string[] = [];
  let nein = false;
  let frage = false;
  const { d } = k;
  const saison = saisonVon(f.datum);
  if (emp === k.abwesend) return { status: "nein", gruende: ["ist selbst abwesend"] };
  const pl = d.planung.find((x) => x.employee_id === emp && x.saison_jahr === saison);
  if (!nochDabei(pl, f.datum)) return { status: "nein", gruende: [`ausgeschieden ab ${datumKurzDE(pl!.ausgeschieden_ab!)}`] };
  const abw = d.abwesenheiten.find((a) => a.employee_id === emp && a.von <= f.datum && a.bis >= f.datum && (a.halbtag === null || a.halbtag === f.halbtag));
  if (abw) {
    nein = true;
    gruende.push(`abwesend${abw.grund ? `: ${abw.grund}` : ""}`);
  }
  const kann = d.verf.find((v) => v.employee_id === emp && v.saison_jahr === saison && v.wochentag === f.planTag && v.halbtag === f.halbtag)?.kann ?? null;
  if (kann === false) {
    nein = true;
    gruende.push("kann an dem Tag nicht");
  } else if (kann === null) {
    frage = true;
    gruende.push("Verfügbarkeit unbekannt");
  }
  if (k.fahrer[f.planTag === 7 ? "SO" : "MO_SA"].has(f.stand_id) && !k.hatFs(emp)) {
    nein = true;
    gruende.push("kein Führerschein (fährt die Tour)");
  }
  // steht schon woanders - im Plan oder hier vorgesehen
  const tp = k.plaene.get(f.datum);
  const imPlan = tp ? [...tp.felder.values()].find((g) => g.halbtag === f.halbtag && g.emp === emp && g.stand_id !== f.stand_id && !zuweisung.has(feldKey(f.datum, g.stand_id, g.halbtag))) : undefined;
  if (imPlan) {
    frage = true;
    gruende.push(`steht bei ${k.standName(imPlan.stand_id)} → dort dann „fehlt“`);
  }
  for (const [key, p] of zuweisung) {
    if (p !== emp || key === f.key) continue;
    const g = felderByKey.get(key);
    if (g && g.datum === f.datum && g.halbtag === f.halbtag && g.stand_id !== f.stand_id) {
      nein = true;
      gruende.push(`hier schon für ${k.standName(g.stand_id)} vorgesehen`);
      break;
    }
  }
  const max = d.planung.find((pl) => pl.employee_id === emp && pl.saison_jahr === saison)?.max_halbtage_woche ?? null;
  if (max != null) {
    let anz = k.wochen.get(`${emp}|${f.montag}`) ?? 0;
    for (const [key, p] of zuweisung) if (p === emp && key !== f.key && felderByKey.get(key)?.montag === f.montag) anz++;
    if (anz + 1 > max) {
      frage = true;
      gruende.push(`${anz + 1}/${max} Halbtage in der Woche`);
    }
  }
  return { status: nein ? "nein" : frage || kann !== true ? "?" : "ja", gruende };
}

// Verkäufer der Saison(en) im Zeitraum, ohne die abwesende Person
export function kandidatenIds(d: TagesplanDaten, felder: BetroffenesFeld[], abwesend: string): string[] {
  const saisons = new Set(felder.map((f) => saisonVon(f.datum)));
  const erster = felder.reduce<string | null>((m, f) => (m === null || f.datum < m ? f.datum : m), null);
  return [
    ...new Set(
      d.planung
        .filter((pl) => saisons.has(pl.saison_jahr) && pl.employee_id !== abwesend && nochDabei(pl, erster))
        .map((pl) => pl.employee_id)
    ),
  ];
}

// Tagesänderungen, die als Vertretung für "emp" im Zeitraum eingetragen
// sind (an Feldern, an denen emp laut Grundplan steht; "fehlt" zählt mit,
// "Stand zu" nicht). Für Verkürzen/Löschen einer Abwesenheit.
export async function vertretungenImZeitraum(
  sb: import("@supabase/supabase-js").SupabaseClient,
  emp: string,
  von: string,
  bis: string,
  halbtag: VtHalbtag | null
): Promise<{ ids: number[]; fehler: string | null }> {
  if (von > bis) return { ids: [], fehler: null };
  const d = await tagesplanDatenLaden(sb, von, bis);
  if (d.fehler) return { ids: [], fehler: d.fehler };
  const ids: number[] = [];
  for (let t = von; t <= bis; t = datumPlusTageIso(t, 1)) {
    const tp = tagesplanBerechnen({
      datum: t,
      feiertage: d.feiertage,
      grundplan: grundplanAm(d.grundplan, d.wechsel, saisonVon(t), t),
      zeiten: d.zeiten,
      aenderungen: d.aenderungen,
      abwesenheiten: d.abwesenheiten,
      staende: d.staende,
      touren: d.touren,
      tourStaende: d.tourStaende,
      tourTage: d.tourTage,
      fahrzeuge: d.fahrzeuge,
      standSaison: d.standSaison,
    });
    for (const f of tp.felder.values())
      if (f.grundEmp === emp && f.aenderung && !f.aenderung.geschlossen && f.aenderung.employee_id !== emp && (!halbtag || f.halbtag === halbtag)) ids.push(f.aenderung.id);
  }
  return { ids, fehler: null };
}
