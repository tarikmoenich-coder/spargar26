"use client";

// Vertrieb → Wetter (Nutzer 2026-12-04): verkaufsrelevantes Wetter je Stand
// für die nächsten 7 Tage - nur während der Öffnungszeiten. Vorhersage: DWD
// MOSMIX am nächsten Vorhersagepunkt des Stands (wetter-poller, Tabelle
// wetter_stand, Funktion vt_stand_wetter). Rechenlogik: lib/standWetter.ts.
// Ruhige Liste: feste Spalten, Farbe nur bei Auffälligkeiten.

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { CloudSun } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { ladeAlleSeiten } from "@/lib/ladeAlle";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import { WetterArtSymbol, WetterSymbol } from "@/components/WetterWoche";
import { planungsSaison } from "@/lib/vertrieb";
import { datumKurz } from "@/lib/tagesplan";
import { periodenText } from "@/lib/googleAbgleich";
import { WETTER_ART_TEXT, fmtWindVoll, ortsDatum, ortsStunde, stundenArt, wetterArt, type WetterStunde } from "@/lib/wetter";
import { oeffnungAm, standTag, type StandTag, type StandWetterDaten, type WetterStandZuordnung } from "@/lib/standWetter";
import type { VtFeiertag, VtStand, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";

const TAGE = 7;
const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function plusTage(datum: string, n: number): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const zahl = (v: number, st = 1) => v.toLocaleString("de-DE", { maximumFractionDigits: st });

export default function VertriebWetterPage() {
  const heute = ortsDatum(new Date().toISOString());
  const daten = useMemo(() => Array.from({ length: TAGE }, (_, i) => plusTage(heute, i)), [heute]);

  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [ohneMigration, setOhneMigration] = useState(false);
  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [saison, setSaison] = useState<VtStandSaison[]>([]);
  const [feiertage, setFeiertage] = useState<VtFeiertag[]>([]);
  const [aenderungen, setAenderungen] = useState<VtTagAenderung[]>([]);
  const [zuordnung, setZuordnung] = useState<WetterStandZuordnung[]>([]);
  const [wetter, setWetter] = useState<StandWetterDaten | null>(null);
  const [nurAuffaellig, setNurAuffaellig] = useState(false);
  const [offen, setOffen] = useState<{ stand: number; datum: string } | null>(null);

  useEffect(() => {
    (async () => {
      const sb = getSupabaseClient();
      const jahr = Number(heute.slice(0, 4));
      const bis = plusTage(heute, TAGE);
      const [s, z, ss, f, a, ws, w] = await Promise.all([
        sb.from("vt_stand").select("*").eq("aktiv", true).order("nummer"),
        ladeAlleSeiten<VtStandZeit>((von, b) => sb.from("vt_stand_zeit").select("*").order("id").range(von, b)),
        sb.from("vt_stand_saison").select("*").in("saison_jahr", [...new Set([jahr, Number(bis.slice(0, 4)), planungsSaison()])]),
        sb.from("vt_feiertag").select("*").gte("datum", heute).lte("datum", bis),
        sb.from("vt_tag_aenderung").select("*").gte("datum", heute).lte("datum", bis).eq("geschlossen", true),
        sb.from("wetter_stand").select("stand_id, station_id, entfernung_km"),
        sb.rpc("vt_stand_wetter", { p_tage: TAGE + 1 }),
      ]);
      const err = s.error ?? ss.error ?? f.error ?? a.error;
      setFehler(err ? err.message : null);
      setStaende((s.data as VtStand[]) ?? []);
      setZeiten(z);
      setSaison((ss.data as VtStandSaison[]) ?? []);
      setFeiertage((f.data as VtFeiertag[]) ?? []);
      setAenderungen((a.data as VtTagAenderung[]) ?? []);
      setOhneMigration(!!ws.error || !!w.error);
      setZuordnung(ws.error ? [] : ((ws.data as WetterStandZuordnung[]) ?? []));
      setWetter(w.error ? null : ((w.data as StandWetterDaten | null) ?? null));
      setLaedt(false);
    })();
  }, [heute]);

  // Stunden je Vorhersagepunkt
  const stundenJeStation = useMemo(() => {
    const m = new Map<string, WetterStunde[]>();
    for (const h of wetter?.stunden ?? []) m.set(h.station_id, [...(m.get(h.station_id) ?? []), h]);
    return m;
  }, [wetter]);
  const stationName = useMemo(() => new Map((wetter?.stationen ?? []).map((s) => [s.id, s.name])), [wetter]);
  const zuord = useMemo(() => new Map(zuordnung.map((z) => [z.stand_id, z])), [zuordnung]);

  // je Stand und Tag
  const zeilen = useMemo(() => {
    return staende.map((st) => {
      const zo = zuord.get(st.id) ?? null;
      const stunden = zo?.station_id ? (stundenJeStation.get(zo.station_id) ?? []) : [];
      const o = {
        zeiten: zeiten.filter((x) => x.stand_id === st.id),
        saison: saison.filter((x) => x.stand_id === st.id),
        feiertage,
        aenderungen: aenderungen.filter((x) => x.stand_id === st.id),
      };
      const tage: StandTag[] = daten.map((d) => standTag(stunden, d, oeffnungAm(d, o)));
      return { st, zo, hatVorhersage: stunden.length > 0, tage };
    });
  }, [staende, zuord, stundenJeStation, zeiten, saison, feiertage, aenderungen, daten]);

  const mitWetter = zeilen.filter((z) => z.hatVorhersage);
  const ohneKoordinaten = zeilen.filter((z) => z.st.lat === null || z.st.lng === null);
  const ohneVorhersage = zeilen.filter((z) => z.st.lat !== null && z.st.lng !== null && !z.hatVorhersage);
  const sichtbar = mitWetter.filter((z) => !nurAuffaellig || z.tage.some((t) => t.auffaellig));
  const offenJeTag = daten.map((_, i) => mitWetter.filter((z) => z.tage[i].perioden.length > 0).length);
  const auffaelligJeTag = daten.map((_, i) => mitWetter.filter((z) => z.tage[i].auffaellig).length);
  const ausgabe = (wetter?.stationen ?? []).map((s) => s.ausgabe).filter(Boolean).sort().pop() ?? null;

  const RASTER = "grid grid-cols-[minmax(7.5rem,1.4fr)_repeat(7,minmax(4.25rem,1fr))] sm:grid-cols-[minmax(9rem,1.4fr)_repeat(7,minmax(4.25rem,1fr))] items-stretch gap-x-1";

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={CloudSun}
        titel="Wetter an den Ständen"
        beschreibung="Vorhersage des Deutschen Wetterdienstes am nächsten Vorhersagepunkt jedes Stands – nur für die Stunden, in denen der Stand geöffnet hat. Hervorgehoben sind Regen, Gewitter, starke Böen, Hitze und Kälte."
      />

      {laedt ? (
        <p className="text-sm text-neutral-500">Lädt…</p>
      ) : ohneMigration ? (
        <div className="card p-4 text-sm text-neutral-700">
          Für das Wetter an den Ständen fehlt noch die Datenbank-Erweiterung (migration_2026-12-04d_wetter_stand.sql).
        </div>
      ) : fehler ? (
        <div className="card p-4 text-sm text-beere-700">{fehler}</div>
      ) : wetter === null ? (
        <div className="card p-4 text-sm text-neutral-700">Keine Berechtigung für die Wetterdaten.</div>
      ) : mitWetter.length === 0 ? (
        <div className="card p-4 text-sm text-neutral-700">
          Noch keine Vorhersage für die Stände. Der Wetter-Poller liest die Stände stündlich (um :20) ein – danach erscheinen sie hier.
          {ohneKoordinaten.length > 0 && ` ${ohneKoordinaten.length} Stände haben noch keine Koordinaten.`}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={nurAuffaellig} onChange={(e) => setNurAuffaellig(e.target.checked)} />
              Nur Stände mit Auffälligkeiten
            </label>
            <span className="text-neutral-500">
              {mitWetter.length} Stände
              {ausgabe && ` · Vorhersage vom ${new Date(ausgabe).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} Uhr`}
            </span>
          </div>

          <div className="card overflow-x-auto p-0">
            <div className="min-w-[44rem]">
              {/* Kopf */}
              <div className={`${RASTER} border-b border-linie py-2 pr-3 text-xs text-neutral-500`}>
                <span className="sticky left-0 z-10 bg-white pl-3">Stand</span>
                {daten.map((d, i) => (
                  <span key={d} className="text-center">
                    <span className="block font-medium text-neutral-800">
                      {i === 0 ? "heute" : WT[new Date(`${d}T12:00:00Z`).getUTCDay()]} {datumKurz(d)}
                    </span>
                    <span className="block">{offenJeTag[i]} offen</span>
                    {auffaelligJeTag[i] > 0 && <span className="block text-sky-700">{auffaelligJeTag[i]} auffällig</span>}
                  </span>
                ))}
              </div>

              {sichtbar.length === 0 && <p className="px-3 py-4 text-sm text-neutral-500">Keine Auffälligkeiten in den nächsten {TAGE} Tagen.</p>}

              {sichtbar.map(({ st, zo, tage }) => (
                <Fragment key={st.id}>
                  <div className={`${RASTER} border-b border-linie/60 py-1.5 pr-3 last:border-0`}>
                    <span className="sticky left-0 z-10 flex min-w-0 flex-col justify-center bg-white pl-3 pr-1">
                      <span className="truncate text-sm text-neutral-900">
                        <span className="tabular-nums text-neutral-500">{st.nummer}</span> {st.name}
                      </span>
                      {zo?.station_id && (
                        <span className="truncate text-xs text-neutral-400">
                          {stationName.get(zo.station_id) ?? zo.station_id}
                          {zo.entfernung_km !== null && ` · ${zahl(Number(zo.entfernung_km))} km`}
                        </span>
                      )}
                    </span>
                    {tage.map((t) => (
                      <TagZelle
                        key={t.datum}
                        t={t}
                        gewaehlt={offen?.stand === st.id && offen.datum === t.datum}
                        onClick={() => setOffen((o) => (o?.stand === st.id && o.datum === t.datum ? null : { stand: st.id, datum: t.datum }))}
                      />
                    ))}
                  </div>
                  {offen?.stand === st.id && (
                    <TagDetail t={tage.find((t) => t.datum === offen.datum)!} name={`${st.nummer} ${st.name}`} />
                  )}
                </Fragment>
              ))}
            </div>
          </div>

          <p className="text-xs text-neutral-500">
            Zahlen je Zelle: höchste Temperatur und Regen (l/m²) während der Öffnungszeit. „zu“ = an dem Tag geschlossen (Saison, Feiertag oder
            geschlossener Halbtag aus der Woche). Antippen für die Stunden. Quelle: Deutscher Wetterdienst.
          </p>

          {(ohneKoordinaten.length > 0 || ohneVorhersage.length > 0) && (
            <div className="card p-4 text-sm text-neutral-700">
              {ohneKoordinaten.length > 0 && (
                <p>
                  <span className="font-medium">Ohne Koordinaten ({ohneKoordinaten.length}):</span>{" "}
                  {ohneKoordinaten.map((z) => `${z.st.nummer} ${z.st.name}`).join(", ")} – unter{" "}
                  <Link href="/vertrieb" className="underline">
                    Stände
                  </Link>{" "}
                  eintragen, dann kommt das Wetter mit dem nächsten Poller-Lauf.
                </p>
              )}
              {ohneVorhersage.length > 0 && (
                <p className={ohneKoordinaten.length > 0 ? "mt-2" : ""}>
                  <span className="font-medium">Noch ohne Vorhersage ({ohneVorhersage.length}):</span>{" "}
                  {ohneVorhersage.map((z) => `${z.st.nummer} ${z.st.name}`).join(", ")} – kommt mit dem nächsten stündlichen Lauf des Wetter-Pollers.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TagZelle({ t, gewaehlt, onClick }: { t: StandTag; gewaehlt: boolean; onClick: () => void }) {
  if (t.perioden.length === 0) {
    return <span className="grid place-items-center text-xs text-neutral-300">zu</span>;
  }
  if (!t.tag) {
    return (
      <span className="grid place-items-center text-xs text-neutral-300" title="Für diese Öffnungszeit liegt (noch) keine Vorhersage vor.">
        –
      </span>
    );
  }
  const nass = t.hinweise.some((h) => h.startsWith("Regen") || h === "Gewitter");
  const farbe = !t.auffaellig ? "" : nass ? "bg-sky-50" : "bg-amber-50";
  return (
    <button
      type="button"
      onClick={onClick}
      title={[WETTER_ART_TEXT[wetterArt(t.tag)], periodenText(t.perioden), ...t.hinweise].join(" · ")}
      className={`flex items-center justify-center gap-1 rounded-md px-1 py-1 text-xs tabular-nums ${farbe} ${gewaehlt ? "ring-1 ring-emerald-600" : "hover:bg-neutral-50"}`}
    >
      <WetterSymbol tag={t.tag} className="h-5 w-5" />
      <span className="flex flex-col items-start leading-tight">
        <span className="text-neutral-800">{t.tag.tmax !== null ? `${Math.round(t.tag.tmax)}°` : "–"}</span>
        {t.tag.regen >= 0.1 && <span className="text-sky-700">{zahl(t.tag.regen)}</span>}
      </span>
    </button>
  );
}

function TagDetail({ t, name }: { t: StandTag; name: string }) {
  return (
    <div className="border-b border-linie/60 bg-neutral-50/60 px-3 py-3 text-sm">
      <p className="text-neutral-800">
        <span className="font-medium">{name}</span> · {datumKurz(t.datum)} · {t.perioden.length ? `geöffnet ${periodenText(t.perioden)}` : "geschlossen"}
      </p>
      {t.tag && (
        <p className="mt-0.5 text-neutral-600">
          {WETTER_ART_TEXT[wetterArt(t.tag)]} · {t.tag.tmin !== null && t.tag.tmax !== null ? `${Math.round(t.tag.tmin)} bis ${Math.round(t.tag.tmax)} °C` : ""} · Regen{" "}
          {zahl(t.tag.regen)} l/m² · Sonne {zahl(t.tag.sonne_h)} h · Wind {fmtWindVoll(t.tag)}
          {t.hinweise.length > 0 && <span className="text-sky-800"> · {t.hinweise.join(" · ")}</span>}
        </p>
      )}
      {t.stunden.length > 0 ? (
        <div className="mt-2 flex gap-1 overflow-x-auto pb-1">
          {t.stunden.map((h) => {
            const mm = Number(h.regen_mm ?? 0);
            return (
              <div key={h.zeit} className="flex w-14 shrink-0 flex-col items-center rounded-md bg-white px-1 py-1.5 text-xs tabular-nums">
                <span className="text-neutral-500">{ortsStunde(new Date(new Date(h.zeit).getTime() - 3600e3).toISOString())}</span>
                <WetterArtSymbol art={stundenArt(h)} className="my-0.5 h-5 w-5" />
                <span className="text-neutral-800">{h.t2m !== null ? `${Math.round(Number(h.t2m))}°` : "–"}</span>
                <span className={mm >= 0.1 ? "text-sky-700" : "text-neutral-300"}>{mm >= 0.1 ? zahl(mm) : "0"}</span>
                {h.regen_wahrsch !== null && <span className="text-neutral-400">{h.regen_wahrsch} %</span>}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-1 text-neutral-500">Für diese Öffnungszeit liegt noch keine Vorhersage vor.</p>
      )}
    </div>
  );
}
