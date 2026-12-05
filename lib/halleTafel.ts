// Tourentafel für den Bildschirm in der Logistikhalle (Nutzer 2026-12-05).
//
// Daten kommen aus vt_halle_tafel (Migration 2026-12-05, nur mit Anzeige-
// Schlüssel): Tagesplan von heute + letzte GPS-Position und Hof-Ereignisse
// der Tourfahrzeuge. Hier wird daraus die Tafel berechnet - reine Funktion,
// damit sie ohne Browser testbar ist.
//
// Status aus dem GPS:
//   - "abgefahren"  = Fahrzeug hat heute den Hof verlassen (Traccar-Geofence
//                     ist_hof). Ausfahrten mehr als 90 min vor der geplanten
//                     Abfahrt zählen nicht (Tanken, Rangieren).
//   - "zurück"      = nach der Abfahrt wieder in den Hof gefahren.
//   - "an <Stand>"  = steht im Umkreis eines Stands der Tour.
//   - ohne Hof-Ereignis, aber weit weg vom Hof nach der Abfahrtszeit:
//     ebenfalls abgefahren (Zeit unbekannt).

import { ausserhalbSaison, grundplanAm, tagesplanBerechnen, type Fahrzeug, type TagesTour, type Tagesplan } from "@/lib/tagesplan";
import { hofAusArea } from "@/lib/strassenrouteKern";
import { tourZusatz } from "@/lib/vertrieb";
import type {
  VtAbwesenheit,
  VtFeiertag,
  VtGrundplan,
  VtGrundplanWechsel,
  VtStand,
  VtStandSaison,
  VtStandZeit,
  VtTagAenderung,
  VtTour,
  VtTourStand,
  VtTourTag,
} from "@/lib/types";

export interface HalleDaten {
  jetzt: string;
  heute: string;
  feiertage: VtFeiertag[];
  staende: Pick<VtStand, "id" | "nummer" | "name" | "lat" | "lng" | "radius_m" | "aktiv" | "ausladen_min">[];
  zeiten: VtStandZeit[];
  standSaison: VtStandSaison[];
  touren: Omit<VtTour, "notiz">[];
  tourStaende: VtTourStand[];
  tourTage: Omit<VtTourTag, "notiz">[];
  grundplan: VtGrundplan[];
  wechsel: VtGrundplanWechsel[];
  aenderungen: Omit<VtTagAenderung, "notiz" | "geaendert_am">[];
  abwesenheiten: Omit<VtAbwesenheit, "grund">[];
  personen: { id: string; kurz: string }[];
  fahrzeuge: Fahrzeug[];
  positionen: { fahrzeug_id: number; zeitpunkt: string; lat: number; lng: number; speed_kmh: number | null; bewegung: boolean | null }[];
  hofEreignisse: { fahrzeug_id: number; typ: "geofenceEnter" | "geofenceExit"; zeitpunkt: string }[];
  hofArea: string | null;
}

export type TafelStatusArt = "hof" | "verspaetet" | "unterwegs" | "stand" | "zurueck" | "kein_gps" | "kein_fahrzeug";
export interface TafelStatus {
  art: TafelStatusArt;
  text: string;
  // GPS-Stand älter als 15 min
  gpsAlt: string | null;
}
export type HinweisArt = "fehler" | "anders" | "info";
export interface TafelZeile {
  tourId: number;
  nummer: number;
  ziel: string; // Fahrer-Stand (+ freier Tourname)
  abfahrt: string | null; // "6:30"
  abfahrtGeaendert: boolean;
  fahrzeug: string;
  fahrzeugGeaendert: boolean;
  fahrer: string | null;
  fahrerGeaendert: boolean;
  status: TafelStatus;
  abgefahren: boolean;
  abgefahrenUm: string | null; // "6:52"
  sortierZeit: number; // Abfahrt in min (für Reihenfolge), sonst 9999
  hinweise: { art: HinweisArt; text: string }[];
  halte: { platz: number; stand: string; wer: string | null; nurWare: boolean; fahrer: boolean }[];
}
export interface TafelPerson {
  name: string;
  tour: number | null;
  ziel: string | null;
  platz: number | null;
  stand: string;
  fahrer: boolean;
  ab: string | null; // fängt erst nachmittags an
  abwesend: boolean;
}
export interface Tafel {
  datum: string;
  feiertag: string | null;
  offen: TafelZeile[];
  abgefahren: TafelZeile[];
  personen: TafelPerson[];
}

const TZ = "Europe/Berlin";
export function uhrzeit(iso: string | Date): string {
  return new Date(iso).toLocaleTimeString("de-DE", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}
// Minuten seit Mitternacht (Berlin)
export function minutenBerlin(d: Date): number {
  const t = d.toLocaleTimeString("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function minutenAus(zeit: string | null): number | null {
  if (!zeit) return null;
  const [h, m] = zeit.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}
function zeitKurz(zeit: string | null): string | null {
  const m = minutenAus(zeit);
  return m == null ? null : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
export function abstandM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}

const VORLAUF_MIN = 90; // so lange vor der Abfahrt zählt ein Verlassen des Hofs schon
const HOF_RADIUS_M = 400; // ohne Hof-Ereignis: weiter weg = nicht mehr am Hof
const STAND_RADIUS_M = 150; // Mindest-Umkreis "an Stand"
const GPS_ALT_MIN = 15;
const VERSPAETET_MIN = 10;
const OHNE_GPS_WEG_MIN = 30; // Touren ohne GPS wandern so lange nach der Abfahrt in die Abgefahren-Spalte

export function tagesplanAusHalle(d: HalleDaten): Tagesplan {
  const staende = d.staende.map((s) => ({ ...s, adresse: null, notiz: null }) as VtStand);
  return tagesplanBerechnen({
    datum: d.heute,
    feiertage: d.feiertage,
    grundplan: grundplanAm(d.grundplan, d.wechsel, Number(d.heute.slice(0, 4)), d.heute),
    zeiten: d.zeiten,
    aenderungen: d.aenderungen.map((a) => ({ ...a, notiz: null, geaendert_am: "" })),
    abwesenheiten: d.abwesenheiten.map((a) => ({ ...a, grund: null })),
    staende,
    touren: d.touren.map((t) => ({ ...t, notiz: null })),
    tourStaende: d.tourStaende,
    tourTage: d.tourTage.map((t) => ({ ...t, notiz: null })),
    fahrzeuge: d.fahrzeuge,
    standSaison: d.standSaison,
  });
}

function fahrzeugText(f: Fahrzeug | null): string {
  if (!f) return "—";
  return f.kennzeichen ? `${f.bezeichnung} · ${f.kennzeichen}` : f.bezeichnung;
}

export function tafelBerechnen(d: HalleDaten, jetzt: Date): Tafel {
  const tp = tagesplanAusHalle(d);
  const name = new Map(d.personen.map((p) => [p.id, p.kurz]));
  const wer = (id: string | null) => (id ? name.get(id) ?? "?" : null);
  const pos = new Map(d.positionen.map((p) => [p.fahrzeug_id, p]));
  const hof = hofAusArea(d.hofArea);
  const jetztMin = minutenBerlin(jetzt);

  const zeilen: TafelZeile[] = tp.touren.map((t) => zeileBerechnen(t));

  function zeileBerechnen(t: TagesTour): TafelZeile {
    const fh = t.halte.find((h) => h.fahrerStand) ?? null;
    const abfahrtMin = minutenAus(t.abfahrt);
    // Nur Abweichungen vom Grundplan (Nutzer 2026-12-05): Vertretung,
    // Ausfall, Stand heute zu, Fahrzeugwechsel, andere Abfahrt - nichts,
    // was schon im Grundplan so steht (z. B. dauerhaft unbesetzt).
    const hinweise: TafelZeile["hinweise"] = [];
    if (t.fahrzeugGeaendert) {
      const vorher = d.fahrzeuge.find((f) => f.id === t.tour.fahrzeug_id) ?? null;
      hinweise.push({ art: "anders", text: `Fahrzeug heute ${t.fahrzeug?.bezeichnung ?? "keins"}${vorher ? ` statt ${vorher.bezeichnung}` : ""}` });
    }
    if (t.abfahrtGeaendert) hinweise.push({ art: "anders", text: `Abfahrt heute ${zeitKurz(t.abfahrt) ?? "offen"}${t.tour.abfahrt ? ` statt ${zeitKurz(t.tour.abfahrt)}` : ""}` });
    for (const h of t.halte) {
      const je = (f: TagesTour["halte"][number]["vm"]): string | null => {
        if (f.zu) return f.grundEmp || f.offen ? `${h.stand.name} heute geschlossen` : null;
        if (f.aenderung && f.emp !== f.grundEmp) {
          if (!f.emp) return f.grundEmp ? `${h.stand.name}: ${wer(f.grundEmp)} fällt aus` : null;
          return f.grundEmp ? `${h.stand.name}: ${wer(f.emp)} statt ${wer(f.grundEmp)}` : `${h.stand.name}: heute ${wer(f.emp)}`;
        }
        if (f.emp && f.abwesend) return `${h.stand.name}: ${wer(f.emp)} fällt aus`;
        return null;
      };
      const vm = h.vm.offen || h.vm.zu ? je(h.vm) : null;
      const nm = h.nm.offen || h.nm.zu ? je(h.nm) : null;
      if (vm && vm === nm) hinweise.push({ art: "anders", text: vm });
      else {
        if (vm) hinweise.push({ art: "anders", text: h.nm.offen ? `${vm} (vorm.)` : vm });
        if (nm) hinweise.push({ art: "anders", text: h.vm.offen ? `${nm} (nachm.)` : nm });
      }
    }
    const fahrerGeaendert = !!fh && (!!fh.vm.aenderung || (!fh.vm.offen && !!fh.nm.aenderung));

    // --- GPS-Status ------------------------------------------------------
    let status: TafelStatus;
    let abgefahren = false;
    let abgefahrenUm: string | null = null;
    const fz = t.fahrzeug;
    if (!fz) {
      status = { art: "kein_fahrzeug", text: "kein Fahrzeug", gpsAlt: null };
    } else {
      const p = pos.get(fz.id) ?? null;
      const gpsAlt = p && jetzt.getTime() - new Date(p.zeitpunkt).getTime() > GPS_ALT_MIN * 60000 ? uhrzeit(p.zeitpunkt) : null;
      const ab = abfahrtMin == null ? -Infinity : abfahrtMin - VORLAUF_MIN;
      const ev = d.hofEreignisse.filter((e) => e.fahrzeug_id === fz.id && minutenBerlin(new Date(e.zeitpunkt)) >= ab);
      const raus = ev.filter((e) => e.typ === "geofenceExit");
      const ersteRaus = raus[0] ?? null;
      const letzteRein = [...ev].reverse().find((e) => e.typ === "geofenceEnter") ?? null;
      const letztesEv = ev[ev.length - 1] ?? null;
      const weitWeg = !!p && !!hof && abstandM({ lat: p.lat, lng: p.lng }, { lat: hof[1], lng: hof[0] }) > HOF_RADIUS_M;
      if (ersteRaus) {
        abgefahren = true;
        abgefahrenUm = uhrzeit(ersteRaus.zeitpunkt);
      } else if (weitWeg && abfahrtMin != null && jetztMin >= ab) {
        abgefahren = true; // ohne Hof-Ereignis, Zeit unbekannt
      }
      if (abgefahren && letztesEv?.typ === "geofenceEnter" && letzteRein && ersteRaus) {
        status = { art: "zurueck", text: `zurück ${uhrzeit(letzteRein.zeitpunkt)}`, gpsAlt: null };
      } else if (abgefahren) {
        const an = p
          ? t.halte.find((h) => h.stand.lat != null && h.stand.lng != null && abstandM(p, { lat: h.stand.lat, lng: h.stand.lng }) <= Math.max(h.stand.radius_m ?? 0, STAND_RADIUS_M))
          : null;
        status = an ? { art: "stand", text: `an ${an.stand.name}`, gpsAlt } : { art: "unterwegs", text: "unterwegs", gpsAlt };
      } else if (!p) {
        status = { art: "kein_gps", text: "kein GPS", gpsAlt: null };
        if (abfahrtMin != null && jetztMin > abfahrtMin + OHNE_GPS_WEG_MIN) {
          abgefahren = true;
          abgefahrenUm = `${zeitKurz(t.abfahrt)} lt. Plan`;
        }
      } else if (abfahrtMin != null && jetztMin > abfahrtMin + VERSPAETET_MIN) {
        status = { art: "verspaetet", text: `am Hof · ${jetztMin - abfahrtMin} min über Zeit`, gpsAlt };
      } else {
        status = { art: "hof", text: "am Hof", gpsAlt };
      }
    }

    return {
      tourId: t.tour.id,
      nummer: t.tour.nummer,
      ziel: tourZusatz(t.tour.name, fh?.stand.name ?? null) || "—",
      abfahrt: zeitKurz(t.abfahrt),
      abfahrtGeaendert: t.abfahrtGeaendert,
      fahrzeug: fahrzeugText(fz),
      fahrzeugGeaendert: t.fahrzeugGeaendert,
      fahrer: wer(t.fahrer),
      fahrerGeaendert,
      status,
      abgefahren,
      abgefahrenUm,
      sortierZeit: abfahrtMin ?? 9999,
      hinweise,
      halte: t.halte.map((h) => ({
        platz: h.platz,
        stand: h.stand.name,
        wer: wer(h.vm.emp ?? h.nm.emp),
        nurWare: h.nur_ware,
        fahrer: h.fahrerStand,
      })),
    };
  }

  // Wer fährt wo mit (wie die Personenliste auf dem Tagesplan)
  const personen = new Map<string, TafelPerson>();
  for (const t of tp.touren) {
    const ziel = zeilen.find((z) => z.tourId === t.tour.id)?.ziel ?? null;
    for (const h of t.halte)
      for (const f of [h.vm, h.nm])
        if (f.emp && !f.zu && !personen.has(f.emp))
          personen.set(f.emp, {
            name: wer(f.emp)!,
            tour: t.tour.nummer,
            ziel,
            platz: h.platz,
            stand: h.stand.name,
            fahrer: t.fahrer === f.emp,
            ab: f.halbtag === "NM" && h.vm.emp !== f.emp ? zeitKurz(f.von) : null,
            abwesend: !!f.abwesend,
          });
  }
  for (const o of tp.ohneTour) {
    if (ausserhalbSaison(d.standSaison, o.stand.id, d.heute)) continue;
    for (const f of [o.vm, o.nm])
      if (f.emp && !f.zu && !personen.has(f.emp))
        personen.set(f.emp, { name: wer(f.emp)!, tour: null, ziel: null, platz: null, stand: o.stand.name, fahrer: false, ab: f.halbtag === "NM" && o.vm.emp !== f.emp ? zeitKurz(f.von) : null, abwesend: !!f.abwesend });
  }

  const nachZeit = (a: TafelZeile, b: TafelZeile) => a.sortierZeit - b.sortierZeit || a.nummer - b.nummer;
  return {
    datum: d.heute,
    feiertag: tp.feiertag?.name ?? null,
    offen: zeilen.filter((z) => !z.abgefahren).sort(nachZeit),
    // neueste Abfahrt oben
    abgefahren: zeilen.filter((z) => z.abgefahren).sort((a, b) => nachZeit(b, a)),
    personen: [...personen.values()].sort((a, b) => a.name.localeCompare(b.name, "de")),
  };
}
