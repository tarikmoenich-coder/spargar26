"use client";

// Vertrieb → Wochenzettel je Verkäufer (DIN A4), Paket 1 der Anregungen aus
// der Vorstellung (docs/vertrieb-anregungen-plan.md, Nutzer 2026-12-02):
// "Da bin ich Montag bis Samstag (oder Sonntag)" mit Abfahrt, Kennzeichen,
// Fahrer usw. - je Person und Woche, großzügig auf einer Seite.
// Rechnet mit demselben Tagesplan wie Wochenansicht und Tagesplan-Druck.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { datumPlusTageIso, heuteLokalIso } from "@/lib/datum";
import { tourTitel, zeitKurz } from "@/lib/vertrieb";
import { datumKurz, kalenderwoche, montagVon, tagesplanBerechnen, type TagesFeld, type Tagesplan, grundplanAm } from "@/lib/tagesplan";
import { saisonVon, tagesplanDatenLaden, type TagesplanDaten } from "@/lib/tagesplanLaden";
import { standbildUrls } from "@/lib/standbild";

const TAGNAME = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

type Einsatz = {
  standId: number;
  felder: TagesFeld[];
};

function Wochenzettel() {
  const params = useSearchParams();
  const emp = params.get("emp") ?? "";
  const montag = montagVon(params.get("montag") || heuteLokalIso());
  const [d, setD] = useState<TagesplanDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Standbilder (Nutzer 2026-12-05): neue Verkäufer erkennen ihren Stand
  const [bilder, setBilder] = useState<Map<string, string>>(new Map());
  const tage = useMemo(() => Array.from({ length: 7 }, (_, i) => datumPlusTageIso(montag, i)), [montag]);

  const load = useCallback(async () => {
    const daten = await tagesplanDatenLaden(getSupabaseClient(), montag, datumPlusTageIso(montag, 6));
    setD(daten);
    setFehler(daten.fehler);
    setBilder(await standbildUrls(getSupabaseClient(), daten.staende.map((s) => s.bild_pfad)));
  }, [montag]);
  useEffect(() => {
    load();
  }, [load]);

  const plaene: Tagesplan[] = useMemo(() => {
    if (!d) return [];
    return tage.map((datum) =>
      tagesplanBerechnen({
        datum,
        feiertage: d.feiertage,
        grundplan: grundplanAm(d.grundplan, d.wechsel, saisonVon(datum), datum),
        zeiten: d.zeiten,
        aenderungen: d.aenderungen,
        abwesenheiten: d.abwesenheiten,
        staende: d.staende,
        touren: d.touren,
        tourStaende: d.tourStaende,
        tourTage: d.tourTage,
        fahrzeuge: d.fahrzeuge,
        standSaison: d.standSaison,
      })
    );
  }, [d, tage]);

  const personById = useMemo(() => new Map((d?.personen ?? []).map((p) => [p.id, p])), [d]);
  const standById = useMemo(() => new Map((d?.staende ?? []).map((s) => [s.id, s])), [d]);
  const person = personById.get(emp);
  const name = (id: string) => {
    const p = personById.get(id);
    return p ? `${p.vorname} ${p.name}` : "?";
  };

  // Je Tag: an welchen Ständen arbeitet die Person (VM/NM zusammengefasst)?
  const einsaetze = (tp: Tagesplan): Einsatz[] => {
    const res: Einsatz[] = [];
    for (const f of tp.felder.values()) {
      if (f.emp !== emp || !f.offen || f.zu || f.ausserSaison) continue;
      const da = res.find((e) => e.standId === f.stand_id);
      if (da) da.felder.push(f);
      else res.push({ standId: f.stand_id, felder: [f] });
    }
    for (const e of res) e.felder.sort((a, b) => a.halbtag.localeCompare(b.halbtag) * -1); // VM vor NM
    return res.sort((a, b) => (a.felder[0].von ?? "").localeCompare(b.felder[0].von ?? ""));
  };

  const abwesendAm = (datum: string) => d?.abwesenheiten.find((a) => a.employee_id === emp && a.von <= datum && a.bis >= datum) ?? null;
  const tageMitArbeit = plaene.filter((tp) => einsaetze(tp).length > 0).length;
  // Stände der Woche mit Bild (jeder nur einmal)
  const standBilder = [...new Set(plaene.flatMap((tp) => einsaetze(tp).map((e) => e.standId)))]
    .map((id) => standById.get(id))
    .filter((s): s is NonNullable<typeof s> => !!s && !!s.bild_pfad && bilder.has(s.bild_pfad!));

  return (
    <div className="flex flex-col gap-3">
      <style>{"@page { size: A4 portrait; margin: 12mm; } @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: white !important; } }"}</style>
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href="/vertrieb/woche" className="btn-secondary">
          ← Woche
        </Link>
        <button className="btn" onClick={() => window.print()} disabled={!person}>
          <Printer className="mr-1 inline h-4 w-4" /> Wochenzettel drucken (DIN A4)
        </button>
        {fehler && <span className="text-sm text-beere-600">{fehler}</span>}
      </div>

      {!d ? (
        <p className="text-sm text-neutral-500">Lädt …</p>
      ) : !person ? (
        <p className="text-sm text-beere-600">Person nicht gefunden.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-[186mm] flex-col gap-3 bg-white">
          <div className="flex items-end justify-between border-b-4 border-emerald-900 pb-2">
            <div>
              <div className="text-sm uppercase tracking-wide text-neutral-600">Mein Wochenplan</div>
              <div className="text-3xl font-black leading-tight">
                {person.vorname} {person.name}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-black">KW {kalenderwoche(montag)}</div>
              <div className="text-sm text-neutral-700">
                {datumKurz(montag)}–{datumKurz(tage[6])}
                {tage[6].slice(0, 4)}
              </div>
            </div>
          </div>

          {standBilder.length > 0 && (
            <div className="flex flex-wrap gap-3 break-inside-avoid">
              {standBilder.map((s) => (
                <figure key={s.id} className="w-[58mm]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={bilder.get(s.bild_pfad!)} alt="" className="h-[38mm] w-full rounded object-cover" />
                  <figcaption className="mt-0.5 text-sm font-bold leading-tight">
                    Stand {s.nummer} · {s.name}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          <div className="flex flex-col">
            {plaene.map((tp) => {
              const es = einsaetze(tp);
              const abw = abwesendAm(tp.datum);
              return (
                <div key={tp.datum} className="flex break-inside-avoid gap-3 border-b border-neutral-300 py-2.5">
                  <div className="w-28 shrink-0">
                    <div className="text-lg font-bold leading-tight">{TAGNAME[tp.wochentag]}</div>
                    <div className="text-sm text-neutral-700">{datumKurz(tp.datum)}</div>
                    {tp.feiertag && <div className="text-xs font-semibold text-amber-800">{tp.feiertag.name}</div>}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    {es.length === 0 && <div className="text-lg text-neutral-400">{abw ? `abwesend${abw.grund ? ` (${abw.grund})` : ""}` : "frei"}</div>}
                    {es.map((e) => {
                      const st = standById.get(e.standId);
                      const von = e.felder[0].von;
                      const bis = e.felder[e.felder.length - 1].bis;
                      const tour = tp.touren.find((t) => t.halte.some((h) => h.stand.id === e.standId));
                      const ichFahre = !!tour && tour.fahrer === emp;
                      const kollegen = tour
                        ? tour.halte.flatMap((h) =>
                            [...new Set([h.vm.emp, h.nm.emp].filter((x): x is string => !!x && x !== emp))].map((k) => ({ k, stand: h.stand.name, fahrer: k === tour.fahrer }))
                          )
                        : [];
                      return (
                        <div key={e.standId} className="flex flex-col gap-0.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                            <span className="text-lg font-bold leading-tight">
                              Stand {st?.nummer} · {st?.name}
                            </span>
                            <span className="text-lg font-bold tabular-nums">
                              {zeitKurz(von)}–{zeitKurz(bis)}
                              {e.felder.length === 1 && <span className="ml-1 text-sm font-normal">({e.felder[0].halbtag === "VM" ? "Vormittag" : "Nachmittag"})</span>}
                            </span>
                          </div>
                          {st?.adresse && <div className="text-sm text-neutral-700">{st.adresse}</div>}
                          {tour ? (
                            <div className="text-sm">
                              <b>{tourTitel(tour.tour, tour.halte.find((h) => h.fahrerStand)?.stand.name)}</b>
                              {tour.abfahrt && (
                                <>
                                  {" · "}Abfahrt Hof <b>{zeitKurz(tour.abfahrt)}</b>
                                </>
                              )}
                              {tour.fahrzeug && (
                                <>
                                  {" · "}
                                  {tour.fahrzeug.kennzeichen ? <b>{tour.fahrzeug.kennzeichen}</b> : tour.fahrzeug.bezeichnung}
                                </>
                              )}
                              {" · "}
                              {ichFahre ? (
                                <b className="rounded bg-violet-100 px-1 text-violet-900">DU FÄHRST</b>
                              ) : (
                                <>Fahrer: {tour.fahrer ? <b>{name(tour.fahrer)}</b> : "noch offen"}</>
                              )}
                              {kollegen.length > 0 && (
                                <div className="text-neutral-700">
                                  Mit dir in der Tour: {kollegen.filter((x) => !x.fahrer).map((x) => `${name(x.k)} (${x.stand})`).join(", ") || "nur der Fahrer"}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="text-sm text-neutral-600">Keine Tour - eigene Anreise.</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-xs text-neutral-500">
            <span>
              {tageMitArbeit} {tageMitArbeit === 1 ? "Arbeitstag" : "Arbeitstage"} · Stand vom {new Date().toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}
            </span>
            <span>Änderungen sind möglich - bei Fragen bitte im Büro melden.</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Lädt …</p>}>
      <Wochenzettel />
    </Suspense>
  );
}
