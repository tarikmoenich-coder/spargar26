"use client";

// Vertrieb → Vertretung für einen Zeitraum (Paket 2, docs/vertrieb-anregungen-plan.md,
// Nutzer 2026-12-02): Zu einer Abwesenheit (z. B. 3 Wochen krank) alle
// betroffenen Planfelder auf einmal vertreten - ein Vertreter für alles,
// je Stand oder je Feld, mit Konfliktprüfung und automatischem Vorschlag.
// Verlängert sich die Abwesenheit, schreibt "wie bisher fortschreiben" die
// vorhandenen Vertretungen auf die neuen Tage fort. Geschrieben werden nur
// Tagesänderungen (vt_tag_aenderung); der Grundplan bleibt.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Car, UserCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtAbwesenheit } from "@/lib/types";
import { datumPlusTageIso } from "@/lib/datum";
import { formatDatumDE } from "@/lib/format";
import { zeitKurz } from "@/lib/vertrieb";
import { datumKurz, montagVon, tagesplanBerechnen, wochentagVon, type Tagesplan, grundplanAm } from "@/lib/tagesplan";
import { saisonVon, tagesplanDatenLaden, type TagesplanDaten } from "@/lib/tagesplanLaden";
import {
  betroffeneFelder,
  fahrerStaende,
  halbtageJeWoche,
  kandidatenIds,
  pruefen,
  type BetroffenesFeld,
  type Pruefung,
} from "@/lib/vertretung";

const WT = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const ICON = { ja: "✓", "?": "?", nein: "✗" } as const;

function Vertretung() {
  const params = useSearchParams();
  const abwId = Number(params.get("abw"));
  const { profile } = useProfile();
  const darfPflegen = darf(profile, "vertrieb.planung:S");
  const [abw, setAbw] = useState<VtAbwesenheit | null>(null);
  const [d, setD] = useState<TagesplanDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [zuweisung, setZuweisung] = useState<Map<string, string>>(new Map());
  const [speichert, setSpeichert] = useState(false);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const { data, error } = await sb.from("vt_abwesenheit").select("*").eq("id", abwId).maybeSingle();
    if (error || !data) return setFehler(error?.message ?? "Abwesenheit nicht gefunden.");
    const a = data as VtAbwesenheit;
    setAbw(a);
    // ganze Wochen laden, damit die Halbtage je Woche stimmen
    const von = montagVon(a.von);
    const bis = datumPlusTageIso(montagVon(a.bis), 6);
    const daten = await tagesplanDatenLaden(sb, von, bis);
    setD(daten);
    setFehler(daten.fehler);
    setZuweisung(new Map());
  }, [abwId]);
  useEffect(() => {
    load();
  }, [load]);

  const plaene: Tagesplan[] = useMemo(() => {
    if (!d || !abw) return [];
    const res: Tagesplan[] = [];
    for (let t = montagVon(abw.von); t <= datumPlusTageIso(montagVon(abw.bis), 6); t = datumPlusTageIso(t, 1))
      res.push(
        tagesplanBerechnen({
          datum: t,
          feiertage: d.feiertage,
          grundplan: grundplanAm(d.grundplan, d.wechsel, saisonVon(t), t),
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
    return res;
  }, [d, abw]);

  const personById = useMemo(() => new Map((d?.personen ?? []).map((p) => [p.id, p])), [d]);
  const standById = useMemo(() => new Map((d?.staende ?? []).map((s) => [s.id, s])), [d]);
  const name = (id: string | null) => {
    if (!id) return "niemand";
    const p = personById.get(id);
    return p ? `${p.vorname} ${p.name}` : "?";
  };
  const standName = useCallback((id: number) => {
    const s = standById.get(id);
    return s ? `${s.nummer} ${s.name}` : "?";
  }, [standById]);
  const hatFs = useCallback(
    (id: string) => !!personById.get(id)?.fuehrerschein_b || !!d?.fsDoku.some((f) => f.employee_id === id && f.fuehrerschein_kategorien.length > 0),
    [personById, d]
  );

  const felder = useMemo(() => (abw ? betroffeneFelder(plaene, abw.employee_id, abw.von, abw.bis, abw.halbtag) : []), [plaene, abw]);
  const felderByKey = useMemo(() => new Map(felder.map((f) => [f.key, f])), [felder]);
  // noch zu vertreten: die abwesende Person steht drin oder niemand
  const offen = useMemo(() => felder.filter((f) => !f.jetzt || f.jetzt === abw?.employee_id), [felder, abw]);
  const vertreten = useMemo(() => felder.filter((f) => f.jetzt && f.jetzt !== abw?.employee_id), [felder, abw]);

  const ctx = useMemo(() => {
    if (!d || !abw) return null;
    return {
      d,
      plaene: new Map(plaene.map((tp) => [tp.datum, tp])),
      abwesend: abw.employee_id,
      hatFs,
      standName,
      fahrer: fahrerStaende(d),
      wochen: halbtageJeWoche(plaene, new Set(offen.map((f) => f.key))),
    };
  }, [d, abw, plaene, hatFs, standName, offen]);

  const kandidaten = useMemo(
    () =>
      d && abw
        ? kandidatenIds(d, felder, abw.employee_id).sort((a, b) => {
            const pa = personById.get(a);
            const pb = personById.get(b);
            return (pa?.name ?? "").localeCompare(pb?.name ?? "", "de") || (pa?.vorname ?? "").localeCompare(pb?.vorname ?? "", "de");
          })
        : [],
    [d, abw, felder, personById]
  );

  const pruefe = useCallback(
    (f: BetroffenesFeld, emp: string, z: Map<string, string> = zuweisung): Pruefung => (ctx ? pruefen(ctx, f, emp, z, felderByKey) : { status: "?", gruende: [] }),
    [ctx, zuweisung, felderByKey]
  );

  // Gruppen je Stand (Reihenfolge: meiste Felder zuerst)
  const gruppen = useMemo(() => {
    const m = new Map<number, BetroffenesFeld[]>();
    for (const f of felder) m.set(f.stand_id, [...(m.get(f.stand_id) ?? []), f]);
    return [...m.entries()].map(([stand_id, fs]) => ({ stand_id, felder: fs })).sort((a, b) => b.felder.length - a.felder.length || a.stand_id - b.stand_id);
  }, [felder]);

  // --- Zuweisen ---------------------------------------------------------------------
  function setzeFelder(fs: BetroffenesFeld[], emp: string) {
    setZuweisung((alt) => {
      const z = new Map(alt);
      for (const f of fs) {
        if (f.jetzt && f.jetzt !== abw?.employee_id) continue; // schon vertreten - nicht anfassen
        if (emp) z.set(f.key, emp);
        else z.delete(f.key);
      }
      return z;
    });
  }

  // Automatisch: je Stand die Person, die die meisten Felder sicher kann
  // (✓); übrige Felder einzeln mit der besten ✓-Person.
  function automatisch() {
    const z = new Map(zuweisung);
    for (const g of gruppen) {
      const frei = g.felder.filter((f) => offen.includes(f) && !z.has(f.key));
      if (!frei.length) continue;
      let best: { emp: string; passt: BetroffenesFeld[] } | null = null;
      for (const emp of kandidaten) {
        const probe = new Map(z);
        const passt: BetroffenesFeld[] = [];
        for (const f of frei)
          if (pruefe(f, emp, probe).status === "ja") {
            probe.set(f.key, emp);
            passt.push(f);
          }
        if (passt.length && (!best || passt.length > best.passt.length)) best = { emp, passt };
      }
      if (best) for (const f of best.passt) z.set(f.key, best.emp);
    }
    for (const f of offen) {
      if (z.has(f.key)) continue;
      const emp = kandidaten.find((e) => pruefe(f, e, z).status === "ja");
      if (emp) z.set(f.key, emp);
    }
    setZuweisung(z);
    const rest = offen.filter((f) => !z.has(f.key)).length;
    setMeldung(rest ? `Vorschlag gemacht - ${rest} Halbtage ohne passende Person, bitte von Hand wählen.` : "Vorschlag gemacht - alle Halbtage vergeben. Bitte prüfen und speichern.");
  }

  // Verlängert: wer den Stand am gleichen Wochentag/Halbtag schon vertritt,
  // übernimmt auch die neuen Tage (sonst wer den Stand zuletzt vertreten hat).
  function fortschreiben() {
    const z = new Map(zuweisung);
    let n = 0;
    for (const f of offen) {
      if (z.has(f.key)) continue;
      const gleich = vertreten.filter((v) => v.stand_id === f.stand_id && v.halbtag === f.halbtag);
      const vorbild = [...gleich.filter((v) => wochentagVon(v.datum) === wochentagVon(f.datum)), ...gleich].sort((a, b) => b.datum.localeCompare(a.datum))[0];
      if (vorbild?.jetzt && pruefe(f, vorbild.jetzt, z).status !== "nein") {
        z.set(f.key, vorbild.jetzt);
        n++;
      }
    }
    setZuweisung(z);
    setMeldung(`${n} Halbtage wie bisher vertreten. ${offen.length - [...z.keys()].filter((k) => offen.some((f) => f.key === k)).length || "Keine"} noch offen.`);
  }

  // --- Speichern ----------------------------------------------------------------------
  async function speichern() {
    if (!ctx || !zuweisung.size) return;
    const sb = getSupabaseClient();
    // Vertreter steht zur selben Zeit woanders -> dort "fehlt" (wie im Wochenplan)
    const freimachen: { datum: string; stand_id: number; halbtag: string }[] = [];
    for (const [key, emp] of zuweisung) {
      const f = felderByKey.get(key)!;
      const tp = ctx.plaene.get(f.datum);
      for (const g of tp?.felder.values() ?? [])
        if (g.halbtag === f.halbtag && g.emp === emp && g.stand_id !== f.stand_id && !zuweisung.has(`${f.datum}|${g.stand_id}|${g.halbtag}`))
          freimachen.push({ datum: f.datum, stand_id: g.stand_id, halbtag: g.halbtag });
    }
    const nein = [...zuweisung].filter(([key, emp]) => pruefe(felderByKey.get(key)!, emp).status === "nein").length;
    const fragen = [
      `${zuweisung.size} Halbtage als Vertretung eintragen?`,
      nein ? `\n${nein} davon passen laut Prüfung NICHT (✗).` : "",
      freimachen.length ? `\n${freimachen.length} Halbtage, an denen die Vertreter sonst stehen, werden dort „fehlt“.` : "",
    ].join("");
    if (!confirm(fragen)) return;
    setSpeichert(true);
    setFehler(null);
    const jetzt = new Date().toISOString();
    if (freimachen.length) {
      const { error } = await sb
        .from("vt_tag_aenderung")
        .upsert(freimachen.map((x) => ({ ...x, employee_id: null, geschlossen: false, geaendert_am: jetzt })), { onConflict: "datum,stand_id,halbtag" });
      if (error) {
        setSpeichert(false);
        setFehler(error.message);
        return load();
      }
    }
    const zeilen = [...zuweisung].map(([key, emp]) => {
      const f = felderByKey.get(key)!;
      return { datum: f.datum, stand_id: f.stand_id, halbtag: f.halbtag, employee_id: emp, geschlossen: false, geaendert_am: jetzt };
    });
    const { error } = await sb.from("vt_tag_aenderung").upsert(zeilen, { onConflict: "datum,stand_id,halbtag" });
    setSpeichert(false);
    if (error) setFehler(error.message);
    else setMeldung(`${zeilen.length} Vertretungen gespeichert.`);
    load();
  }

  // --- Darstellung --------------------------------------------------------------------
  const p = abw ? personById.get(abw.employee_id) : null;
  const zeitraum = abw ? `${formatDatumDE(abw.von)}${abw.bis !== abw.von ? ` – ${formatDatumDE(abw.bis)}` : ""}` : "";
  const offenOhne = offen.filter((f) => !zuweisung.has(f.key)).length;

  function personSelect(value: string, onChange: (v: string) => void, fs: BetroffenesFeld[], leer: string) {
    // Optionen mit "passt x/y" für die übergebenen Felder, beste zuerst
    const zuPruefen = fs.filter((f) => offen.includes(f));
    const opts = kandidaten
      .map((emp) => {
        const z = new Map(zuweisung);
        for (const f of zuPruefen) z.delete(f.key);
        const st = zuPruefen.map((f) => pruefe(f, emp, z).status);
        const ja = st.filter((s) => s === "ja").length;
        const nein = st.filter((s) => s === "nein").length;
        return { emp, ja, nein };
      })
      .sort((a, b) => b.ja - a.ja || a.nein - b.nein || name(a.emp).localeCompare(name(b.emp), "de"));
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 max-w-full" disabled={!darfPflegen || zuPruefen.length === 0}>
        <option value="">{leer}</option>
        {opts.map((o) => (
          <option key={o.emp} value={o.emp}>
            {name(o.emp)}
            {hatFs(o.emp) ? " (FS)" : ""}
            {zuPruefen.length > 1 ? ` – passt ${o.ja}/${zuPruefen.length}` : o.ja ? " ✓" : o.nein ? " ✗" : " ?"}
          </option>
        ))}
      </select>
    );
  }
  const gemeinsam = (fs: BetroffenesFeld[]) => {
    const werte = new Set(fs.filter((f) => offen.includes(f)).map((f) => zuweisung.get(f.key) ?? ""));
    return werte.size === 1 ? [...werte][0] : "";
  };

  return (
    <div className="flex flex-col gap-4 pb-20">
      <VertriebTabs />
      <PageHeader
        icon={UserCheck}
        titel={p ? `Vertretung für ${p.vorname} ${p.name}` : "Vertretung regeln"}
        beschreibung={
          abw
            ? `Abwesend ${zeitraum}${abw.halbtag ? ` (nur ${abw.halbtag === "VM" ? "Vormittag" : "Nachmittag"})` : ""}${abw.grund ? ` · ${abw.grund}` : ""}. Eingetragen werden nur Änderungen für diese Tage - der Grundplan bleibt, danach ist die Person automatisch wieder eingeplant.`
            : ""
        }
        aktionen={
          <Link href="/vertrieb/verfuegbarkeit" className="btn-secondary">
            ← Abwesenheiten
          </Link>
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {!d || !abw ? (
        !fehler && <p className="text-sm text-neutral-500">Lädt …</p>
      ) : felder.length === 0 ? (
        <p className="card text-sm text-neutral-600">In diesem Zeitraum ist {name(abw.employee_id)} an keinem geöffneten Stand eingeplant - keine Vertretung nötig.</p>
      ) : (
        <>
          <div className="card flex flex-col gap-3 text-sm">
            <div>
              <b>{felder.length} Halbtage</b> an {gruppen.length} {gruppen.length === 1 ? "Stand" : "Ständen"} betroffen ·{" "}
              <span className="text-emerald-700">{vertreten.length} schon vertreten</span> ·{" "}
              <span className={offen.length ? "font-semibold text-beere-700" : ""}>{offen.length} offen</span>
              {zuweisung.size > 0 && <> · {zuweisung.size} neu vorgesehen</>}
            </div>
            {darfPflegen && offen.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Ein Vertreter für alles:</span>
                {personSelect(gemeinsam(offen), (v) => setzeFelder(offen, v), offen, "— wählen —")}
                <button className="btn-secondary" onClick={automatisch}>
                  Automatisch vorschlagen
                </button>
                {vertreten.length > 0 && (
                  <button className="btn-secondary" onClick={fortschreiben} title="Für verlängerte Abwesenheit: wer schon vertritt, übernimmt auch die neuen Tage">
                    Wie bisher fortschreiben
                  </button>
                )}
                {zuweisung.size > 0 && (
                  <button className="btn-secondary" onClick={() => (setZuweisung(new Map()), setMeldung(null))}>
                    Zurücksetzen
                  </button>
                )}
              </div>
            )}
            {meldung && <div className="text-emerald-800">{meldung}</div>}
          </div>

          {gruppen.map((g) => {
            const st = standById.get(g.stand_id);
            const fahrerStand = ctx?.fahrer.MO_SA.has(g.stand_id) || ctx?.fahrer.SO.has(g.stand_id);
            const gOffen = g.felder.filter((f) => offen.includes(f));
            const tage = [...new Set(g.felder.map((f) => wochentagVon(f.datum)))].sort().map((t) => WT[t]).join(" ");
            const halb = [...new Set(g.felder.map((f) => f.halbtag))];
            const probleme = gOffen.filter((f) => {
              const e = zuweisung.get(f.key);
              return !e || pruefe(f, e).status !== "ja";
            }).length;
            return (
              <details key={g.stand_id} className="card p-0" open={gruppen.length <= 3 || probleme > 0}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="font-semibold">
                    Stand {st?.nummer} · {st?.name}
                    {fahrerStand && <Car className="ml-1 inline h-4 w-4 text-violet-700" aria-label="Fahrer-Stand" />}
                  </span>
                  <span className="text-sm text-neutral-600">
                    {tage} · {halb.length === 2 ? "ganztags" : halb[0] === "VM" ? "vormittags" : "nachmittags"} · {g.felder.length} Halbtage
                    {gOffen.length < g.felder.length && ` (${g.felder.length - gOffen.length} schon vertreten)`}
                  </span>
                  {gOffen.length > 0 && darfPflegen && (
                    <span className="ml-auto flex items-center gap-1 text-sm" onClick={(e) => e.preventDefault()}>
                      alle:
                      {personSelect(gemeinsam(gOffen), (v) => setzeFelder(gOffen, v), gOffen, "— wählen —")}
                    </span>
                  )}
                </summary>
                <div className="overflow-x-auto border-t border-linie">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className="w-32">Tag</th>
                        <th>Vertretung</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.felder.map((f) => {
                        const istOffen = offen.includes(f);
                        const emp = zuweisung.get(f.key) ?? "";
                        const pr = emp ? pruefe(f, emp) : null;
                        return (
                          <tr key={f.key} className={!istOffen ? "text-neutral-500" : ""}>
                            <td className="whitespace-nowrap align-top">
                              <div className="font-medium">
                                {WT[wochentagVon(f.datum)]} {datumKurz(f.datum)} {f.halbtag}
                              </div>
                              <div className="text-xs text-neutral-500">
                                {zeitKurz(f.von)}–{zeitKurz(f.bis)}
                              </div>
                            </td>
                            <td>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                {istOffen ? (
                                  personSelect(emp, (v) => setzeFelder([f], v), [f], f.jetzt ? "— noch offen —" : "— noch offen („fehlt“) —")
                                ) : (
                                  <span>vertreten durch {name(f.jetzt)}</span>
                                )}
                                <span className={`text-xs ${pr?.status === "nein" ? "text-beere-700" : pr?.status === "?" ? "text-amber-700" : "text-emerald-700"}`}>
                                  {pr ? `${ICON[pr.status]} ${pr.gruende.join(" · ")}` : istOffen ? <span className="text-beere-700">noch niemand</span> : ""}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}

          {darfPflegen && (
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-linie bg-white/95 px-4 py-2 shadow-lg">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 pr-20 text-sm">
                <span>
                  {zuweisung.size} Halbtage vorgesehen{offenOhne ? ` · ${offenOhne} noch ohne Vertretung` : ""}
                </span>
                <button className="btn ml-auto" onClick={speichern} disabled={!zuweisung.size || speichert}>
                  {speichert ? "Speichert …" : "Vertretungen speichern"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-neutral-500">Lädt …</p>}>
      <Vertretung />
    </Suspense>
  );
}
