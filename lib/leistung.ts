// Leistungshistorie je Person und Saison (Nutzer-Wunsch 2026-11-30):
// Spargel, Erdbeeren, Zuckermais gegen den Schnitt am selben Tag, dazu
// Aufenthaltsdauer und Null-Stunden-Tage. Daten aus der Sicht
// personal_leistung_saison (migration_2026-11-30_leistungshistorie.sql),
// Recht personal.leistung:L (nur HR und Geschäftsführung).
//
// Die App bewertet nur und zeigt an - entschieden wird von Hand
// (keine automatische Aussortierung, DSGVO Art. 22).

import { getSupabaseClient } from "@/lib/supabase/client";
import { formatMenge } from "@/lib/format";

export interface LeistungSaison {
  employee_id: string;
  saison_jahr: number;
  spargel_tage: number | null;
  spargel_kg: number | null;
  spargel_stunden: number | null;
  spargel_leistung: number | null;
  erdbeeren_tage: number | null;
  erdbeeren_steigen: number | null;
  erdbeeren_stunden: number | null;
  erdbeeren_leistung: number | null;
  zuckermais_tage: number | null;
  zuckermais_kisten: number | null;
  zuckermais_stunden: number | null;
  zuckermais_leistung: number | null;
  zuckermais_nacharbeit: number | null;
  zuckermais_kisten_geprueft: number | null;
  zuckermais_nacharbeit_prozent: number | null;
  erster_tag: string | null;
  letzter_tag: string | null;
  aufenthalt_tage: number | null;
  arbeitstage: number | null;
  tage_an_arbeitstagen: number | null;
  null_tage: number | null;
  null_quote: number | null;
}

// Schwellen (bei Bedarf hier anpassen)
export const LEISTUNG = {
  gruen: 100, // ab hier grün (% vom Schnitt am selben Tag)
  rot: 85, // darunter rot, dazwischen gelb
  minTage: 10, // weniger Erntetage: "zu wenig Daten", keine Ampel
  minTageMais: 5,
  aufenthaltMin: 30, // weniger Tage da = vorzeitig gegangen
  nullGelb: 10, // % Null-Stunden-Tage an Arbeitstagen
  nullRot: 20,
  nullMinTage: 10,
  nacharbeitGelb: 10, // % Nacharbeit an den eigenen Kisten
  nacharbeitRot: 20,
  nacharbeitMinKisten: 20,
};

export type Ton = "gruen" | "gelb" | "rot" | "grau";
const RANG: Record<Ton, number> = { grau: 0, gruen: 1, gelb: 2, rot: 3 };
export const schlechter = (a: Ton, b: Ton): Ton => (RANG[b] > RANG[a] ? b : a);

export interface Signal {
  art: "spargel" | "erdbeeren" | "zuckermais" | "nacharbeit" | "aufenthalt" | "null";
  titel: string;
  wert: string; // kurz, z. B. "78 %"
  detail: string; // für Tooltip/Tabelle
  ton: Ton;
}

const zahl = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const pct = (x: number) => `${formatMenge(x, 0)} %`;

function leistungTon(wert: number): Ton {
  return wert >= LEISTUNG.gruen ? "gruen" : wert < LEISTUNG.rot ? "rot" : "gelb";
}

function kultur(
  art: Signal["art"],
  titel: string,
  wert: number | null,
  tage: number | null,
  menge: string,
  minTage: number
): Signal | null {
  if (!tage) return null;
  if (wert === null || tage < minTage)
    return { art, titel, wert: `${tage} T.`, detail: `${titel}: ${tage} Tage, ${menge} – zu wenig Tage für eine Bewertung (ab ${minTage})`, ton: "grau" };
  return { art, titel, wert: pct(wert), detail: `${titel}: ${pct(wert)} vom Schnitt am selben Tag · ${tage} Tage, ${menge}`, ton: leistungTon(wert) };
}

// Bewertung einer Saison. heute (YYYY-MM-DD) für die laufende Saison:
// wer noch da ist, ist nicht "vorzeitig gegangen".
export function signaleSaison(s: LeistungSaison, heute: string): Signal[] {
  const out: Signal[] = [];
  const sp = kultur("spargel", "Spargel", zahl(s.spargel_leistung), zahl(s.spargel_tage), `${formatMenge(zahl(s.spargel_kg), 0)} kg`, LEISTUNG.minTage);
  const eb = kultur("erdbeeren", "Erdbeeren", zahl(s.erdbeeren_leistung), zahl(s.erdbeeren_tage), `${formatMenge(zahl(s.erdbeeren_steigen), 0)} Steigen (Leistung mit Sut)`, LEISTUNG.minTage);
  const zm = kultur("zuckermais", "Zuckermais", zahl(s.zuckermais_leistung), zahl(s.zuckermais_tage), `${formatMenge(zahl(s.zuckermais_kisten), 0)} Kisten`, LEISTUNG.minTageMais);
  for (const x of [sp, eb, zm]) if (x) out.push(x);

  const na = zahl(s.zuckermais_nacharbeit_prozent);
  const geprueft = zahl(s.zuckermais_kisten_geprueft) ?? 0;
  if (na !== null && geprueft > 0) {
    const genug = geprueft >= LEISTUNG.nacharbeitMinKisten;
    out.push({
      art: "nacharbeit",
      titel: "Mais-Nacharbeit",
      wert: `${formatMenge(na, 0)} %`,
      detail: `Zuckermais-Nacharbeit: ${formatMenge(zahl(s.zuckermais_nacharbeit), 0)} von ${formatMenge(geprueft, 0)} Kisten (${formatMenge(na, 1)} %)${genug ? "" : " – zu wenig Kisten für eine Bewertung"}`,
      ton: !genug ? "grau" : na >= LEISTUNG.nacharbeitRot ? "rot" : na >= LEISTUNG.nacharbeitGelb ? "gelb" : "gruen",
    });
  }

  const auf = zahl(s.aufenthalt_tage);
  if (auf !== null && s.letzter_tag) {
    const laeuft = s.letzter_tag >= tageVor(heute, 3);
    const kurz = auf < LEISTUNG.aufenthaltMin;
    out.push({
      art: "aufenthalt",
      titel: "Aufenthalt",
      wert: `${auf} T.`,
      detail: `Aufenthalt ${datumKurz(s.erster_tag)}–${datumKurz(s.letzter_tag)}: ${auf} Tage${laeuft ? " (noch da)" : kurz ? ` – unter ${LEISTUNG.aufenthaltMin} Tagen, vorzeitig gegangen` : ""}`,
      ton: laeuft ? "grau" : kurz ? "rot" : "gruen",
    });
  }

  const nq = zahl(s.null_quote);
  const basis = zahl(s.tage_an_arbeitstagen) ?? 0;
  if (basis > 0) {
    const genug = basis >= LEISTUNG.nullMinTage;
    const q = nq ?? 0;
    out.push({
      art: "null",
      titel: "0-Std.-Tage",
      wert: `${zahl(s.null_tage) ?? 0}`,
      detail: `${zahl(s.null_tage) ?? 0} Tage mit 0 Stunden an ${basis} Tagen, an denen die Mehrheit gearbeitet hat (${formatMenge(q, 0)} %)${genug ? "" : " – zu wenig Tage für eine Bewertung"}`,
      ton: !genug ? "grau" : q >= LEISTUNG.nullRot ? "rot" : q >= LEISTUNG.nullGelb ? "gelb" : "gruen",
    });
  }
  return out;
}

export function gesamtTon(signale: Signal[]): Ton {
  return signale.reduce<Ton>((t, s) => schlechter(t, s.ton), "grau");
}

function tageVor(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
const datumKurz = (d: string | null) => (d ? `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.` : "–");

// Lädt die Leistungshistorie für die angegebenen Personen (in Blöcken,
// damit die URL nicht zu lang wird). Ohne Recht liefert die Sicht nichts.
export async function leistungLaden(employeeIds: string[]): Promise<{ daten: Record<string, LeistungSaison[]>; fehler: string | null }> {
  const ids = Array.from(new Set(employeeIds.filter(Boolean)));
  const daten: Record<string, LeistungSaison[]> = {};
  if (ids.length === 0) return { daten, fehler: null };
  const sb = getSupabaseClient();
  let fehler: string | null = null;
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await sb
      .from("personal_leistung_saison")
      .select("*")
      .in("employee_id", ids.slice(i, i + 150))
      .order("saison_jahr", { ascending: false });
    if (error) {
      fehler = error.message;
      break;
    }
    for (const z of (data as LeistungSaison[]) ?? []) (daten[z.employee_id] ??= []).push(z);
  }
  return { daten, fehler };
}
