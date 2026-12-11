"use client";

// Straßenrouten der Vertriebs-Touren (Paket 5): Hof als Startpunkt + Abfrage
// über die eigene API-Route app/api/strassenroute (OSRM auf dem Hetzner-
// Server). Gibt null zurück, wenn kein Routenserver erreichbar ist - dann
// zeichnen die Seiten wie bisher Luftlinie.

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { TAGESARTEN, fahrerStandId, fahrtFolge } from "@/lib/vertrieb";
import type { VtStand, VtStandZeit, VtTagesart, VtTour, VtTourStand } from "@/lib/types";
import { getSupabaseClient } from "@/lib/supabase/client";
import { hofAusArea } from "@/lib/strassenrouteKern";
import { rueckwegFolge } from "@/lib/tourRueckweg";
import type { StrassenrouteAntwort } from "@/app/api/strassenroute/route";

export type Strassenroute = StrassenrouteAntwort;
export type LngLat = [number, number];

export { hofAusArea } from "@/lib/strassenrouteKern";

let hofPromise: Promise<LngLat | null> | null = null;
export function hofHolen(): Promise<LngLat | null> {
  hofPromise ??= (async () => {
    const { data, error } = await getSupabaseClient().rpc("vt_hof_area");
    return error ? null : hofAusArea(data as string | null);
  })();
  return hofPromise;
}

const cache = new Map<string, Promise<Strassenroute | null>>();
export const routenSchluessel = (punkte: LngLat[]) => punkte.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");

export function strassenrouteHolen(punkte: LngLat[]): Promise<Strassenroute | null> {
  if (punkte.length < 2) return Promise.resolve(null);
  const key = routenSchluessel(punkte);
  let p = cache.get(key);
  if (!p) {
    p = apiFetch("/api/strassenroute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ punkte }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<Strassenroute>) : null))
      .catch(() => null);
    // Fehler nicht dauerhaft merken - beim nächsten Mal neu versuchen
    p.then((r) => {
      if (!r) cache.delete(key);
    });
    cache.set(key, p);
  }
  return p;
}

export const kmText = (meter: number) => `${(meter / 1000).toLocaleString("de-DE", { maximumFractionDigits: meter < 10000 ? 1 : 0 })} km`;
export function minutenText(sekunden: number): string {
  const m = Math.round(sekunden / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// Aus-/Einladezeit je Halt steht am Stand (vt_stand.ausladen_min, Nutzer
// 2026-12-03); dieser Wert gilt nur, falls die Spalte noch fehlt.
export const AUSLADEN_STANDARD = 15;
export const ausladenMin = (s: { ausladen_min?: number | null } | undefined) => s?.ausladen_min ?? AUSLADEN_STANDARD;

// Ankunft je Halt: Abfahrt am Hof + Fahrzeit bis dahin + Ausladezeit aller
// vorherigen Halte. route.abschnitte[0] = Hof -> 1. Halt.
// ausladen[i] = Minuten am Halt i. Ergebnis "HH:MM" je Halt (oder null ohne
// Abfahrt/Route).
export function ankunftZeiten(abfahrt: string | null, route: Strassenroute | null, ausladen: number[]): (string | null)[] {
  const anzahl = ausladen.length;
  if (!abfahrt || !route || route.abschnitte.length !== anzahl) return Array(anzahl).fill(null);
  const [h, m] = abfahrt.split(":").map(Number);
  let sek = h * 3600 + m * 60;
  return route.abschnitte.map((a, i) => {
    sek += a.sekunden + (i > 0 ? ausladen[i - 1] * 60 : 0);
    const min = Math.round(sek / 60);
    return `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  });
}

// Straßenroute je Tour ab Hof (Touren-Seite, Grundplan), in Fahrtreihenfolge
// (fahrtFolge) - Ankunftszeiten deshalb ebenfalls über fahrtFolge zuordnen. Touren mit einem
// Stand ohne Position bekommen keine Route.
export function useTourRouten(touren: VtTour[], tourStaende: VtTourStand[], staende: VtStand[]) {
  const [hof, setHof] = useState<LngLat | null>(null);
  const [routen, setRouten] = useState<Map<number, Strassenroute | null>>(new Map());
  useEffect(() => {
    hofHolen().then(setHof);
  }, []);
  useEffect(() => {
    if (!hof) return;
    const standPos = new Map(staende.filter((s) => s.lat !== null && s.lng !== null).map((s) => [s.id, [s.lng!, s.lat!] as LngLat]));
    let abbruch = false;
    for (const t of touren) {
      // Fahrtreihenfolge: Fahrer-Stand immer als letzter Halt
      const pts = fahrtFolge(tourStaende.filter((x) => x.tour_id === t.id)).map((x) => standPos.get(x.stand_id));
      if (!pts.length || pts.some((p) => !p)) continue;
      strassenrouteHolen([hof, ...(pts as LngLat[])]).then((r) => {
        if (!abbruch) setRouten((alt) => new Map(alt).set(t.id, r));
      });
    }
    return () => {
      abbruch = true;
    };
  }, [hof, touren, tourStaende, staende]);
  return { hof, routen };
}

// Rückweg-Routen (Vorschlag #22): Fahrer-Stand → alle übrigen Stände in
// umgekehrter Hinweg-Reihenfolge (rueckwegFolge) → Hof. Nur abfragen, wenn die Rückweg-Ansicht aktiv ist.
export function useTourRueckRouten(touren: VtTour[], tourStaende: VtTourStand[], staende: VtStand[], aktiv: boolean) {
  const [hof, setHof] = useState<LngLat | null>(null);
  const [routen, setRouten] = useState<Map<number, Strassenroute | null>>(new Map());
  useEffect(() => {
    if (aktiv) hofHolen().then(setHof);
  }, [aktiv]);
  useEffect(() => {
    if (!aktiv || !hof) return;
    const standPos = new Map(staende.filter((s) => s.lat !== null && s.lng !== null).map((s) => [s.id, [s.lng!, s.lat!] as LngLat]));
    let abbruch = false;
    for (const t of touren) {
      const eintraege = tourStaende.filter((x) => x.tour_id === t.id).sort((a, b) => a.reihenfolge - b.reihenfolge);
      const fahrer = fahrerStandId(eintraege);
      const folge = rueckwegFolge(eintraege, fahrer);
      if (!folge.length) continue;
      const pts = folge.map((x) => standPos.get(x.stand_id));
      if (pts.some((p) => !p)) continue;
      strassenrouteHolen([...(pts as LngLat[]), hof]).then((r) => {
        if (!abbruch) setRouten((alt) => new Map(alt).set(t.id, r));
      });
    }
    return () => {
      abbruch = true;
    };
  }, [aktiv, hof, touren, tourStaende, staende]);
  return routen;
}

// früheste Öffnung eines Stands an den Tagen der Tagesart ("HH:MM")
export function fruehesteOeffnung(zeiten: VtStandZeit[], standId: number, tagesart: VtTagesart): string | null {
  const tage = TAGESARTEN.find((x) => x.wert === tagesart)!.tage;
  const v = zeiten.filter((z) => z.stand_id === standId && tage.includes(z.wochentag)).map((z) => z.von.slice(0, 5));
  return v.length ? v.sort()[0] : null;
}
