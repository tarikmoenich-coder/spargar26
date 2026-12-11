"use client";

// Zulagenkonto - feste Euro-Beträge (Vorschlag #13, Nutzer 2026-12-11).
// Ergänzt das Zulagenkonto (Stunden) um Euro-Beträge, die 1:1 in die
// Zulage (Brutto) im Monat des Datums fließen - siehe Migration 2026-12-11e
// (season_summary / season_summary_monat). Eigenes Recht lohn.zulagen,
// getrennt vom Stundenkonto. Kein Löschen/Ändern: Korrektur per
// Gegenbuchung (negativer Betrag), damit jede Änderung am Lohn
// nachvollziehbar bleibt.
import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { uebersetzung } from "@/lib/i18n";
import { formatDatumDE, formatEuro } from "@/lib/format";
import { kannZulagenEuroBuchen, kannZulagenEuroSehen } from "@/lib/zulagenRechte";
import type { ZulagenkontoEuro } from "@/lib/types";

interface Props {
  employeeId: string;
  saisonJahr: number;
  // Standard-Datum (z.B. der in der Erfassung bearbeitete Tag) - sonst leer,
  // das Datum soll bewusst gewählt werden.
  bearbeitetesDatum?: string;
  // Nach einer Buchung (z.B. Lohnübersicht neu laden).
  onGebucht?: () => void;
}

export default function ZulagenEuroBereich({ employeeId, saisonJahr, bearbeitetesDatum, onGebucht }: Props) {
  const { profile } = useProfile();
  const t = uebersetzung(profile?.sprache);
  const darfSehen = kannZulagenEuroSehen(profile);
  const darfBuchen = kannZulagenEuroBuchen(profile);

  const [liste, setListe] = useState<ZulagenkontoEuro[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [datum, setDatum] = useState(bearbeitetesDatum ?? "");
  const [betrag, setBetrag] = useState("");
  const [grund, setGrund] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);

  async function neuLaden() {
    setLaedt(true);
    const { data, error } = await getSupabaseClient()
      .from("zulagenkonto_euro")
      .select("*")
      .eq("employee_id", employeeId)
      .eq("saison_jahr", saisonJahr)
      .order("datum", { ascending: false })
      .order("id", { ascending: false });
    if (error) setFehler(error.message);
    setListe((data as ZulagenkontoEuro[]) ?? []);
    setLaedt(false);
  }

  useEffect(() => {
    if (!darfSehen) return;
    setFehler(null);
    setErfolg(null);
    setDatum(bearbeitetesDatum ?? "");
    setBetrag("");
    setGrund("");
    neuLaden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, saisonJahr, bearbeitetesDatum, darfSehen]);

  if (!darfSehen) return null;

  async function buchen() {
    const wert = Number(betrag.replace(",", "."));
    if (!betrag || Number.isNaN(wert) || wert === 0) {
      setFehler(t("zulage.fehlerbetrag"));
      return;
    }
    if (!datum) {
      setFehler(t("konto.fehlerdatum"));
      return;
    }
    if (Number(datum.slice(0, 4)) !== saisonJahr) {
      setFehler(t("konto.fehlerjahr", { jahr: saisonJahr }));
      return;
    }
    if (!grund.trim()) {
      setFehler(t("zulage.fehlergrund"));
      return;
    }
    setLaeuft(true);
    setFehler(null);
    setErfolg(null);
    const { error } = await getSupabaseClient().rpc("zulagenkonto_euro_buchen", {
      p_employee_id: employeeId,
      p_datum: datum,
      p_betrag: Math.round(wert * 100) / 100,
      p_grund: grund.trim(),
    });
    setLaeuft(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    setErfolg(t("zulage.gebucht", { wert: `${wert > 0 ? "+" : ""}${formatEuro(wert)}`, datum: formatDatumDE(datum) }));
    setBetrag("");
    setGrund("");
    await neuLaden();
    onGebucht?.();
  }

  const summe = liste.reduce((s, z) => s + Number(z.betrag), 0);

  return (
    <div className="flex flex-col gap-2 border-t border-linie p-2 pt-3">
      <p className="text-sm font-semibold">{t("zulage.kopf", { jahr: saisonJahr, summe: formatEuro(summe) })}</p>
      <p className="text-xs text-neutral-500">{t("zulage.erklaerung")}</p>

      {fehler && <p className="text-sm font-medium text-beere-600">⚠ {fehler}</p>}
      {erfolg && <p className="text-sm font-medium text-emerald-700">✓ {erfolg}</p>}

      {darfBuchen && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-linie bg-white p-2">
          <label className="flex flex-col text-xs">
            {t("konto.datumpflicht")}
            <input
              type="date"
              className="w-36"
              required
              min={`${saisonJahr}-01-01`}
              max={`${saisonJahr}-12-31`}
              value={datum}
              onChange={(e) => setDatum(e.target.value)}
            />
          </label>
          <label className="flex flex-col text-xs">
            {t("zulage.betrag")}
            <input
              type="number"
              step="0.01"
              className="w-28"
              placeholder={t("zulage.betragplatzhalter")}
              value={betrag}
              onChange={(e) => setBetrag(e.target.value)}
            />
          </label>
          <label className="flex flex-col text-xs">
            {t("zulage.grund")}
            <input
              type="text"
              className="w-56"
              maxLength={300}
              value={grund}
              onChange={(e) => setGrund(e.target.value)}
            />
          </label>
          <button type="button" className="btn-secondary text-xs" disabled={laeuft} onClick={buchen}>
            {t("konto.buchen")}
          </button>
        </div>
      )}

      {laedt ? (
        <p className="text-xs text-neutral-500">{t("gemeinsam.laedt")}</p>
      ) : liste.length === 0 ? (
        <p className="text-xs text-neutral-500">{t("zulage.keine", { jahr: saisonJahr })}</p>
      ) : (
        <table className="text-xs">
          <thead>
            <tr>
              <th>{t("gemeinsam.datum")}</th>
              <th className="text-right">{t("zulage.betrag")}</th>
              <th>{t("zulage.grund")}</th>
            </tr>
          </thead>
          <tbody>
            {liste.map((z) => (
              <tr key={z.id}>
                <td>{formatDatumDE(z.datum)}</td>
                <td className={`text-right tabular-nums ${Number(z.betrag) < 0 ? "text-beere-600" : ""}`}>
                  {Number(z.betrag) > 0 ? "+" : ""}
                  {formatEuro(Number(z.betrag))}
                </td>
                <td>{z.grund}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
