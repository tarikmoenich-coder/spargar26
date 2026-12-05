"use client";

// Tourentafel für den Bildschirm in der Logistikhalle (Nutzer 2026-12-05):
// "fast wie am Flughafen" - Abfahrt, Tour, Ziel (Fahrer-Stand), Fahrzeug,
// Fahrer und Live-Status aus dem GPS. Abgefahrene Touren wandern in die
// rechte Spalte ("Wertheim 6:52").
//
// Ohne Anmeldung: der Link enthält den Anzeige-Schlüssel hinter "#k=" (der
// Teil hinter # wird nie an einen Server geschickt, landet also in keinem
// Zugriffsprotokoll). Erzeugt wird er unter Vertrieb → Touren (nur Admin).
// Lädt alle 30 s neu; bricht die Verbindung ab, bleibt die letzte Tafel
// stehen und oben erscheint deutlich, von wann sie ist.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Car } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { tafelBerechnen, uhrzeit, type HalleDaten, type TafelStatusArt, type TafelZeile } from "@/lib/halleTafel";

const LADEN_MS = 30_000;
const ALT_MS = 2 * 60_000;
const SEITE_MS = 12_000;
const PERSONEN_MS = 20_000;
const PERSONEN_JE_SEITE = 45;

const STATUS_FARBE: Record<TafelStatusArt, string> = {
  hof: "text-sky-300",
  verspaetet: "text-amber-300",
  unterwegs: "text-emerald-300",
  stand: "text-emerald-300",
  zurueck: "text-neutral-400",
  kein_gps: "text-neutral-500",
  kein_fahrzeug: "text-neutral-500",
};
const PUNKT_FARBE: Record<TafelStatusArt, string> = {
  hof: "bg-sky-400",
  verspaetet: "bg-amber-400 animate-pulse",
  unterwegs: "bg-emerald-400",
  stand: "bg-emerald-400",
  zurueck: "bg-neutral-500",
  kein_gps: "bg-neutral-600",
  kein_fahrzeug: "bg-neutral-600",
};

function schluesselAusUrl(): string | null {
  if (typeof window === "undefined") return null;
  const m = window.location.hash.match(/[#&]k=([A-Za-z0-9_-]{32,})/);
  return m ? m[1] : null;
}

export default function HallenTafel() {
  const [schluessel, setSchluessel] = useState<string | null>(null);
  const [daten, setDaten] = useState<HalleDaten | null>(null);
  const [geladenAm, setGeladenAm] = useState<number | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [jetzt, setJetzt] = useState(() => new Date());
  const [takt, setTakt] = useState(0); // Seitenwechsel
  // So viele Tourzeilen, wie auf den Bildschirm passen (Zeile ~3,2 Schriftgrößen hoch)
  const [zeilenJeSeite, setZeilenJeSeite] = useState(8);
  useEffect(() => {
    const messen = () => {
      const fs = Math.min(40, Math.max(12, window.innerWidth * 0.0125));
      setZeilenJeSeite(Math.max(4, Math.floor((window.innerHeight - 8.5 * fs) / (3.2 * fs))));
    };
    messen();
    window.addEventListener("resize", messen);
    return () => window.removeEventListener("resize", messen);
  }, []);

  useEffect(() => {
    setSchluessel(schluesselAusUrl());
    const onHash = () => setSchluessel(schluesselAusUrl());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const laden = useCallback(async () => {
    if (!schluessel) return;
    try {
      const { data, error } = await getSupabaseClient().rpc("vt_halle_tafel", { p_schluessel: schluessel });
      if (error) throw new Error(error.message);
      if (!data) {
        setFehler("Dieser Bildschirm-Link ist nicht (mehr) gültig. Bitte unter Vertrieb → Touren einen neuen erzeugen.");
        setDaten(null);
        return;
      }
      setDaten(data as HalleDaten);
      setGeladenAm(Date.now());
      setFehler(null);
    } catch (e) {
      // letzte Tafel bleibt stehen; Hinweis kommt über "Stand von"
      setFehler((e as Error).message);
    }
  }, [schluessel]);

  useEffect(() => {
    laden();
    const t = setInterval(laden, LADEN_MS);
    return () => clearInterval(t);
  }, [laden]);

  // Uhr + Seitenwechsel
  useEffect(() => {
    const t = setInterval(() => setJetzt(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const t = setInterval(() => setTakt((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Bildschirm nicht schlafen lassen; alle 6 h neu laden (neue App-Version)
  const wake = useRef<{ release: () => Promise<void> } | null>(null);
  useEffect(() => {
    const holen = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
        wake.current = (await nav.wakeLock?.request("screen")) ?? null;
      } catch {
        /* nicht unterstützt */
      }
    };
    holen();
    const sicht = () => document.visibilityState === "visible" && holen();
    document.addEventListener("visibilitychange", sicht);
    const neu = setTimeout(() => navigator.onLine && window.location.reload(), 6 * 3600_000);
    return () => {
      document.removeEventListener("visibilitychange", sicht);
      clearTimeout(neu);
      wake.current?.release().catch(() => {});
    };
  }, []);

  // Tafel alle 15 s neu berechnen (Verspätung, GPS-Alter), nicht jede Sekunde
  const rechenZeit = Math.floor(jetzt.getTime() / 15000);
  const tafel = useMemo(() => (daten ? tafelBerechnen(daten, new Date(rechenZeit * 15000)) : null), [daten, rechenZeit]);

  // Ablauf: Tourenseiten je SEITE_MS, dann die Personenliste
  const tourSeiten = Math.max(1, Math.ceil((tafel?.offen.length ?? 0) / zeilenJeSeite));
  const personSeiten = tafel && tafel.personen.length ? Math.ceil(tafel.personen.length / PERSONEN_JE_SEITE) : 0;
  const zyklus = tourSeiten * (SEITE_MS / 1000) + personSeiten * (PERSONEN_MS / 1000);
  const imZyklus = takt % Math.max(1, zyklus);
  const tourZeit = tourSeiten * (SEITE_MS / 1000);
  const ansicht: { art: "touren"; seite: number } | { art: "personen"; seite: number } =
    imZyklus < tourZeit
      ? { art: "touren", seite: Math.floor(imZyklus / (SEITE_MS / 1000)) }
      : { art: "personen", seite: Math.floor((imZyklus - tourZeit) / (PERSONEN_MS / 1000)) };

  const veraltet = geladenAm != null && jetzt.getTime() - geladenAm > ALT_MS;

  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-hidden bg-neutral-950 text-white" style={{ fontSize: "clamp(12px, 1.25vw, 40px)" }}>
      {/* Kopf */}
      <header className="flex items-center justify-between gap-4 border-b border-neutral-800 px-[1.5em] py-[0.6em]">
        <div className="flex items-baseline gap-[0.8em]">
          <span className="text-[2em] font-black tracking-wider text-amber-300">ABFAHRT</span>
          <span className="text-[1.1em] text-neutral-400">Touren heute{tafel ? ` · ${new Date(`${tafel.datum}T12:00:00`).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}` : ""}</span>
          {tafel?.feiertag && <span className="rounded bg-violet-700 px-[0.5em] text-[0.9em] font-bold">{tafel.feiertag}</span>}
        </div>
        <div className="flex items-center gap-[1em]">
          {veraltet && (
            <span className="animate-pulse rounded bg-beere-700 px-[0.6em] py-[0.2em] text-[1em] font-bold">Keine Verbindung · Stand {uhrzeit(new Date(geladenAm!))}</span>
          )}
          <span className="text-[2.2em] font-black tabular-nums">{jetzt.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin" })}</span>
        </div>
      </header>

      {!schluessel ? (
        <Meldung text="Dieser Bildschirm braucht einen Anzeige-Link (Vertrieb → Touren → Hallen-Bildschirm)." />
      ) : !tafel ? (
        <Meldung text={fehler ?? "Lädt …"} />
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Hauptfläche */}
          <main className="flex min-w-0 flex-1 flex-col px-[1.5em] py-[0.8em]">
            {ansicht.art === "touren" ? (
              <TourenSeite zeilen={tafel.offen.slice(ansicht.seite * zeilenJeSeite, (ansicht.seite + 1) * zeilenJeSeite)} leer={tafel.offen.length === 0} />
            ) : (
              <PersonenSeite personen={tafel.personen.slice(ansicht.seite * PERSONEN_JE_SEITE, (ansicht.seite + 1) * PERSONEN_JE_SEITE)} />
            )}
            <footer className="mt-auto flex items-center justify-between pt-[0.5em] text-[0.85em] text-neutral-500">
              <span>
                {ansicht.art === "touren"
                  ? `Touren${tourSeiten > 1 ? ` · Seite ${ansicht.seite + 1}/${tourSeiten}` : ""}`
                  : `Wer fährt wo mit${personSeiten > 1 ? ` · Seite ${ansicht.seite + 1}/${personSeiten}` : ""}`}
              </span>
              <span>
                W = nur Ware · <Car className="inline h-[1em] w-[1em] align-[-0.15em] text-violet-300" /> = Fahrer · Status aus dem GPS der Fahrzeuge
              </span>
            </footer>
          </main>

          {/* Abgefahren */}
          <aside className="flex w-[22%] min-w-[14em] flex-col border-l border-neutral-800 bg-neutral-900 px-[1em] py-[0.8em]">
            <div className="mb-[0.5em] text-[1.2em] font-black tracking-wider text-emerald-300">ABGEFAHREN</div>
            {tafel.abgefahren.length === 0 && <div className="text-neutral-500">noch keine</div>}
            <ul className="flex flex-col gap-[0.45em] overflow-hidden">
              {tafel.abgefahren.map((z) => (
                <li key={z.tourId} className="leading-tight">
                  <div className="flex items-baseline justify-between gap-[0.5em]">
                    <span className="truncate text-[1.15em] font-bold">
                      <span className="text-neutral-400">{z.nummer}</span> {z.ziel}
                    </span>
                    <span className="shrink-0 text-[1.15em] font-bold tabular-nums text-amber-300">{z.abgefahrenUm ?? "—"}</span>
                  </div>
                  <div className={`text-[0.85em] ${STATUS_FARBE[z.status.art]}`}>
                    {z.status.text}
                    {z.status.gpsAlt && <span className="text-neutral-500"> · GPS {z.status.gpsAlt}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}

function Meldung({ text }: { text: string }) {
  return <div className="flex flex-1 items-center justify-center p-[2em] text-center text-[1.6em] text-neutral-300">{text}</div>;
}

function TourenSeite({ zeilen, leer }: { zeilen: TafelZeile[]; leer: boolean }) {
  if (leer) return <Meldung text="Alle Touren sind abgefahren." />;
  return (
    <table className="w-full table-fixed border-separate border-spacing-y-[0.35em]">
      <colgroup>
        <col className="w-[8%]" />
        <col className="w-[7%]" />
        <col className="w-[30%]" />
        <col className="w-[19%]" />
        <col className="w-[14%]" />
        <col className="w-[22%]" />
      </colgroup>
      <thead>
        <tr className="text-left text-[0.85em] uppercase tracking-wider text-neutral-500">
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Abfahrt</th>
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Tour</th>
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Ziel</th>
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Fahrzeug</th>
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Fahrer</th>
          <th className="border-0 bg-transparent px-0 py-0 font-semibold">Status</th>
        </tr>
      </thead>
      <tbody>
        {zeilen.map((z) => (
          <tr key={z.tourId} className="bg-neutral-900 align-top">
            <td className={`border-0 rounded-l-md px-[0.4em] py-[0.35em] text-[1.9em] font-black tabular-nums ${z.abfahrtGeaendert ? "text-orange-400" : "text-amber-300"}`}>
              {z.abfahrt ?? "—"}
            </td>
            <td className="border-0 py-[0.35em]">
              <span className="inline-block min-w-[2.2em] rounded bg-emerald-800 px-[0.3em] text-center text-[1.6em] font-black">{z.nummer}</span>
            </td>
            <td className="border-0 py-[0.35em] pr-[0.5em]">
              <div className="truncate text-[1.9em] font-black uppercase leading-tight">{z.ziel}</div>
              <div className="truncate text-[0.85em] text-neutral-400">
                {z.halte.map((h, i) => (
                  <span key={h.platz}>
                    {i > 0 && " · "}
                    {h.stand}
                    {h.nurWare ? " W" : ""}
                    {h.fahrer && <Car className="ml-[0.2em] inline h-[1.1em] w-[1.1em] align-[-0.2em] text-violet-300" aria-label="Fahrer-Stand" />}
                    {h.wer && !h.fahrer ? <span className="text-neutral-500"> ({h.wer})</span> : null}
                  </span>
                ))}
              </div>
            </td>
            <td className={`border-0 truncate py-[0.35em] pr-[0.5em] text-[1.2em] font-semibold ${z.fahrzeugGeaendert ? "text-orange-400" : ""}`}>{z.fahrzeug}</td>
            <td className={`border-0 truncate py-[0.35em] pr-[0.5em] text-[1.3em] font-bold ${!z.fahrer ? "text-beere-400" : z.fahrerGeaendert ? "text-orange-400" : ""}`}>
              {z.fahrer ?? "fehlt"}
            </td>
            <td className="border-0 rounded-r-md py-[0.35em] pr-[0.5em]">
              <div className={`flex items-center gap-[0.4em] text-[1.3em] font-bold ${STATUS_FARBE[z.status.art]}`}>
                <span className={`inline-block h-[0.65em] w-[0.65em] shrink-0 rounded-full ${PUNKT_FARBE[z.status.art]}`} />
                <span className="truncate">{z.status.text}</span>
              </div>
              {z.status.gpsAlt && <div className="text-[0.8em] text-neutral-500">GPS-Stand {z.status.gpsAlt}</div>}
              <div className="mt-[0.2em] flex flex-wrap gap-[0.3em]">
                {z.hinweise.slice(0, 3).map((h, i) => (
                  <span
                    key={i}
                    className={`rounded px-[0.4em] text-[0.8em] font-bold ${h.art === "fehler" ? "bg-beere-700 text-white" : h.art === "anders" ? "bg-orange-500 text-white" : "bg-neutral-700"}`}
                  >
                    {h.text}
                  </span>
                ))}
                {z.hinweise.length > 3 && <span className="text-[0.8em] text-neutral-400">+{z.hinweise.length - 3}</span>}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PersonenSeite({ personen }: { personen: HalleDatenPerson[] }) {
  return (
    <div>
      <div className="mb-[0.4em] text-[1.4em] font-black tracking-wider text-amber-300">WER FÄHRT WO MIT</div>
      <div className="grid grid-flow-col grid-cols-3 gap-x-[2em] gap-y-[0.2em]" style={{ gridTemplateRows: `repeat(${Math.ceil(PERSONEN_JE_SEITE / 3)}, minmax(0, auto))` }}>
        {personen.map((p, i) => (
          <div key={i} className="flex items-baseline justify-between gap-[0.6em] border-b border-neutral-800 py-[0.1em]">
            <span className="shrink-0 text-[1.1em] font-bold">
              {p.name}
              {p.fahrer && <Car className="ml-[0.3em] inline h-[0.95em] w-[0.95em] align-[-0.1em] text-violet-300" aria-label="Fahrer" />}
              {p.abwesend && <span className="ml-[0.3em] rounded bg-beere-700 px-[0.3em] text-[0.75em]">abwesend</span>}
            </span>
            <span className="min-w-0 truncate text-right text-[0.95em] text-neutral-300">
              {p.tour != null ? (
                <>
                  <span className="font-bold text-emerald-300">Tour {p.tour}</span> · {p.platz}. {p.stand}
                </>
              ) : (
                <>
                  <span className="text-neutral-500">ohne Tour</span> · {p.stand}
                </>
              )}
              {p.ab && <span className="text-amber-300"> ab {p.ab}</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
type HalleDatenPerson = import("@/lib/halleTafel").TafelPerson;
