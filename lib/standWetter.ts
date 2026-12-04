// Wetter je Verkaufsstand (Nutzer 2026-12-04): DWD-MOSMIX-Vorhersage am
// nächsten Vorhersagepunkt des Stands (wetter-poller, wetter_stand), nur für
// die Stunden, in denen der Stand geöffnet hat. Öffnungszeiten wie im
// Google-Abgleich: Wochenzeiten, Feiertage = Sonntagszeiten, geschlossene
// Halbtage, außerhalb von Eröffnung..Schluss geschlossen.

import { periodenAm, type GooglePeriode } from "@/lib/googleAbgleich";
import { wochentagVon } from "@/lib/tagesplan";
import { boeenStufe, ortsDatum, tageswerte, type WetterStunde, type WetterTag } from "@/lib/wetter";
import type { VtFeiertag, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";

export type StandWetterDaten = {
  stationen: { id: string; name: string; ausgabe: string | null }[];
  stunden: WetterStunde[];
};

export type WetterStandZuordnung = { stand_id: number; station_id: string | null; entfernung_km: number | null };

// Öffnungsperioden eines Stands an einem Datum; [] = geschlossen.
export function oeffnungAm(
  datum: string,
  o: { zeiten: VtStandZeit[]; saison: VtStandSaison[]; feiertage: VtFeiertag[]; aenderungen: VtTagAenderung[] }
): GooglePeriode[] {
  const s = o.saison.find((x) => x.saison_jahr === Number(datum.slice(0, 4)));
  if (!s?.eroeffnung || datum < s.eroeffnung || (s.schluss && datum > s.schluss)) return [];
  const feiertag = o.feiertage.some((f) => f.datum === datum);
  const zu = new Set(o.aenderungen.filter((a) => a.datum === datum && a.geschlossen).map((a) => a.halbtag as string));
  return periodenAm(o.zeiten, feiertag ? 7 : wochentagVon(datum), zu);
}

// "HH:MM" Ortszeit
function ortsHhmm(ms: number): string {
  return new Date(ms).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hour12: false });
}

// Stunden (DWD-Zeitschritt = Ende der Stunde) eines Tages, die eine
// Öffnungsperiode berühren.
export function stundenInOeffnung(stunden: WetterStunde[], datum: string, perioden: GooglePeriode[]): WetterStunde[] {
  if (perioden.length === 0) return [];
  return stunden.filter((h) => {
    const ende = new Date(h.zeit).getTime();
    const beginnMs = ende - 3600e3;
    if (ortsDatum(new Date(beginnMs).toISOString()) !== datum) return false;
    const von = ortsHhmm(beginnMs);
    const bisRoh = ortsHhmm(ende);
    const bis = bisRoh === "00:00" ? "24:00" : bisRoh;
    return perioden.some((p) => von < p.bis && bis > p.von);
  });
}

export type StandTag = {
  datum: string;
  perioden: GooglePeriode[];
  stunden: WetterStunde[]; // in der Öffnungszeit
  tag: WetterTag | null; // Tageswerte nur über die Öffnungsstunden
  hinweise: string[]; // verkaufsrelevante Auffälligkeiten
  auffaellig: boolean;
};

// Schwellen für "auffällig" (Farbe nur bei Abweichung)
export const REGEN_AUFFAELLIG_MM = 1;
export const HITZE_AB = 30;
export const KALT_BIS = 8;

export function standTag(stunden: WetterStunde[], datum: string, perioden: GooglePeriode[]): StandTag {
  const h = stundenInOeffnung(stunden, datum, perioden);
  const tag = h.length ? (tageswerte(h)[0] ?? null) : null;
  const hinweise: string[] = [];
  if (tag) {
    const kmh = (ms: number) => Math.round(ms * 3.6);
    if (tag.ww?.gewitter) hinweise.push("Gewitter");
    if (tag.regen >= REGEN_AUFFAELLIG_MM) {
      const nass = h.filter((x) => Number(x.regen_mm ?? 0) >= 0.1).length;
      hinweise.push(`Regen ${tag.regen.toLocaleString("de-DE", { maximumFractionDigits: 1 })} l/m² (${nass} von ${h.length} Std.)`);
    }
    if (boeenStufe(tag.boeen_max) !== "ruhig" && tag.boeen_max !== null) hinweise.push(`Böen bis ${kmh(tag.boeen_max)} km/h`);
    if (tag.tmax !== null && tag.tmax >= HITZE_AB) hinweise.push(`Hitze bis ${Math.round(tag.tmax)} °C`);
    if (tag.tmax !== null && tag.tmax <= KALT_BIS) hinweise.push(`kalt, höchstens ${Math.round(tag.tmax)} °C`);
  }
  return { datum, perioden, stunden: h, tag, hinweise, auffaellig: hinweise.length > 0 };
}
