// NUR SERVER: täglicher automatischer Google-Abgleich (Nutzer 2026-12-04).
//
// Läuft ohne angemeldeten Nutzer (Vercel Cron) bzw. als Probelauf auf
// Admin-Knopfdruck. Zugriff auf die Datenbank NUR über die zwei Funktionen
// google_auto_daten / google_auto_protokoll, abgesichert mit CRON_SECRET (nur
// Vercel-Umgebung; in der Datenbank steht nur dessen Hash) - kein Supabase-
// Generalschlüssel.
//
// Sicherheitsgurte:
//  - sendet nur, wo Google wirklich abweicht, und nur das abweichende Feld
//    (Zeiten bzw. Status);
//  - weichen mehr Stände ab als google_auto.max_aenderungen, wird NICHTS
//    gesendet und der Lauf als "gestoppt" gemeldet (z. B. Tippfehler bei
//    Eröffnung für alle Stände).

import { createHash } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { abgleichUnterschiede, googleSollBerechnen, googleStandortId, googleZuSoll, sollZuGoogle, type GoogleLocation, type GoogleSoll } from "@/lib/googleAbgleich";
import { alleStandorte, entschluesseln, standortAendern, zugriffstokenAus } from "@/lib/googleServer";
import type { VtFeiertag, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";

export function cronGeheimnis(): string {
  const s = process.env.CRON_SECRET ?? "";
  if (s.length < 32) throw new Error("CRON_SECRET fehlt in der Vercel-Umgebung oder ist kürzer als 32 Zeichen.");
  return s;
}
export function cronHash(): string {
  return createHash("sha256").update(cronGeheimnis(), "utf8").digest("hex");
}

type Daten = {
  heute: string;
  aktiv: boolean;
  max: number;
  token: string | null;
  staende: { id: number; nummer: number; name: string; google_id: string }[];
  zeiten: VtStandZeit[];
  saison: VtStandSaison[];
  feiertage: VtFeiertag[];
  aenderungen: VtTagAenderung[];
};

export interface LaufErgebnis {
  zeit: string;
  probelauf: boolean;
  ausgeloest: "zeitplan" | "hand";
  geprueft: number;
  abweichend: number;
  gesendet: number;
  fehler: number;
  gestoppt: string | null;
  details: { stand: string; meldung: string; ok: boolean }[];
}

function anonClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase-Konfiguration fehlt.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function taeglicherAbgleich(o: { probelauf: boolean; ausgeloest: "zeitplan" | "hand" }): Promise<LaufErgebnis | { uebersprungen: string }> {
  const geheim = cronGeheimnis();
  const sb = anonClient();
  const { data, error } = await sb.rpc("google_auto_daten", { p_schluessel: geheim });
  if (error) throw new Error(error.message);
  const d = data as Daten | null;
  if (!d) return { uebersprungen: "Automatik nicht eingerichtet (Schlüssel passt nicht)." };
  // Ausgeschaltet: trotzdem den Stand bei Google lesen und merken (für die
  // Aktualitäts-Anzeige in der Stände-Liste), aber nichts senden und nichts
  // protokollieren.
  const nurLesen = !d.aktiv && !o.probelauf;

  const lauf: LaufErgebnis = {
    zeit: new Date().toISOString(),
    probelauf: o.probelauf,
    ausgeloest: o.ausgeloest,
    geprueft: d.staende.length,
    abweichend: 0,
    gesendet: 0,
    fehler: 0,
    gestoppt: null,
    details: [],
  };
  const eintraege: { stand_id: number; ok: boolean; meldung: string; gesendet?: object; soll?: GoogleSoll }[] = [];
  const speichern = async () => {
    const { error: e } = await sb.rpc("google_auto_protokoll", {
      p_schluessel: geheim,
      p_lauf: { ...lauf, details: lauf.details.slice(0, 60) },
      p_eintraege: eintraege,
    });
    if (e) throw new Error(e.message);
  };

  if (nurLesen && !d.token) return { uebersprungen: "Automatik ist ausgeschaltet; nicht mit Google verbunden." };
  if (!d.token) {
    lauf.gestoppt = "Die App ist nicht mit Google verbunden.";
    await speichern();
    return lauf;
  }
  const z = entschluesseln<{ rt: string }>(d.token);
  if (nurLesen && !z?.rt) return { uebersprungen: "Automatik ist ausgeschaltet; Google-Zugang nicht lesbar." };
  if (!z?.rt) {
    lauf.gestoppt = "Google-Zugang nicht lesbar - bitte neu verbinden.";
    await speichern();
    return lauf;
  }

  let token: string;
  let orte: Map<string, GoogleLocation>;
  try {
    token = await zugriffstokenAus(z.rt);
    orte = new Map((await alleStandorte<GoogleLocation>(token)).map((l) => [googleStandortId(l.name), l]));
  } catch (e) {
    if (nurLesen) return { uebersprungen: `Automatik ist ausgeschaltet; Google nicht lesbar (${(e as Error).message.slice(0, 200)}).` };
    lauf.gestoppt = (e as Error).message.slice(0, 300);
    await speichern();
    return lauf;
  }

  // Zuletzt bei Google gelesener Stand je Stand (vt_google_ist)
  const ist = new Map<number, { stand_id: number; google_id: string; ist: GoogleSoll }>();
  for (const s of d.staende) {
    const loc = orte.get(s.google_id);
    if (loc) ist.set(s.id, { stand_id: s.id, google_id: s.google_id, ist: googleZuSoll(loc, d.heute) });
  }
  const istSpeichern = async () => {
    // ohne Migration 2026-12-04e nur still überspringen - der Abgleich selbst läuft weiter
    await sb.rpc("google_auto_ist", { p_schluessel: geheim, p_ist: [...ist.values()] });
  };
  if (nurLesen) {
    await istSpeichern();
    return { uebersprungen: `Automatik ist ausgeschaltet - nur gelesen (${ist.size} Stände).` };
  }

  // Was weicht ab?
  const plan: { s: Daten["staende"][number]; soll: GoogleSoll; zeitenAnders: boolean; statusAnders: boolean; unterschiede: string[] }[] = [];
  for (const s of d.staende) {
    const loc = orte.get(s.google_id);
    if (!loc) {
      lauf.fehler++;
      lauf.details.push({ stand: `${s.nummer} ${s.name}`, ok: false, meldung: "Google-Standort nicht (mehr) im Konto gefunden." });
      eintraege.push({ stand_id: s.id, ok: false, meldung: "Google-Standort nicht gefunden." });
      continue;
    }
    const zeiten = d.zeiten.filter((x) => x.stand_id === s.id);
    const soll = googleSollBerechnen({
      heute: d.heute,
      zeiten,
      standSaison: d.saison.filter((x) => x.stand_id === s.id),
      feiertage: d.feiertage,
      aenderungen: d.aenderungen.filter((x) => x.stand_id === s.id).map((a) => ({ ...a, employee_id: null, notiz: null, geaendert_am: "" })),
    }).soll;
    const ist = googleZuSoll(loc, d.heute);
    const unterschiede = abgleichUnterschiede(soll, ist, d.heute, "bei Google");
    if (!unterschiede.length) continue;
    const statusAnders = soll.status !== ist.status;
    const zeitenAnders = zeiten.length > 0 && (JSON.stringify(soll.woche) !== JSON.stringify(ist.woche) || unterschiede.some((u) => u.startsWith("Sondertag")));
    if (!statusAnders && !zeitenAnders) continue;
    plan.push({ s, soll, zeitenAnders, statusAnders, unterschiede });
  }
  lauf.abweichend = plan.length;

  if (plan.length > d.max) {
    lauf.gestoppt = `${plan.length} Stände weichen ab - mehr als die Obergrenze von ${d.max}. Nichts gesendet; bitte auf der Google-Seite prüfen.`;
    for (const p of plan.slice(0, 60)) lauf.details.push({ stand: `${p.s.nummer} ${p.s.name}`, ok: false, meldung: p.unterschiede.slice(0, 3).join(" · ") });
    await istSpeichern();
    await speichern();
    return lauf;
  }

  for (const p of plan) {
    const felder = sollZuGoogle(p.soll, d.heute);
    try {
      if (p.zeitenAnders) await standortAendern(token, p.s.google_id, "regularHours,specialHours", felder, o.probelauf);
      if (p.statusAnders) await standortAendern(token, p.s.google_id, "openInfo.status", { openInfo: { status: p.soll.status } }, o.probelauf);
      lauf.gesendet++;
      // Google hat angenommen: der neue Stand dort ist das Gesendete
      if (!o.probelauf) {
        const alt = ist.get(p.s.id);
        if (alt) ist.set(p.s.id, { ...alt, ist: { ...alt.ist, ...(p.zeitenAnders ? { woche: p.soll.woche, sondertage: p.soll.sondertage } : {}), ...(p.statusAnders ? { status: p.soll.status } : {}) } });
      }
      const meldung = `${o.probelauf ? "Probelauf ok" : "Gesendet"}: ${p.unterschiede.slice(0, 3).join(" · ")}`;
      lauf.details.push({ stand: `${p.s.nummer} ${p.s.name}`, ok: true, meldung });
      eintraege.push({
        stand_id: p.s.id,
        ok: true,
        meldung: `Automatik: ${meldung}`,
        gesendet: { ...(p.zeitenAnders ? felder : {}), ...(p.statusAnders ? { openInfo: { status: p.soll.status } } : {}) },
        soll: p.soll,
      });
    } catch (e) {
      lauf.fehler++;
      const meldung = (e as Error).message.slice(0, 300);
      lauf.details.push({ stand: `${p.s.nummer} ${p.s.name}`, ok: false, meldung });
      eintraege.push({ stand_id: p.s.id, ok: false, meldung: `Automatik: ${meldung}` });
    }
  }
  await istSpeichern();
  await speichern();
  return lauf;
}
