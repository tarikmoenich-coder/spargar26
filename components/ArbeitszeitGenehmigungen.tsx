"use client";

// Genehmigte Zeiträume für längere Tagesarbeitszeit (Vorschlag #14,
// Nutzer 2026-12-11): ohne Genehmigung prüft das Stundenmonitoring auf
// 10 Stunden, innerhalb eines genehmigten Zeitraums auf dessen Höchstwert
// (z.B. 1.4.-30.7. bis 12 Std.). Tabelle arbeitszeit_genehmigung,
// Migration 2026-12-11d. Schreiben nur mit controlling:S.

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { formatDatumDE, formatMenge } from "@/lib/format";

type Genehmigung = {
  id: number;
  von: string;
  bis: string;
  max_stunden: number;
  bereich: "LW" | "VT" | null;
  aktenzeichen: string | null;
  notiz: string | null;
};

const BEREICH_TEXT: Record<string, string> = { LW: "Landwirtschaft", VT: "Vertrieb" };

export default function ArbeitszeitGenehmigungen({ darfSchreiben, onGeaendert }: { darfSchreiben: boolean; onGeaendert: () => void }) {
  const [liste, setListe] = useState<Genehmigung[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neu, setNeu] = useState({ von: "", bis: "", max: "12", bereich: "", aktenzeichen: "", notiz: "" });
  const [speichert, setSpeichert] = useState(false);

  const laden = useCallback(async () => {
    const { data, error } = await getSupabaseClient().from("arbeitszeit_genehmigung").select("*").order("von", { ascending: false });
    setFehler(error?.message ?? null);
    setListe((data as Genehmigung[]) ?? []);
  }, []);
  useEffect(() => {
    laden();
  }, [laden]);

  async function anlegen(e: React.FormEvent) {
    e.preventDefault();
    if (!neu.von || !neu.bis) return;
    setSpeichert(true);
    const { error } = await getSupabaseClient()
      .from("arbeitszeit_genehmigung")
      .insert({
        von: neu.von,
        bis: neu.bis,
        max_stunden: Number(neu.max.replace(",", ".")),
        bereich: neu.bereich || null,
        aktenzeichen: neu.aktenzeichen.trim() || null,
        notiz: neu.notiz.trim() || null,
      });
    setSpeichert(false);
    if (error) {
      setFehler(
        error.message.includes("zeitraum")
          ? "„bis“ liegt vor „von“."
          : error.message.includes("max_stunden")
            ? "Höchststunden müssen über 10 und höchstens 24 liegen."
            : error.message
      );
      return;
    }
    setNeu({ von: "", bis: "", max: "12", bereich: "", aktenzeichen: "", notiz: "" });
    await laden();
    onGeaendert();
  }

  async function loeschen(g: Genehmigung) {
    if (!confirm(`Genehmigung ${formatDatumDE(g.von)} – ${formatDatumDE(g.bis)} löschen?`)) return;
    const { error } = await getSupabaseClient().from("arbeitszeit_genehmigung").delete().eq("id", g.id);
    if (error) return setFehler(error.message);
    await laden();
    onGeaendert();
  }

  return (
    <section className="card flex flex-col gap-3 text-sm">
      <div>
        <h2 className="font-semibold text-emerald-800">Genehmigte Zeiträume</h2>
        <p className="text-neutral-600">
          Ohne Genehmigung gelten höchstens 10 Stunden je Tag. In einem genehmigten Zeitraum prüft das Monitoring auf die dort
          eingetragenen Höchststunden.
        </p>
      </div>
      {fehler && <p className="text-beere-600">{fehler}</p>}
      {liste.length === 0 ? (
        <p className="text-neutral-500">Noch keine Genehmigung eingetragen – es gilt überall die Grenze von 10 Stunden.</p>
      ) : (
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Zeitraum</th>
                <th>bis Std./Tag</th>
                <th>Bereich</th>
                <th>Aktenzeichen</th>
                <th>Notiz</th>
                {darfSchreiben && <th className="w-10" />}
              </tr>
            </thead>
            <tbody>
              {liste.map((g) => (
                <tr key={g.id}>
                  <td className="whitespace-nowrap">
                    {formatDatumDE(g.von)} – {formatDatumDE(g.bis)}
                  </td>
                  <td>{formatMenge(Number(g.max_stunden), Number(g.max_stunden) % 1 ? 2 : 0)}</td>
                  <td>{g.bereich ? BEREICH_TEXT[g.bereich] : "alle"}</td>
                  <td>{g.aktenzeichen ?? "—"}</td>
                  <td className="text-neutral-600">{g.notiz ?? "—"}</td>
                  {darfSchreiben && (
                    <td>
                      <button type="button" className="btn-secondary px-2 py-1" title="löschen" aria-label="löschen" onClick={() => loeschen(g)}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {darfSchreiben && (
        <form onSubmit={anlegen} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-neutral-500">von</span>
            <input type="date" required value={neu.von} onChange={(e) => setNeu({ ...neu, von: e.target.value })} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-neutral-500">bis</span>
            <input type="date" required value={neu.bis} onChange={(e) => setNeu({ ...neu, bis: e.target.value })} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-neutral-500">bis Std./Tag</span>
            <input className="w-20" inputMode="decimal" required value={neu.max} onChange={(e) => setNeu({ ...neu, max: e.target.value })} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-neutral-500">Bereich</span>
            <select value={neu.bereich} onChange={(e) => setNeu({ ...neu, bereich: e.target.value })}>
              <option value="">alle</option>
              <option value="LW">Landwirtschaft</option>
              <option value="VT">Vertrieb</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-xs text-neutral-500">Aktenzeichen</span>
            <input value={neu.aktenzeichen} onChange={(e) => setNeu({ ...neu, aktenzeichen: e.target.value })} />
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-0.5">
            <span className="text-xs text-neutral-500">Notiz</span>
            <input value={neu.notiz} onChange={(e) => setNeu({ ...neu, notiz: e.target.value })} placeholder="z.B. Behörde, Datum des Bescheids" />
          </label>
          <button type="submit" className="btn" disabled={speichert}>
            Eintragen
          </button>
        </form>
      )}
    </section>
  );
}
