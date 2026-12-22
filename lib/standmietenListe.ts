// Liste „Standmieten“ (docs/standmieten-plan.md, Paket 3): Zeilen je Stand,
// Ampel der Fälligkeiten und Summen. Reine Funktionen, ohne Datenbank.
import type { VtStand, VtStandMiete, VtStandMieteRate, VtStandSaison, VtVermieter } from "@/lib/types";

export type Ampel = "ueberfaellig" | "woche" | "spaeter";

export interface MietZeile {
  stand: Pick<VtStand, "id" | "nummer" | "name" | "region" | "aktiv" | "vermieter_id">;
  vermieter: VtVermieter | null;
  miete: VtStandMiete | null;
  raten: VtStandMieteRate[];
  // erste unbezahlte Fälligkeit
  naechste: VtStandMieteRate | null;
  ampel: Ampel | null;
  // Summe der Saison: Fälligkeiten, sonst Betrag „je Saison“; null = nicht summierbar
  soll: number | null;
  bezahlt: number;
  vertragOffen: boolean;
  rechnungFehlt: boolean;
  geoeffnet: { ab: string | null; bis: string | null };
}

export function addTage(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function ampelVon(faellig: string, heute: string): Ampel {
  if (faellig < heute) return "ueberfaellig";
  if (faellig <= addTage(heute, 7)) return "woche";
  return "spaeter";
}

const runden = (x: number) => Math.round(x * 100) / 100;

export function mietZeilen(args: {
  staende: MietZeile["stand"][];
  vermieter: VtVermieter[];
  mieten: VtStandMiete[];
  raten: VtStandMieteRate[];
  standSaison: Pick<VtStandSaison, "stand_id" | "eroeffnung" | "schluss">[];
  heute: string;
}): MietZeile[] {
  const vm = new Map(args.vermieter.map((v) => [v.id, v]));
  const mj = new Map(args.mieten.map((m) => [m.stand_id, m]));
  const ss = new Map(args.standSaison.map((s) => [s.stand_id, s]));
  const rj = new Map<number, VtStandMieteRate[]>();
  for (const r of args.raten) {
    if (!rj.has(r.miete_id)) rj.set(r.miete_id, []);
    rj.get(r.miete_id)!.push(r);
  }
  return args.staende
    // inaktive Stände nur, wenn für die Saison etwas eingetragen ist
    .filter((s) => s.aktiv || mj.has(s.id))
    .map((s) => {
      const miete = mj.get(s.id) ?? null;
      const raten = (miete ? rj.get(miete.id) ?? [] : []).slice().sort((a, b) => a.faellig_am.localeCompare(b.faellig_am));
      const naechste = raten.find((r) => !r.bezahlt_am) ?? null;
      const bezahlt = runden(raten.filter((r) => r.bezahlt_am).reduce((x, r) => x + (r.betrag ?? 0), 0));
      let soll: number | null = null;
      if (miete && miete.zahlungsart !== "ware") {
        if (raten.length) soll = runden(raten.reduce((x, r) => x + (r.betrag ?? 0), 0));
        else if (miete.betrag != null && (miete.einheit === "saison" || miete.einheit == null)) soll = miete.betrag;
      }
      const status = miete?.vertrag_status ?? "offen";
      return {
        stand: s,
        vermieter: s.vermieter_id != null ? vm.get(s.vermieter_id) ?? null : null,
        miete,
        raten,
        naechste,
        ampel: naechste ? ampelVon(naechste.faellig_am, args.heute) : null,
        soll,
        bezahlt,
        vertragOffen: s.aktiv && (status === "offen" || status === "angefragt"),
        rechnungFehlt: miete?.zahlungsart === "rechnung" && !miete.rechnung_erhalten_am && status !== "abgesagt",
        geoeffnet: { ab: ss.get(s.id)?.eroeffnung ?? null, bis: ss.get(s.id)?.schluss ?? null },
      };
    });
}

export interface MietSummen {
  gesamt: number;
  bezahlt: number;
  offen: number;
  // Vereinbarungen ohne Fälligkeiten: gezahlt unbekannt -> zählen voll als offen
  ohneFaelligkeiten: number;
  nichtSummierbar: number;
  inWare: number;
}

export function mietSummen(zeilen: MietZeile[]): MietSummen {
  const s: MietSummen = { gesamt: 0, bezahlt: 0, offen: 0, ohneFaelligkeiten: 0, nichtSummierbar: 0, inWare: 0 };
  for (const z of zeilen) {
    if (!z.miete || z.miete.vertrag_status === "abgesagt") continue;
    if (z.miete.zahlungsart === "ware") {
      s.inWare++;
      continue;
    }
    if (z.soll == null) {
      if (z.miete.betrag != null) s.nichtSummierbar++;
      continue;
    }
    if (!z.raten.length) s.ohneFaelligkeiten++;
    s.gesamt += z.soll;
    s.bezahlt += z.bezahlt;
  }
  s.gesamt = runden(s.gesamt);
  s.bezahlt = runden(s.bezahlt);
  s.offen = runden(s.gesamt - s.bezahlt);
  return s;
}

// Offene Fälligkeiten der Saison, älteste zuerst
export function offeneFaelligkeiten(zeilen: MietZeile[], heute: string) {
  return zeilen
    .filter((z) => z.miete?.vertrag_status !== "abgesagt")
    .flatMap((z) => z.raten.filter((r) => !r.bezahlt_am).map((r) => ({ zeile: z, rate: r, ampel: ampelVon(r.faellig_am, heute) })))
    .sort((a, b) => a.rate.faellig_am.localeCompare(b.rate.faellig_am));
}

// Paket 4: Bescheid vor dem Hüttenaufbau. Frist = Aufbautag minus Vorlauf.
export function bescheidFrist(aufbauDatum: string, vorlaufTage: number | null | undefined): string | null {
  return vorlaufTage == null ? null : addTage(aufbauDatum, -vorlaufTage);
}

// vorbei = Frist überschritten, bald = in den nächsten 2 Tagen, spaeter
export function bescheidAmpel(frist: string, heute: string): "vorbei" | "bald" | "spaeter" {
  if (frist < heute) return "vorbei";
  if (frist <= addTage(heute, 2)) return "bald";
  return "spaeter";
}

// ISO-Wochentag 1 = Mo … 7 = So
export function isoWochentag(datum: string): number {
  return ((new Date(`${datum}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
}
