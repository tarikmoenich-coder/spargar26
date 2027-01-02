"use client";

// Vertrieb → WaWi (Nutzer 2027-01-02, docs/verkaufssteuerung-plan.md):
// Stände aus spargar26 den Standorten der Warenwirtschaft zuordnen und
// Abweichungen zeigen. Die Standorte liest ein Dienst auf dem Hetzner-Server
// nachts aus der WaWi (nur lesend, Migration 2027-01-02b). In die WaWi wird
// nichts geschrieben - Abweichungen korrigiert ein Mensch.
// Führung: Nummer/Name an der Kasse, Preisgruppe, Sortiment = WaWi;
// Koordinaten und Öffnungszeiten = spargar26.
// Rechenlogik: lib/wawiAbgleich.ts.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Link2, Store, Unlink } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtStand, VtStandZeit } from "@/lib/types";
import { ladeAlleMitFehler } from "@/lib/ladeAlle";
import { sucheNormal } from "@/lib/suche";
import {
  adresseText,
  distanzM,
  oeffnungApp,
  oeffnungWawi,
  unterschiede,
  vorschlag,
  WOCHENTAG_KURZ,
  type Vorschlag,
  type WawiLauf,
  type WawiStand,
} from "@/lib/wawiAbgleich";

const RASTER =
  "flex flex-wrap items-center gap-x-4 gap-y-1 md:grid md:grid-cols-[1.25rem_minmax(10rem,1fr)_minmax(10rem,1fr)_11rem] md:gap-x-3";

function zeitpunktDE(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

type Zeile = {
  s: VtStand;
  wawi: WawiStand | null; // zugeordnet (über wawi_nr)
  verwaist: boolean; // wawi_nr gesetzt, aber in der WaWi nicht (mehr) vorhanden
  vorschlag: Vorschlag | null; // nur wenn nicht zugeordnet
  unterschiede: string[];
};

export default function VertriebWawiPage() {
  const { profile } = useProfile();
  const darfSchreiben = darf(profile, "vertrieb.planung:S");

  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [wawi, setWawi] = useState<WawiStand[]>([]);
  const [lauf, setLauf] = useState<WawiLauf | null>(null);
  const [letzterOk, setLetzterOk] = useState<WawiLauf | null>(null);
  const [ohneMigration, setOhneMigration] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [filter, setFilter] = useState<"alle" | "abweichend" | "offen">("alle");
  const [suche, setSuche] = useState("");
  const [offen, setOffen] = useState<number | null>(null);
  const [auswahl, setAuswahl] = useState("");
  const [speichert, setSpeichert] = useState(false);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [s, z, w, l, lo] = await Promise.all([
      sb.from("vt_stand").select("*").eq("aktiv", true).order("nummer"),
      ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").order("id").range(von, bis)),
      sb.from("vt_wawi_stand").select("*").order("nr"),
      sb.from("vt_wawi_lauf").select("*").order("zeit", { ascending: false }).limit(1).maybeSingle(),
      sb.from("vt_wawi_lauf").select("*").eq("ok", true).order("zeit", { ascending: false }).limit(1).maybeSingle(),
    ]);
    setFehler(s.error?.message ?? z.error?.message ?? null);
    setStaende((s.data as VtStand[]) ?? []);
    setZeiten(z.data ?? []);
    setOhneMigration(!!w.error);
    setWawi(w.error ? [] : ((w.data as WawiStand[]) ?? []));
    setLauf(l.error ? null : ((l.data as WawiLauf | null) ?? null));
    setLetzterOk(lo.error ? null : ((lo.data as WawiLauf | null) ?? null));
    setLoading(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // Als "aktuell in der WaWi" gilt, was beim letzten erfolgreichen Lauf
  // gemeldet wurde (Puffer 1 h). Ältere Einträge sind dort verschwunden.
  const aktuell = useMemo(() => {
    if (!letzterOk) return wawi;
    const grenze = new Date(letzterOk.zeit).getTime() - 3600e3;
    return wawi.filter((w) => new Date(w.zuletzt_am).getTime() >= grenze);
  }, [wawi, letzterOk]);
  const nachNr = useMemo(() => new Map(aktuell.map((w) => [w.nr, w])), [aktuell]);
  const zeitenJeStand = useMemo(() => {
    const m = new Map<number, VtStandZeit[]>();
    for (const z of zeiten) m.set(z.stand_id, [...(m.get(z.stand_id) ?? []), z]);
    return m;
  }, [zeiten]);

  const zeilen: Zeile[] = useMemo(() => {
    const vergeben = new Set(staende.map((s) => s.wawi_nr).filter((n): n is number => n != null));
    const frei = aktuell.filter((w) => !vergeben.has(w.nr));
    return staende.map((s) => {
      const w = s.wawi_nr != null ? nachNr.get(s.wawi_nr) ?? null : null;
      return {
        s,
        wawi: w,
        verwaist: s.wawi_nr != null && !w,
        vorschlag: s.wawi_nr == null ? vorschlag(s, frei) : null,
        unterschiede: w ? unterschiede(s, zeitenJeStand.get(s.id) ?? [], w) : [],
      };
    });
  }, [staende, aktuell, nachNr, zeitenJeStand]);

  const nurWawi = useMemo(() => {
    const vergeben = new Set(staende.map((s) => s.wawi_nr));
    return aktuell.filter((w) => !vergeben.has(w.nr));
  }, [staende, aktuell]);

  const anzahl = {
    alle: zeilen.length,
    abweichend: zeilen.filter((z) => z.unterschiede.length > 0 || z.verwaist).length,
    offen: zeilen.filter((z) => z.s.wawi_nr == null).length,
  };
  const sichereVorschlaege = zeilen.filter((z) => z.vorschlag?.sicher);
  // Derselbe WaWi-Standort darf nicht zwei Ständen sicher vorgeschlagen werden
  const sichereEindeutig = sichereVorschlaege.filter(
    (z) => sichereVorschlaege.filter((y) => y.vorschlag!.wawi.nr === z.vorschlag!.wawi.nr).length === 1
  );

  const sichtbar = zeilen.filter((z) => {
    if (filter === "abweichend" && !(z.unterschiede.length > 0 || z.verwaist)) return false;
    if (filter === "offen" && z.s.wawi_nr != null) return false;
    if (suche.trim()) {
      const q = sucheNormal(suche);
      if (!sucheNormal(`${z.s.nummer} ${z.s.name} ${z.wawi?.name ?? ""} ${z.s.wawi_nr ?? ""}`).includes(q)) return false;
    }
    return true;
  });

  async function setzen(s: VtStand, nr: number | null) {
    setSpeichert(true);
    const { error } = await getSupabaseClient().from("vt_stand").update({ wawi_nr: nr }).eq("id", s.id);
    setSpeichert(false);
    if (error) return setFehler(error.code === "23505" ? "Dieser WaWi-Standort ist schon einem anderen Stand zugeordnet." : error.message);
    setFehler(null);
    setMeldung(`${s.nummer} ${s.name}: ${nr != null ? `WaWi-Standort ${nr} zugeordnet` : "Zuordnung entfernt"}.`);
    setAuswahl("");
    await load();
  }

  async function alleSicheren() {
    setSpeichert(true);
    const sb = getSupabaseClient();
    let ok = 0;
    let letzterFehler: string | null = null;
    for (const z of sichereEindeutig) {
      const { error } = await sb.from("vt_stand").update({ wawi_nr: z.vorschlag!.wawi.nr }).eq("id", z.s.id);
      if (error) letzterFehler = error.message;
      else ok++;
    }
    setSpeichert(false);
    setFehler(letzterFehler);
    setMeldung(`${ok} Stände zugeordnet.`);
    await load();
  }

  function aufklappen(id: number) {
    setOffen(offen === id ? null : id);
    setAuswahl("");
  }

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={Store}
        titel="WaWi-Abgleich"
        beschreibung="Stände der App den Standorten der Warenwirtschaft zuordnen und Unterschiede finden. Nummer, Name an der Kasse, Preisgruppe und Sortiment führt die Warenwirtschaft; Lage und Öffnungszeiten führt die App. Hier wird nur verglichen – in die Warenwirtschaft schreibt die App nichts."
      />

      {ohneMigration ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Die Datenbank-Erweiterung für den WaWi-Abgleich ist noch nicht eingespielt (migration_2027-01-02b_wawi_stand_abgleich.sql).
        </div>
      ) : (
        <div className="rounded-lg border border-linie bg-white px-4 py-3 text-sm text-neutral-700">
          {lauf ? (
            <>
              Letzter Abruf aus der WaWi: <span className="font-medium text-neutral-900">{zeitpunktDE(lauf.zeit)}</span>
              {lauf.ok ? (
                <> · {lauf.anzahl} Standorte</>
              ) : (
                <span className="text-red-700"> · fehlgeschlagen{lauf.meldung ? `: ${lauf.meldung}` : ""}</span>
              )}
              {!lauf.ok && letzterOk && <> · zuletzt erfolgreich {zeitpunktDE(letzterOk.zeit)}</>}
            </>
          ) : (
            "Noch kein Abruf aus der WaWi – der Abgleich-Dienst auf dem Server läuft noch nicht."
          )}
        </div>
      )}

      {fehler && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">{fehler}</div>}
      {meldung && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">{meldung}</div>}

      {darfSchreiben && sichereEindeutig.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-700">
            {sichereEindeutig.length} Stände haben einen eindeutigen Vorschlag (mindestens zwei von Nummer, Name, Lage passen).
          </span>
          <button className="btn" disabled={speichert} onClick={alleSicheren}>
            <Check className="h-4 w-4" /> Alle übernehmen
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["alle", `Alle ${anzahl.alle}`],
            ["abweichend", `Abweichend ${anzahl.abweichend}`],
            ["offen", `Nicht zugeordnet ${anzahl.offen}`],
          ] as const
        ).map(([k, text]) => (
          <button
            key={k}
            onClick={() => setFilter(k)}
            className={`rounded-full border px-3 py-1 text-sm ${
              filter === k ? "border-emerald-700 bg-emerald-700 text-white" : "border-linie bg-white text-neutral-700 hover:border-emerald-600"
            }`}
          >
            {text}
          </button>
        ))}
        <input
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
          placeholder="Stand suchen…"
          className="ml-auto w-full rounded-lg border border-linie px-3 py-1.5 text-sm sm:w-56"
        />
      </div>

      {loading ? (
        <p className="text-sm text-neutral-500">Lädt…</p>
      ) : !ohneMigration && aktuell.length === 0 ? (
        <EmptyState icon={Store} text="Noch keine Standorte aus der WaWi." hinweis="Sobald der Abgleich-Dienst läuft, erscheinen sie hier." />
      ) : sichtbar.length === 0 ? (
        <p className="text-sm text-neutral-500">Keine Stände in dieser Auswahl.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className={`${RASTER} hidden px-3 text-xs font-medium uppercase tracking-wide text-neutral-500 md:grid`}>
            <span />
            <span>Stand (App)</span>
            <span>WaWi-Standort</span>
            <span>Abgleich</span>
          </div>
          {sichtbar.map((z) => {
            const auf = offen === z.s.id;
            const appZeiten = oeffnungApp(zeitenJeStand.get(z.s.id) ?? []);
            const wawiZeiten = z.wawi ? oeffnungWawi(z.wawi.oeffnung) : null;
            return (
              <div key={z.s.id} className={`rounded-lg border border-linie bg-white ${auf ? "mb-3 shadow-card-hover" : ""}`}>
                <button onClick={() => aufklappen(z.s.id)} className={`${RASTER} w-full px-3 py-2.5 text-left text-sm hover:bg-sand/60`}>
                  <ChevronRight className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform ${auf ? "rotate-90" : ""}`} />
                  <span className="min-w-0 font-medium text-neutral-900">
                    <span className="tabular-nums text-neutral-500">{z.s.nummer}</span> {z.s.name}
                  </span>
                  <span className="min-w-0 text-neutral-700">
                    {z.wawi ? (
                      <>
                        <span className="tabular-nums text-neutral-500">{z.wawi.nr}</span> {z.wawi.name}
                      </>
                    ) : z.verwaist ? (
                      <span className="text-amber-800">Nr. {z.s.wawi_nr} – in der WaWi nicht gefunden</span>
                    ) : z.vorschlag ? (
                      <span className="text-neutral-500">
                        Vorschlag: {z.vorschlag.wawi.nr} {z.vorschlag.wawi.name}
                      </span>
                    ) : (
                      <span className="text-neutral-400">–</span>
                    )}
                  </span>
                  <span>
                    {z.wawi ? (
                      z.unterschiede.length === 0 ? (
                        <span className="text-neutral-600">gleich</span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                          {z.unterschiede.length} Abweichung{z.unterschiede.length === 1 ? "" : "en"}
                        </span>
                      )
                    ) : z.verwaist ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">prüfen</span>
                    ) : (
                      <span className="text-neutral-400">nicht zugeordnet</span>
                    )}
                  </span>
                </button>

                {auf && (
                  <div className="grid gap-5 border-t border-linie px-4 py-4 text-sm md:grid-cols-2">
                    <section className="flex flex-col gap-2">
                      <h3 className="font-semibold text-neutral-900">Zuordnung</h3>
                      {z.wawi ? (
                        <dl className="grid grid-cols-[7rem_1fr] gap-y-1">
                          <dt className="text-neutral-600">WaWi-Nr.</dt>
                          <dd className="tabular-nums">{z.wawi.nr}</dd>
                          <dt className="text-neutral-600">Name (Kasse)</dt>
                          <dd>{z.wawi.name}</dd>
                          <dt className="text-neutral-600">Adresse</dt>
                          <dd>{adresseText(z.wawi.adresse) || <span className="text-neutral-400">–</span>}</dd>
                          <dt className="text-neutral-600">Preisgruppe</dt>
                          <dd>{z.wawi.preisgruppe || <span className="text-neutral-400">–</span>}</dd>
                          <dt className="text-neutral-600">Sortiment</dt>
                          <dd>{z.wawi.sortiment || <span className="text-neutral-400">–</span>}</dd>
                          {z.s.lat != null && z.s.lng != null && z.wawi.lat != null && z.wawi.lng != null && (
                            <>
                              <dt className="text-neutral-600">Entfernung</dt>
                              <dd className="tabular-nums">
                                {Math.round(distanzM({ lat: z.s.lat, lng: z.s.lng }, { lat: z.wawi.lat, lng: z.wawi.lng }))} m
                              </dd>
                            </>
                          )}
                        </dl>
                      ) : z.vorschlag ? (
                        <p className="text-neutral-700">
                          Vorschlag: <span className="font-medium">{z.vorschlag.wawi.nr} {z.vorschlag.wawi.name}</span>{" "}
                          <span className="text-neutral-500">({z.vorschlag.grund})</span>
                        </p>
                      ) : (
                        <p className="text-neutral-500">Kein eindeutiger Vorschlag.</p>
                      )}
                      {darfSchreiben && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {!z.wawi && z.vorschlag && (
                            <button className="btn" disabled={speichert} onClick={() => setzen(z.s, z.vorschlag!.wawi.nr)}>
                              <Link2 className="h-4 w-4" /> Vorschlag übernehmen
                            </button>
                          )}
                          <select
                            value={auswahl}
                            onChange={(e) => setAuswahl(e.target.value)}
                            className="max-w-full rounded-lg border border-linie px-2 py-1.5 text-sm"
                          >
                            <option value="">{z.s.wawi_nr != null ? "Anderen WaWi-Standort wählen…" : "WaWi-Standort wählen…"}</option>
                            {nurWawi.map((w) => (
                              <option key={w.wawi_id} value={w.nr}>
                                {w.nr} {w.name}
                              </option>
                            ))}
                          </select>
                          {auswahl && (
                            <button className="btn-secondary" disabled={speichert} onClick={() => setzen(z.s, Number(auswahl))}>
                              Zuordnen
                            </button>
                          )}
                          {z.s.wawi_nr != null && (
                            <button className="btn-secondary" disabled={speichert} onClick={() => setzen(z.s, null)}>
                              <Unlink className="h-4 w-4" /> Zuordnung lösen
                            </button>
                          )}
                        </div>
                      )}
                    </section>

                    <section className="flex flex-col gap-2">
                      <h3 className="font-semibold text-neutral-900">Abweichungen</h3>
                      {z.wawi ? (
                        z.unterschiede.length === 0 ? (
                          <p className="text-neutral-600">Keine – Name, Lage und Öffnungszeiten stimmen überein.</p>
                        ) : (
                          <ul className="list-disc pl-5 text-neutral-800">
                            {z.unterschiede.map((u) => (
                              <li key={u}>{u}</li>
                            ))}
                          </ul>
                        )
                      ) : (
                        <p className="text-neutral-500">Erst nach der Zuordnung.</p>
                      )}
                      <div className="mt-1 grid grid-cols-[3rem_1fr_1fr] gap-y-0.5 text-xs">
                        <span />
                        <span className="font-medium text-neutral-500">App</span>
                        <span className="font-medium text-neutral-500">WaWi</span>
                        {[1, 2, 3, 4, 5, 6, 7].map((t) => {
                          const a = appZeiten.get(t);
                          const b = wawiZeiten?.get(t);
                          const anders = wawiZeiten && (a ? `${a.von}-${a.bis}` : "") !== (b ? `${b.von}-${b.bis}` : "");
                          return (
                            <Fragment key={t}>
                              <span className="text-neutral-600">{WOCHENTAG_KURZ[t]}</span>
                              <span className={`tabular-nums ${a ? "text-neutral-900" : "text-neutral-400"}`}>{a ? `${a.von}–${a.bis}` : "zu"}</span>
                              <span className={`tabular-nums ${anders ? "text-amber-800" : b ? "text-neutral-900" : "text-neutral-400"}`}>
                                {wawiZeiten ? (b ? `${b.von}–${b.bis}` : "zu") : "–"}
                              </span>
                            </Fragment>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && nurWawi.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-neutral-900">Nur in der WaWi ({nurWawi.length})</h2>
          <p className="text-sm text-neutral-600">Diese Standorte hat die Warenwirtschaft, aber keinem Stand der App sind sie zugeordnet.</p>
          <ul className="divide-y divide-linie rounded-lg border border-linie bg-white text-sm">
            {nurWawi.map((w) => (
              <li key={w.wawi_id} className="flex flex-wrap gap-x-4 px-3 py-2">
                <span className="w-12 tabular-nums text-neutral-500">{w.nr}</span>
                <span className="min-w-0 flex-1 text-neutral-900">{w.name}</span>
                <span className="text-neutral-500">{adresseText(w.adresse)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
