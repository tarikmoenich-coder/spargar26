"use client";

// Prämien → Erdbeeren: Saison-Übersicht "Je Person" und "Tagesliste" (alle
// Felder eines Tages) - Aufbau wie Prämien → Spargel (Nutzer-Wunsch
// 2026-12-01). Reine Anzeige aus der Sicht erdbeeren_praemie_tag.
// Nicht lohnwirksame Zeilen (Saison 2026, aus der Excel übernommen und dort
// abgerechnet) zeigen die rechnerische Prämie (praemie_berechnet).

import { Kennzahl } from "@/components/Uebersicht";
import { Clock, Euro, Printer, Scale, Trash2, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { ladeAlleSeiten } from "@/lib/ladeAlle";
import { formatDatumDE, formatEuro, formatMenge } from "@/lib/format";
import { sucheNormal } from "@/lib/suche";
import type { ErdbeerenPraemieTag } from "@/lib/types";

const MONATE: Record<number, string> = { 3: "März", 4: "April", 5: "Mai", 6: "Juni", 7: "Juli", 8: "August", 9: "September", 10: "Oktober" };
const monatVon = (iso: string) => Number(iso.slice(5, 7));
const praemieVon = (z: ErdbeerenPraemieTag) => Number((z.lohnwirksam === false ? z.praemie_berechnet : z.praemie) ?? 0);

interface Person {
  name: string;
  pnr: string;
}

export default function ErdbeerUebersicht({ ansicht }: { ansicht: "personen" | "tag" }) {
  const [jahre, setJahre] = useState<number[]>([]);
  const [saison, setSaison] = useState<number | null>(null);
  const [zeilen, setZeilen] = useState<ErdbeerenPraemieTag[]>([]);
  const [personen, setPersonen] = useState<Record<string, Person>>({});
  const [mindestlohn, setMindestlohn] = useState<Record<number, number>>({});
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [suche, setSuche] = useState("");

  // Saisons mit Daten, Namen und Mindestlohn einmalig
  useEffect(() => {
    (async () => {
      const sb = getSupabaseClient();
      const [erst, letzt, e, v] = await Promise.all([
        sb.from("erdbeeren_rohdaten").select("datum").order("datum").limit(1).maybeSingle(),
        sb.from("erdbeeren_rohdaten").select("datum").order("datum", { ascending: false }).limit(1).maybeSingle(),
        ladeAlleSeiten<{ id: string; name: string; vorname: string; personal_nr: string | null }>((von, bis) =>
          sb.from("employees").select("id, name, vorname, personal_nr").order("id").range(von, bis)
        ),
        sb.from("verpflegungssaetze").select("saison_jahr, mindestlohn"),
      ]);
      setPersonen(Object.fromEntries(e.map((x) => [x.id, { name: `${x.name}, ${x.vorname}`, pnr: x.personal_nr ?? "" }])));
      setMindestlohn(
        Object.fromEntries(
          ((v.data as { saison_jahr: number; mindestlohn: number | null }[]) ?? [])
            .filter((x) => x.mindestlohn)
            .map((x) => [x.saison_jahr, Number(x.mindestlohn)])
        )
      );
      const a = (erst.data as { datum: string } | null)?.datum;
      const b = (letzt.data as { datum: string } | null)?.datum;
      if (!a || !b) {
        setLaedt(false);
        return;
      }
      const liste: number[] = [];
      for (let j = Number(b.slice(0, 4)); j >= Number(a.slice(0, 4)); j--) liste.push(j);
      setJahre(liste);
      setSaison((s) => s ?? liste[0]);
    })();
  }, []);

  // Zeilen der gewählten Saison
  useEffect(() => {
    if (saison === null) return;
    (async () => {
      setLaedt(true);
      const sb = getSupabaseClient();
      try {
        const z = await ladeAlleSeiten<ErdbeerenPraemieTag>((von, bis) =>
          sb
            .from("erdbeeren_praemie_tag")
            .select("*")
            .gte("datum", `${saison}-01-01`)
            .lte("datum", `${saison}-12-31`)
            .order("datum")
            .order("id")
            .range(von, bis)
        );
        setZeilen(z);
        setFehler(null);
      } catch (err) {
        setFehler(String(err));
      }
      setLaedt(false);
    })();
  }, [saison]);

  const tage = useMemo(() => Array.from(new Set(zeilen.map((z) => z.datum))).sort(), [zeilen]);
  useEffect(() => {
    if (tage.length > 0 && !tage.includes(tag)) setTag(tage[tage.length - 1]);
  }, [tage, tag]);

  const name = (id: string) => personen[id]?.name ?? "?";
  const pnr = (id: string) => personen[id]?.pnr ?? "";
  const ml = saison !== null ? mindestlohn[saison] ?? null : null;

  const summe = useMemo(() => {
    const s = { steigen: 0, sut: 0, std: 0, praemie: 0, personen: new Set<string>(), tage: 0, tageMit: 0 };
    for (const z of zeilen) {
      s.steigen += Number(z.steigen);
      s.sut += Number(z.sut);
      s.std += Number(z.stunden);
      const p = praemieVon(z);
      s.praemie += p;
      s.personen.add(z.employee_id);
      s.tage += 1;
      if (p > 0) s.tageMit += 1;
    }
    return s;
  }, [zeilen]);
  const nichtLohnwirksam = zeilen.some((z) => z.lohnwirksam === false);

  const monate = useMemo(() => Array.from(new Set(zeilen.map((z) => monatVon(z.datum)))).sort((a, b) => a - b), [zeilen]);

  const jePerson = useMemo(() => {
    const m = new Map<string, { id: string; tage: Set<string>; steigen: number; sut: number; std: number; praemie: number; monat: Record<number, number> }>();
    for (const z of zeilen) {
      const p = m.get(z.employee_id) ?? { id: z.employee_id, tage: new Set<string>(), steigen: 0, sut: 0, std: 0, praemie: 0, monat: {} };
      p.tage.add(z.datum);
      p.steigen += Number(z.steigen);
      p.sut += Number(z.sut);
      p.std += Number(z.stunden);
      const pr = praemieVon(z);
      p.praemie += pr;
      p.monat[monatVon(z.datum)] = (p.monat[monatVon(z.datum)] ?? 0) + pr;
      m.set(z.employee_id, p);
    }
    const q = sucheNormal(suche);
    return Array.from(m.values())
      .filter((p) => !q || sucheNormal(name(p.id)).includes(q) || sucheNormal(pnr(p.id)).includes(q))
      .sort((a, b) => b.praemie - a.praemie);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zeilen, personen, suche]);

  const tagZeilen = useMemo(
    () =>
      zeilen
        .filter((z) => z.datum === tag)
        .sort((a, b) => a.parzelle_name.localeCompare(b.parzelle_name, "de") || name(a.employee_id).localeCompare(name(b.employee_id), "de")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zeilen, tag, personen]
  );
  const tagFelder = useMemo(() => {
    const m = new Map<string, { steigen: number; sut: number; std: number; praemie: number; norm: number | null; n: number }>();
    for (const z of tagZeilen) {
      const f = m.get(z.parzelle_name) ?? { steigen: 0, sut: 0, std: 0, praemie: 0, norm: z.norm_steigen_pro_stunde, n: 0 };
      f.steigen += Number(z.steigen);
      f.sut += Number(z.sut);
      f.std += Number(z.stunden);
      f.praemie += praemieVon(z);
      f.n += 1;
      m.set(z.parzelle_name, f);
    }
    return Array.from(m.entries());
  }, [tagZeilen]);

  const proStd = (menge: number, std: number) => formatMenge(std ? menge / std : null, 2);

  if (saison === null && !laedt) return <p className="text-sm text-neutral-500">Noch keine Erdbeerdaten vorhanden.</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {jahre.length > 0 && (
          <select value={saison ?? ""} onChange={(e) => setSaison(Number(e.target.value))} aria-label="Saison">
            {jahre.map((j) => (
              <option key={j} value={j}>
                Saison {j}
              </option>
            ))}
          </select>
        )}
        {nichtLohnwirksam && (
          <span className="text-xs text-neutral-500">
            Übernommen aus der Excel „Erdbeerprämien {saison}“ – nicht lohnwirksam (lief über die Excel), gezeigt wird die rechnerische Prämie.
          </span>
        )}
      </div>

      {fehler && <p className="text-sm text-beere-700">Konnte nicht geladen werden: {fehler}</p>}
      {laedt ? (
        <p className="text-neutral-500">Lädt…</p>
      ) : zeilen.length === 0 ? (
        <p className="text-sm text-neutral-500">Keine Einträge für {saison}.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 print:hidden">
            <Kennzahl icon={Scale} titel="Steigen" wert={formatMenge(summe.steigen, 0)} />
            <Kennzahl icon={Trash2} titel="Sut" wert={formatMenge(summe.sut, 0)} unter="zählt zur Prämie" />
            <Kennzahl icon={Clock} titel="Stunden" wert={formatMenge(summe.std, 0)} />
            <Kennzahl icon={Scale} titel="Ø Steigen je Stunde" wert={formatMenge(summe.std ? summe.steigen / summe.std : null, 2)} unter={`mit Sut ${proStd(summe.steigen + summe.sut, summe.std)}`} />
            <Kennzahl icon={Users} titel="Personen" wert={summe.personen.size} />
            <Kennzahl icon={Euro} titel="Prämie" wert={formatEuro(summe.praemie)} ton="gruen" />
            <Kennzahl
              icon={Users}
              titel="Anteil mit Prämie"
              wert={summe.tage ? `${formatMenge((summe.tageMit / summe.tage) * 100, 0)} %` : "—"}
              unter="der Personen-Tage"
            />
            <Kennzahl
              icon={Euro}
              titel="Prämienquote"
              wert={ml && summe.std ? `${formatMenge((summe.praemie / (summe.std * ml)) * 100, 1)} %` : "—"}
              unter="Prämie ÷ (Stunden × Mindestlohn)"
            />
          </div>

          {ansicht === "personen" && (
            <div className="flex flex-col gap-3">
              <input
                className="max-w-xs print:hidden"
                placeholder="Name oder Personalnummer suchen"
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
              />
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Pers.-Nr.</th>
                      <th className="text-right">Tage</th>
                      <th className="text-right">Steigen</th>
                      <th className="text-right">Sut</th>
                      <th className="text-right">Std.</th>
                      <th className="text-right" title="(Steigen + Sut) je Stunde">je Std.</th>
                      {monate.map((m) => (
                        <th key={m} className="text-right">
                          {MONATE[m] ?? m}
                        </th>
                      ))}
                      <th className="text-right">Prämie</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jePerson.map((p) => (
                      <tr key={p.id}>
                        <td className="whitespace-nowrap">{name(p.id)}</td>
                        <td className="text-neutral-500">{pnr(p.id)}</td>
                        <td className="text-right tabular-nums">{p.tage.size}</td>
                        <td className="text-right tabular-nums">{formatMenge(p.steigen, 0)}</td>
                        <td className="text-right tabular-nums">{p.sut ? formatMenge(p.sut, 0) : ""}</td>
                        <td className="text-right tabular-nums">{formatMenge(p.std, 1)}</td>
                        <td className="text-right tabular-nums">{proStd(p.steigen + p.sut, p.std)}</td>
                        {monate.map((m) => (
                          <td key={m} className="text-right tabular-nums">
                            {p.monat[m] ? formatEuro(p.monat[m]) : ""}
                          </td>
                        ))}
                        <td className="text-right font-medium tabular-nums">{p.praemie ? formatEuro(p.praemie) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold">
                      <td colSpan={3}>Summe ({jePerson.length} Personen)</td>
                      <td className="text-right tabular-nums">{formatMenge(jePerson.reduce((a, p) => a + p.steigen, 0), 0)}</td>
                      <td className="text-right tabular-nums">{formatMenge(jePerson.reduce((a, p) => a + p.sut, 0), 0)}</td>
                      <td className="text-right tabular-nums">{formatMenge(jePerson.reduce((a, p) => a + p.std, 0), 1)}</td>
                      <td />
                      {monate.map((m) => (
                        <td key={m} className="text-right tabular-nums">
                          {formatEuro(jePerson.reduce((a, p) => a + (p.monat[m] ?? 0), 0))}
                        </td>
                      ))}
                      <td className="text-right tabular-nums">{formatEuro(jePerson.reduce((a, p) => a + p.praemie, 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {ansicht === "tag" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button type="button" className="btn-secondary" disabled={tage.indexOf(tag) <= 0} onClick={() => setTag(tage[tage.indexOf(tag) - 1])}>
                  ←
                </button>
                <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
                  {tage.map((t) => (
                    <option key={t} value={t}>
                      {formatDatumDE(t)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={tage.indexOf(tag) >= tage.length - 1}
                  onClick={() => setTag(tage[tage.indexOf(tag) + 1])}
                >
                  →
                </button>
                {(() => {
                  const mit = tagZeilen.filter((z) => praemieVon(z) > 0).length;
                  const pr = tagZeilen.reduce((a, z) => a + praemieVon(z), 0);
                  const std = tagZeilen.reduce((a, z) => a + Number(z.stunden), 0);
                  return tagZeilen.length > 0 ? (
                    <span className="text-sm text-neutral-700">
                      {tagZeilen.length} Zeilen · Prämie <b>{formatEuro(pr)}</b> · Anteil mit Prämie{" "}
                      <b>{formatMenge((mit / tagZeilen.length) * 100, 0)} %</b> ({mit} von {tagZeilen.length}) · Prämienquote{" "}
                      <b>{ml && std ? `${formatMenge((pr / (std * ml)) * 100, 1)} %` : "—"}</b>
                    </span>
                  ) : null;
                })()}
                <button type="button" className="btn-secondary ml-auto" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Tagesliste drucken
                </button>
              </div>

              <h2 className="hidden text-lg font-semibold print:block">Erdbeeren – {formatDatumDE(tag)}</h2>

              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Feld</th>
                      <th className="text-right">Personen</th>
                      <th className="text-right">Steigen</th>
                      <th className="text-right">Sut</th>
                      <th className="text-right">Std.</th>
                      <th className="text-right">je Std.</th>
                      <th className="text-right">Norm</th>
                      <th className="text-right">Prämie</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tagFelder.map(([feld, f]) => (
                      <tr key={feld}>
                        <td className="whitespace-nowrap">{feld}</td>
                        <td className="text-right tabular-nums">{f.n}</td>
                        <td className="text-right tabular-nums">{formatMenge(f.steigen, 0)}</td>
                        <td className="text-right tabular-nums">{f.sut ? formatMenge(f.sut, 0) : ""}</td>
                        <td className="text-right tabular-nums">{formatMenge(f.std, 1)}</td>
                        <td className="text-right tabular-nums">{proStd(f.steigen + f.sut, f.std)}</td>
                        <td className="text-right tabular-nums">{formatMenge(f.norm, 2)}</td>
                        <td className="text-right font-medium tabular-nums">{formatEuro(f.praemie)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Feld</th>
                      <th>Person</th>
                      <th>Pers.-Nr.</th>
                      <th className="text-right">Steigen</th>
                      <th className="text-right">Sut</th>
                      <th className="text-right">Std.</th>
                      <th className="text-right" title="(Steigen + Sut) je Stunde">je Std.</th>
                      <th className="text-right">Norm</th>
                      <th className="text-right">Prämie</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tagZeilen.map((z) => (
                      <tr key={z.id} className={z.praemie_storniert ? "text-neutral-400" : ""}>
                        <td className="whitespace-nowrap">{z.parzelle_name}</td>
                        <td className="whitespace-nowrap">{name(z.employee_id)}</td>
                        <td className="text-neutral-500">{pnr(z.employee_id)}</td>
                        <td className="text-right tabular-nums">{formatMenge(z.steigen, 0)}</td>
                        <td className="text-right tabular-nums">{Number(z.sut) ? formatMenge(z.sut, 0) : ""}</td>
                        <td className="text-right tabular-nums">{formatMenge(z.stunden, 2)}</td>
                        <td className="text-right tabular-nums">{proStd(Number(z.steigen) + Number(z.sut), Number(z.stunden))}</td>
                        <td className="text-right tabular-nums">{formatMenge(z.norm_steigen_pro_stunde, 2)}</td>
                        <td className="text-right font-medium tabular-nums">
                          {z.praemie_storniert ? (
                            <span className="text-xs font-normal" title={z.storno_grund ?? undefined}>
                              storniert
                            </span>
                          ) : praemieVon(z) ? (
                            formatEuro(praemieVon(z))
                          ) : (
                            ""
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold">
                      <td colSpan={3}>Summe</td>
                      <td className="text-right tabular-nums">{formatMenge(tagZeilen.reduce((a, z) => a + Number(z.steigen), 0), 0)}</td>
                      <td className="text-right tabular-nums">{formatMenge(tagZeilen.reduce((a, z) => a + Number(z.sut), 0), 0)}</td>
                      <td className="text-right tabular-nums">{formatMenge(tagZeilen.reduce((a, z) => a + Number(z.stunden), 0), 2)}</td>
                      <td colSpan={2} />
                      <td className="text-right tabular-nums">{formatEuro(tagZeilen.reduce((a, z) => a + praemieVon(z), 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
