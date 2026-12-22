"use client";

// Vertrieb → Mieten (Standmieten Paket 3, docs/standmieten-plan.md):
// Saisonübersicht je Stand, fällige Zahlungen mit Ampel, offene Vereinbarungen,
// Barzahler, Summen, Druck und Excel. Nur mit Recht vertrieb.mieten.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, FileSpreadsheet, Printer } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import { formatDatumDE, formatEuro } from "@/lib/format";
import { planungsSaison } from "@/lib/vertrieb";
import { sucheNormal } from "@/lib/suche";
import { BAR_RHYTHMEN, VERTRAG_STATUS, ZAHLUNGSARTEN, labelVon, mieteKurz, telLink, vermieterName } from "@/lib/standmieten";
import { mietSummen, mietZeilen, offeneFaelligkeiten, type Ampel, type MietZeile } from "@/lib/standmietenListe";
import type { VtStandMiete, VtStandMieteRate, VtStandSaison, VtVermieter } from "@/lib/types";

const euro = (x: number) => `${formatEuro(x)} €`;
const heuteIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

const AMPEL_TEXT: Record<Ampel, string> = { ueberfaellig: "überfällig", woche: "diese Woche", spaeter: "später" };
const AMPEL_KLASSE: Record<Ampel, string> = { ueberfaellig: "badge-danger", woche: "badge-warn", spaeter: "badge-neutral" };

type Filter = "alle" | "faellig" | "vertrag" | "rechnung" | "ohne";

export default function MietenPage() {
  const { profile, userId, loading: profilLaedt } = useProfile();
  const darfLesen = darf(profile, "vertrieb.mieten:L");
  const darfPflegen = darf(profile, "vertrieb.mieten:S");

  const [jahr, setJahr] = useState(planungsSaison());
  const [staende, setStaende] = useState<MietZeile["stand"][]>([]);
  const [vermieter, setVermieter] = useState<VtVermieter[]>([]);
  const [mieten, setMieten] = useState<VtStandMiete[]>([]);
  const [raten, setRaten] = useState<VtStandMieteRate[]>([]);
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [region, setRegion] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [arbeitet, setArbeitet] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const heute = heuteIso();

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [s, v, m, ss] = await Promise.all([
      sb.from("vt_stand").select("id, nummer, name, region, aktiv, vermieter_id").order("nummer"),
      sb.from("vt_vermieter").select("*"),
      sb.from("vt_stand_miete").select("*").eq("saison_jahr", jahr),
      sb.from("vt_stand_saison").select("*").eq("saison_jahr", jahr),
    ]);
    const ms = (m.data as VtStandMiete[]) ?? [];
    const r = ms.length
      ? await sb.from("vt_stand_miete_rate").select("*").in("miete_id", ms.map((x) => x.id))
      : { data: [], error: null };
    setFehler(s.error?.message ?? v.error?.message ?? m.error?.message ?? r.error?.message ?? null);
    setStaende((s.data as MietZeile["stand"][]) ?? []);
    setVermieter((v.data as VtVermieter[]) ?? []);
    setMieten(ms);
    setRaten((r.data as VtStandMieteRate[]) ?? []);
    setStandSaison(ss.error ? [] : ((ss.data as VtStandSaison[]) ?? []));
    setLaedt(false);
  }, [jahr]);

  useEffect(() => {
    if (darfLesen) load();
  }, [darfLesen, load]);

  const zeilen = useMemo(
    () => mietZeilen({ staende, vermieter, mieten, raten, standSaison, heute }),
    [staende, vermieter, mieten, raten, standSaison, heute]
  );
  const regionen = useMemo(
    () => Array.from(new Set(staende.map((s) => s.region).filter((r): r is string => !!r))).sort((a, b) => a.localeCompare(b, "de")),
    [staende]
  );
  const imGebiet = useMemo(
    () => zeilen.filter((z) => !region || (region === "-" ? !z.stand.region : z.stand.region === region)),
    [zeilen, region]
  );
  const sichtbar = useMemo(() => {
    const q = sucheNormal(suche);
    return imGebiet.filter((z) => {
      if (filter === "faellig" && !(z.ampel === "ueberfaellig" || z.ampel === "woche")) return false;
      if (filter === "vertrag" && !z.vertragOffen) return false;
      if (filter === "rechnung" && !z.rechnungFehlt) return false;
      if (filter === "ohne" && z.miete) return false;
      if (!q) return true;
      return sucheNormal(`${z.stand.nummer} ${z.stand.name} ${vermieterName(z.vermieter)}`).includes(q);
    });
  }, [imGebiet, suche, filter]);

  const summen = useMemo(() => mietSummen(imGebiet), [imGebiet]);
  const faellig = useMemo(() => offeneFaelligkeiten(imGebiet, heute).filter((o) => o.ampel !== "spaeter"), [imGebiet, heute]);
  const vertragOffen = imGebiet.filter((z) => z.vertragOffen);
  const rechnungFehlt = imGebiet.filter((z) => z.rechnungFehlt);
  const barzahler = imGebiet.filter((z) => z.miete?.zahlungsart === "bar" && z.miete.vertrag_status !== "abgesagt" && z.stand.aktiv);
  const ohneEintrag = imGebiet.filter((z) => !z.miete).length;
  const nochNichts = mieten.length === 0;

  async function bezahlt(r: VtStandMieteRate) {
    const { error } = await getSupabaseClient().from("vt_stand_miete_rate").update({ bezahlt_am: heute, bezahlt_von: userId ?? null }).eq("id", r.id);
    if (error) return setFehler(error.message);
    load();
  }

  async function alleVorjahr() {
    if (arbeitet) return;
    if (!window.confirm(`Alle Vereinbarungen aus ${jahr - 1} nach ${jahr} übernehmen? Stände, die für ${jahr} schon etwas haben, bleiben unverändert. Abgesagte werden nicht übernommen.`)) return;
    setArbeitet(true);
    const { data, error } = await getSupabaseClient().rpc("vt_miete_vorjahr_uebernehmen", { p_jahr: jahr, p_stand_id: null });
    setArbeitet(false);
    if (error) return setFehler(error.message);
    setMeldung(`${data ?? 0} Vereinbarungen aus ${jahr - 1} übernommen.`);
    load();
  }

  if (!profilLaedt && !darfLesen) {
    return (
      <div className="flex flex-col gap-6">
        <VertriebTabs />
        <p className="text-sm text-neutral-600">Für Standmieten fehlt das Recht „Standmieten &amp; Vermieter“.</p>
      </div>
    );
  }

  const jahre = [planungsSaison() + 1, planungsSaison(), planungsSaison() - 1, planungsSaison() - 2];
  const standLink = (z: MietZeile, text?: string) => (
    <Link href={`/vertrieb/stand/${z.stand.id}?reiter=miete`} className="hover:underline">
      {text ?? `${z.stand.nummer} ${z.stand.name}`}
    </Link>
  );

  return (
    <div className="flex flex-col gap-6">
      <VertriebTabs />
      <PageHeader
        icon={Banknote}
        titel={`Standmieten ${jahr}`}
        beschreibung="Miete, Fälligkeiten und Vereinbarungen je Stand. Eintragen und abhaken am Stand (Reiter „Vermieter & Miete“)."
        aktionen={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select value={jahr} onChange={(e) => setJahr(Number(e.target.value))} aria-label="Saison">
              {jahre.map((j) => (
                <option key={j} value={j}>
                  Saison {j}
                </option>
              ))}
            </select>
            <button className="btn-secondary" onClick={async () => (await import("@/lib/standmietenExport")).standmietenExcel(sichtbar, jahr)} disabled={!sichtbar.length}>
              <FileSpreadsheet className="mr-1 inline h-4 w-4" />
              Excel
            </button>
            <button className="btn-secondary" onClick={() => window.print()}>
              <Printer className="mr-1 inline h-4 w-4" />
              Drucken
            </button>
          </div>
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {meldung && <p className="text-sm text-emerald-700">{meldung}</p>}

      {!laedt && darfPflegen && nochNichts && (
        <div className="card flex flex-wrap items-center gap-3 text-sm print:hidden">
          <span>Für {jahr} ist noch keine Miete eingetragen.</span>
          <button className="btn" disabled={arbeitet} onClick={alleVorjahr}>
            Alle wie {jahr - 1} übernehmen
          </button>
          <span className="text-xs text-neutral-500">Fälligkeiten ein Jahr später, Zahlungen und Rechnungseingang leer, Status „offen“ (Dauerverträge „bestätigt“).</span>
        </div>
      )}

      {/* Summen */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card">
          <div className="text-xs text-neutral-500">Miete gesamt</div>
          <div className="text-lg font-semibold tabular-nums">{euro(summen.gesamt)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-neutral-500">bezahlt</div>
          <div className="text-lg font-semibold tabular-nums">{euro(summen.bezahlt)}</div>
        </div>
        <div className="card">
          <div className="text-xs text-neutral-500">offen</div>
          <div className="text-lg font-semibold tabular-nums">{euro(summen.offen)}</div>
        </div>
        <div className="card text-xs text-neutral-500">
          {summen.ohneFaelligkeiten > 0 && <div>{summen.ohneFaelligkeiten} ohne Fälligkeiten (zählen ganz als offen)</div>}
          {summen.nichtSummierbar > 0 && <div>{summen.nichtSummierbar} je Monat/Woche/Tag ohne Fälligkeiten – nicht in der Summe</div>}
          {summen.inWare > 0 && <div>{summen.inWare} in Ware – nicht in der Summe</div>}
          {ohneEintrag > 0 && <div>{ohneEintrag} aktive Stände ohne Eintrag</div>}
          {!summen.ohneFaelligkeiten && !summen.nichtSummierbar && !summen.inWare && !ohneEintrag && <div>Alle Stände eingetragen.</div>}
        </div>
      </div>

      {/* Handlungsbedarf */}
      {(faellig.length > 0 || vertragOffen.length > 0 || rechnungFehlt.length > 0 || barzahler.length > 0) && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {faellig.length > 0 && (
            <section className="card flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Fällig</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {faellig.map(({ zeile, rate, ampel }) => (
                  <li key={rate.id} className="flex flex-wrap items-center gap-2">
                    <span className={AMPEL_KLASSE[ampel]}>{AMPEL_TEXT[ampel]}</span>
                    <span className="tabular-nums">{formatDatumDE(rate.faellig_am)}</span>
                    <span>{standLink(zeile)}</span>
                    <span className="tabular-nums text-neutral-600">{rate.betrag != null ? euro(rate.betrag) : ""}</span>
                    <span className="text-xs text-neutral-500">{labelVon(ZAHLUNGSARTEN, zeile.miete?.zahlungsart)}</span>
                    {darfPflegen && (
                      <button className="ml-auto text-xs text-emerald-700 hover:underline print:hidden" onClick={() => bezahlt(rate)} title="Heute als bezahlt markieren (Datum am Stand änderbar)">
                        bezahlt
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {vertragOffen.length > 0 && (
            <section className="card flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Vereinbarung offen ({vertragOffen.length})</h2>
              <p className="text-xs text-neutral-500">Aktive Stände ohne Zusage für {jahr}.</p>
              <ul className="flex flex-col gap-1 text-sm">
                {vertragOffen.map((z) => (
                  <li key={z.stand.id} className="flex flex-wrap items-center gap-2">
                    {standLink(z)}
                    <span className="text-xs text-neutral-500">{z.miete ? labelVon(VERTRAG_STATUS, z.miete.vertrag_status) : "nichts eingetragen"}</span>
                    {z.geoeffnet.ab && <span className="text-xs text-neutral-500">· öffnet {formatDatumDE(z.geoeffnet.ab)}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {rechnungFehlt.length > 0 && (
            <section className="card flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Rechnung noch nicht da ({rechnungFehlt.length})</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {rechnungFehlt.map((z) => (
                  <li key={z.stand.id} className="flex flex-wrap items-center gap-2">
                    {standLink(z)}
                    <span className="text-xs text-neutral-500">{vermieterName(z.vermieter)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {barzahler.length > 0 && (
            <section className="card flex flex-col gap-2">
              <h2 className="text-sm font-semibold">Barzahlung im Markt ({barzahler.length})</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {barzahler.map((z) => (
                  <li key={z.stand.id} className="flex flex-wrap items-center gap-2">
                    {standLink(z)}
                    <span className="tabular-nums text-neutral-600">{mieteKurz(z.miete)}</span>
                    <span className="text-xs text-neutral-500">
                      {z.miete?.bar_rhythmus ? labelVon(BAR_RHYTHMEN, z.miete.bar_rhythmus) : "Rhythmus nicht eingetragen"}
                      {z.geoeffnet.ab || z.geoeffnet.bis
                        ? ` · geöffnet ${z.geoeffnet.ab ? `ab ${formatDatumDE(z.geoeffnet.ab)}` : ""}${z.geoeffnet.bis ? ` bis ${formatDatumDE(z.geoeffnet.bis)}` : ""}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Filter */}
      <div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
        <input placeholder="Suchen (Stand, Vermieter)" value={suche} onChange={(e) => setSuche(e.target.value)} />
        {regionen.length > 0 && (
          <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Region">
            <option value="">alle Regionen</option>
            {regionen.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value="-">ohne Region</option>
          </select>
        )}
        <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Filter">
          <option value="alle">alle Stände</option>
          <option value="faellig">fällig (überfällig / diese Woche)</option>
          <option value="vertrag">Vereinbarung offen</option>
          <option value="rechnung">Rechnung fehlt</option>
          <option value="ohne">nichts eingetragen</option>
        </select>
        <span className="text-neutral-500">
          {sichtbar.length} von {zeilen.length} Ständen
        </span>
      </div>

      {!laedt && zeilen.length === 0 ? (
        <EmptyState icon={Banknote} text="Keine Stände vorhanden." />
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Stand</th>
                <th>Vermieter</th>
                <th>Miete</th>
                <th>Zahlung</th>
                <th>Vereinbarung</th>
                <th>nächste Fälligkeit</th>
                <th className="text-right">bezahlt</th>
                <th>Rechnung</th>
              </tr>
            </thead>
            <tbody>
              {sichtbar.map((z) => {
                const m = z.miete;
                const tel = z.vermieter?.mobil || z.vermieter?.telefon;
                return (
                  <tr key={z.stand.id} className={z.stand.aktiv ? "" : "opacity-50"}>
                    <td>
                      {standLink(z)}
                      {z.stand.region && <span className="ml-1.5 text-xs text-neutral-400">{z.stand.region}</span>}
                    </td>
                    <td className="text-xs">
                      {z.vermieter ? (
                        <>
                          <div>{vermieterName(z.vermieter)}</div>
                          {tel && (
                            <a href={telLink(tel)} className="text-emerald-700 hover:underline">
                              {tel}
                            </a>
                          )}
                        </>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap tabular-nums">{mieteKurz(m) || <span className="text-neutral-400">—</span>}</td>
                    <td className="text-xs">
                      {m?.zahlungsart ? labelVon(ZAHLUNGSARTEN, m.zahlungsart) : <span className="text-neutral-400">—</span>}
                      {m?.bar_rhythmus && <span className="text-neutral-500"> · {labelVon(BAR_RHYTHMEN, m.bar_rhythmus)}</span>}
                    </td>
                    <td className="whitespace-nowrap text-xs">
                      {m ? (
                        <>
                          <span className={m.vertrag_status === "abgesagt" ? "text-neutral-400 line-through" : z.vertragOffen ? "text-amber-700" : ""}>
                            {labelVon(VERTRAG_STATUS, m.vertrag_status)}
                          </span>
                          {m.vertrag_am && <span className="text-neutral-500"> {formatDatumDE(m.vertrag_am)}</span>}
                        </>
                      ) : (
                        <span className="text-neutral-400">nichts eingetragen</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-xs tabular-nums">
                      {z.naechste ? (
                        <span className={z.ampel === "ueberfaellig" ? "text-beere-600" : z.ampel === "woche" ? "text-amber-700" : ""}>
                          {formatDatumDE(z.naechste.faellig_am)}
                          {z.naechste.betrag != null && ` · ${euro(z.naechste.betrag)}`}
                        </span>
                      ) : z.raten.length ? (
                        <span className="text-neutral-500">alles bezahlt</span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right text-xs tabular-nums">
                      {z.raten.length ? (
                        <>
                          {euro(z.bezahlt)}
                          {z.soll != null && <span className="text-neutral-400"> / {euro(z.soll)}</span>}
                        </>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-xs">
                      {m?.rechnung_erhalten_am ? (
                        formatDatumDE(m.rechnung_erhalten_am)
                      ) : z.rechnungFehlt ? (
                        <span className="text-amber-700">fehlt</span>
                      ) : (
                        <span className="text-neutral-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
