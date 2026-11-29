"use client";

// /wetter: amtliche DWD-Warnungen und Regenradar (nächste 2 Stunden) je
// Feldgruppe - live vom DWD (lib/dwdLive.ts), nicht aus der Datenbank.

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CloudRain, RefreshCw } from "lucide-react";
import {
  RADAR_LEGENDE,
  REGEN_AB_MMH,
  WARNSTUFE,
  regenFarbe,
  regenLagen,
  regenPunkte,
  regenStaerke,
  warnungenLaden,
  type DwdWarnung,
  type PunktFeld,
  type RegenLage,
} from "@/lib/dwdLive";
import { fmtMm, ortsStunde } from "@/lib/wetter";

const RegenRadarKarte = dynamic(() => import("@/components/RegenRadarKarte"), {
  ssr: false,
  loading: () => <p className="text-sm text-neutral-500">Karte lädt …</p>,
});

const zeitText = (iso: string) => ortsStunde(iso);
const inMin = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60e3));

export function regenText(l: RegenLage): string {
  if (l.fehler) return `Radar nicht abrufbar (${l.fehler})`;
  if (l.werte.length === 0) return "Keine Radardaten";
  if ((l.jetzt ?? 0) >= REGEN_AB_MMH)
    return `Regnet jetzt (${regenStaerke(l.jetzt ?? 0)})${l.ende ? ` – trocken ab ca. ${zeitText(l.ende)}` : " – hält laut Vorhersage an"}`;
  if (l.start) return `Regen ab ca. ${zeitText(l.start)} (in ${inMin(l.start)} min) · ${regenStaerke(l.max)}`;
  return "Trocken in den nächsten 2 Stunden";
}

function feldListe(l: RegenLage, max = 4): string {
  const n = l.punkt.felder.map((f) => f.bezeichnung);
  return n.length > max ? `${n.slice(0, max).join(", ")} +${n.length - max}` : n.join(", ");
}

export default function WetterLive({ felder }: { felder: PunktFeld[] }) {
  const punkte = useMemo(() => regenPunkte(felder), [felder]);
  const [lagen, setLagen] = useState<RegenLage[]>([]);
  const [warnungen, setWarnungen] = useState<DwdWarnung[] | null>(null);
  const [warnFehler, setWarnFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [stand, setStand] = useState<Date | null>(null);
  const [karte, setKarte] = useState(false);
  const [offen, setOffen] = useState<string | null>(null);

  const laden = useCallback(async () => {
    if (punkte.length === 0) return;
    setLaedt(true);
    const [r, w] = await Promise.allSettled([regenLagen(punkte), warnungenLaden(felder)]);
    if (r.status === "fulfilled") setLagen(r.value);
    if (w.status === "fulfilled") {
      setWarnungen(w.value);
      setWarnFehler(null);
    } else setWarnFehler((w.reason as Error)?.message ?? "Fehler");
    setStand(new Date());
    setLaedt(false);
  }, [punkte, felder]);

  useEffect(() => {
    laden();
    const t = setInterval(laden, 5 * 60e3);
    return () => clearInterval(t);
  }, [laden]);

  // nasse Gruppen zuerst, dann nach Regenbeginn
  const sortiert = useMemo(
    () =>
      [...lagen].sort((a, b) => {
        const rang = (l: RegenLage) => ((l.jetzt ?? 0) >= REGEN_AB_MMH ? 0 : l.start ? 1 : 2);
        return rang(a) - rang(b) || (a.start ?? "").localeCompare(b.start ?? "") || feldListe(a).localeCompare(feldListe(b), "de");
      }),
    [lagen]
  );
  const referenz = lagen.find((l) => l.referenz)?.referenz ?? null;
  const zeitachse = lagen.find((l) => l.werte.length > 0)?.werte ?? [];
  const nass = lagen.filter((l) => (l.jetzt ?? 0) >= REGEN_AB_MMH || l.start).length;

  if (punkte.length === 0) return null;

  return (
    <>
      {/* ---- Amtliche Warnungen ------------------------------------------- */}
      <section className="card flex flex-col gap-2 p-4">
        <h2 className="flex items-center gap-2 font-semibold text-emerald-900">
          <AlertTriangle className="h-4 w-4" /> Amtliche Warnungen (DWD)
        </h2>
        {warnFehler && <p className="text-sm text-beere-700">Warnungen nicht abrufbar: {warnFehler}</p>}
        {warnungen && warnungen.length === 0 && (
          <p className="text-sm text-neutral-600">Keine Warnungen für die Gemeinden mit euren Feldern.</p>
        )}
        {warnungen?.map((w) => (
          <div key={w.id} className={`rounded-lg border p-3 text-sm ${WARNSTUFE[w.stufe].klasse}`}>
            <button
              type="button"
              className="flex w-full flex-wrap items-baseline justify-between gap-x-3 text-left"
              onClick={() => setOffen(offen === w.id ? null : w.id)}
            >
              <span className="font-semibold">
                {w.vorab ? "Vorabinformation: " : ""}
                {w.event.charAt(0) + w.event.slice(1).toLowerCase()}
                <span className="ml-2 text-xs font-normal">{WARNSTUFE[w.stufe].text}</span>
              </span>
              <span className="text-xs">
                {w.beginn ? new Date(w.beginn).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" }) : ""}
                {" – "}
                {w.ende ? new Date(w.ende).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" }) : "offen"}
              </span>
            </button>
            <p className="mt-1">{w.beschreibung}</p>
            <p className="mt-1 text-xs">
              {w.gemeinden.join(", ")} · {w.felder.length} {w.felder.length === 1 ? "Feld" : "Felder"}
            </p>
            {offen === w.id && (
              <div className="mt-2 flex flex-col gap-1 text-xs">
                {w.hinweis && <p className="whitespace-pre-line">{w.hinweis}</p>}
                <p>Felder: {w.felder.join(", ")}</p>
              </div>
            )}
          </div>
        ))}
      </section>

      {/* ---- Regenradar ---------------------------------------------------- */}
      <section className="card flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-emerald-900">
            <CloudRain className="h-4 w-4" /> Regenradar – nächste 2 Stunden
          </h2>
          <button type="button" className="btn-secondary flex items-center gap-1 text-sm" onClick={laden} disabled={laedt}>
            <RefreshCw className={`h-4 w-4 ${laedt ? "animate-spin" : ""}`} /> Aktualisieren
          </button>
        </div>
        <p className="text-xs text-neutral-500">
          DWD-Radar mit Kurzfristvorhersage, 1 km, alle 5 Minuten neu. Felder in Gruppen von ca. 3 km.
          {referenz && ` Letzte Messung ${zeitText(referenz)} Uhr.`}
          {stand && ` Abgerufen ${stand.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })}.`}
          {lagen.length > 0 && ` ${nass === 0 ? "Überall trocken." : `${nass} von ${lagen.length} Gruppen mit Regen.`}`}
        </p>

        {lagen.length === 0 && laedt && <p className="text-sm text-neutral-500">Radar lädt …</p>}
        {sortiert.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-neutral-500">
                  <th className="py-1 pr-3 font-normal">Felder</th>
                  <th className="py-1 pr-3 font-normal">Lage</th>
                  <th className="hidden py-1 pr-3 font-normal md:table-cell">
                    <div className="flex justify-between">
                      {zeitachse
                        .filter((_, i) => i % 6 === 0)
                        .map((w) => (
                          <span key={w.zeit}>{zeitText(w.zeit)}</span>
                        ))}
                    </div>
                  </th>
                  <th className="py-1 text-right font-normal">Menge</th>
                </tr>
              </thead>
              <tbody>
                {sortiert.map((l) => {
                  const regen = (l.jetzt ?? 0) >= REGEN_AB_MMH || !!l.start;
                  return (
                    <tr key={l.punkt.key} className="border-t border-linie align-top">
                      <td className="py-1.5 pr-3" title={l.punkt.felder.map((f) => f.bezeichnung).join(", ")}>
                        {feldListe(l)}
                      </td>
                      <td className={`py-1.5 pr-3 ${regen ? "font-medium text-blue-900" : "text-neutral-600"}`}>{regenText(l)}</td>
                      <td className="hidden py-1.5 pr-3 align-middle md:table-cell">
                        <div className="flex h-5 min-w-[240px] items-stretch gap-[2px]">
                          {l.werte.map((w, i) => {
                            const farbe = regenFarbe(w.mmh);
                            const jetzt = i > 0 && w.vorhersage && !l.werte[i - 1].vorhersage;
                            return (
                              <span key={w.zeit} className="flex flex-1 items-stretch gap-[2px]">
                                {jetzt && <span className="-my-0.5 w-0.5 shrink-0 rounded-full bg-neutral-800" title="Jetzt: links gemessen, rechts Vorhersage" />}
                                <span
                                  title={`${zeitText(w.zeit)}: ${w.mmh === null ? "keine Daten" : `${w.mmh.toLocaleString("de-DE", { maximumFractionDigits: 1 })} mm/h`}${w.vorhersage ? " (Vorhersage)" : " (gemessen)"}`}
                                  className={`flex-1 rounded-[4px] ${farbe ? "shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)]" : w.mmh === null ? "bg-[repeating-linear-gradient(45deg,#e5e7eb_0_2px,#f8fafc_2px_4px)]" : w.vorhersage ? "bg-slate-100" : "bg-neutral-200/70"}`}
                                  style={farbe ? { background: farbe } : undefined}
                                />
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{l.summe >= 0.05 ? fmtMm(l.summe) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="mt-1 hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500 md:flex">
              <span>Je Kästchen 5 Minuten · links vom schwarzen Strich gemessen, rechts Vorhersage · grau = trocken, schraffiert = keine Daten</span>
              <span className="flex items-center gap-0.5">
                mm/h
                {RADAR_LEGENDE.filter((_, i) => i % 2 === 0 || i < 4).map(([ab, farbe]) => (
                  <span key={ab} className="ml-1 flex items-center gap-0.5">
                    <span className="inline-block h-3 w-3 rounded-[3px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)]" style={{ background: farbe }} />
                    {ab.toLocaleString("de-DE")}
                  </span>
                ))}
              </span>
            </div>
          </div>
        )}

        <div>
          <button type="button" className="btn-secondary text-sm" onClick={() => setKarte((k) => !k)}>
            {karte ? "Radarkarte ausblenden" : "Radarkarte zeigen"}
          </button>
        </div>
        {karte && <RegenRadarKarte felder={felder} referenz={referenz} />}
      </section>
    </>
  );
}
