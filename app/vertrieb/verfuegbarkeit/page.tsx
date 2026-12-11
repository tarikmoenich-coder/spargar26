"use client";

// Vertrieb → Verfügbarkeit (Vertriebsplanung V2, docs/vertriebsplanung-plan.md).
// Je Verkäufer und Saison ein Wochenraster Mo-So x Vormittag/Nachmittag:
// "kann" / "kann nicht" / offen. Darunter Angebot (wie viele können) gegen
// Bedarf (wie viele Stände sind offen) je Halbtag - die Grundlage für den
// Grundplan (V3). Dazu Abwesenheiten mit Datum und der Führerschein (Pflicht
// für den Fahrer der Tour).

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import { formatDatumDE } from "@/lib/format";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import type {
  FuehrerscheinEintrag,
  VtAbwesenheit,
  VtHalbtag,
  VtStand,
  VtStandZeit,
  VtVerfuegbarkeit,
  VtVerkaeuferSaison,
} from "@/lib/types";
import { HALBTAGE, WOCHENTAGE, planungsSaison, FS_NUR_ANGEGEBEN, fuehrerscheinStatus } from "@/lib/vertrieb";
import { ladeAlleSeiten, ladeAlleMitFehler } from "@/lib/ladeAlle";
import { datumPlusTageIso } from "@/lib/datum";
import { vertretungenImZeitraum } from "@/lib/vertretung";
import { mitSpringern, springerKopien, springerLaden } from "@/lib/vtSpringer";

type Person = {
  id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  aktiv: boolean;
  fuehrerschein_b: boolean | null;
  springer?: boolean;
};

const SPALTEN = WOCHENTAGE.flatMap((t) => HALBTAGE.map((h) => ({ tag: t.nr, kurz: t.kurz, halbtag: h.wert })));
const k = (tag: number, h: VtHalbtag) => `${tag}-${h}`;

export default function VertriebVerfuegbarkeitPage() {
  const { profile } = useProfile();
  const darfPflegen = darf(profile, "vertrieb.planung:S");

  const [saison, setSaison] = useState(planungsSaison());
  const [personen, setPersonen] = useState<Person[]>([]);
  const [fsDoku, setFsDoku] = useState<FuehrerscheinEintrag[]>([]);
  const [planung, setPlanung] = useState<VtVerkaeuferSaison[]>([]);
  const [raster, setRaster] = useState<VtVerfuegbarkeit[]>([]);
  const [abwesenheiten, setAbwesenheiten] = useState<VtAbwesenheit[]>([]);
  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinzu, setHinzu] = useState("");
  const [abw, setAbw] = useState({ employee_id: "", von: "", bis: "", halbtag: "", grund: "" });
  // Paket 2: nach Eintragen/Verlängern direkt "Vertretung regeln" anbieten
  const [vertretungHinweis, setVertretungHinweis] = useState<{ id: number; text: string } | null>(null);
  const [bisEdit, setBisEdit] = useState<{ id: number; bis: string } | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    // employees (Vertrieb) und Führerschein-Einträge (alle Bereiche)
    // seitenweise - PostgREST liefert je Abfrage höchstens 1000 Zeilen.
    const [p, fs, pl, r, a, s, z, sp] = await Promise.all([
      ladeAlleSeiten<Person>((von, bis) =>
        sb
          .from("employees")
          .select("id, personal_nr, name, vorname, aktiv, fuehrerschein_b")
          .eq("bereich", "VT")
          .order("name")
          .order("id")
          .range(von, bis)
      ),
      ladeAlleSeiten<FuehrerscheinEintrag>((von, bis) =>
        sb.from("employee_fuehrerschein_kategorien").select("*").order("employee_id").range(von, bis)
      ),
      sb.from("vt_verkaeufer_saison").select("*").eq("saison_jahr", saison),
      ladeAlleMitFehler<VtVerfuegbarkeit>((von, bis) =>
        sb.from("vt_verfuegbarkeit").select("*").eq("saison_jahr", saison).order("id").range(von, bis)
      ),
      sb.from("vt_abwesenheit").select("*").gte("bis", `${saison}-01-01`).lte("von", `${saison}-12-31`).order("von"),
      sb.from("vt_stand").select("*").eq("aktiv", true),
      ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").order("id").range(von, bis)),
      springerLaden(sb),
    ]);
    const err = pl.error ?? r.error ?? a.error ?? s.error ?? z.error;
    setFehler(err ? err.message : null);
    setPersonen(mitSpringern<Person>(p, sp.map((x) => ({ ...x, springer: true }))));
    setFsDoku([...fs, ...springerKopien(sp)]);
    setPlanung((pl.data as VtVerkaeuferSaison[]) ?? []);
    setRaster((r.data as VtVerfuegbarkeit[]) ?? []);
    setAbwesenheiten((a.data as VtAbwesenheit[]) ?? []);
    setStaende((s.data as VtStand[]) ?? []);
    setZeiten((z.data as VtStandZeit[]) ?? []);
    setLoading(false);
  }, [saison]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const personById = useMemo(() => new Map(personen.map((p) => [p.id, p])), [personen]);
  const rasterMap = useMemo(() => {
    const m = new Map<string, VtVerfuegbarkeit>();
    for (const r of raster) m.set(`${r.employee_id}|${k(r.wochentag, r.halbtag)}`, r);
    return m;
  }, [raster]);

  const zeilen = useMemo(
    () =>
      planung
        .map((pl) => ({ pl, p: personById.get(pl.employee_id) }))
        .filter((x): x is { pl: VtVerkaeuferSaison; p: Person } => !!x.p)
        .sort((a, b) => a.p.name.localeCompare(b.p.name, "de") || a.p.vorname.localeCompare(b.p.vorname, "de")),
    [planung, personById]
  );

  // Führerschein nur angegeben (Haken), Kopie fehlt noch in der Personalakte
  const ohneKopie = useMemo(() => zeilen.filter(({ p }) => fuehrerscheinStatus(p.id, p.fuehrerschein_b, fsDoku) === "angegeben"), [zeilen, fsDoku]);

  // Bedarf je Halbtag = Anzahl aktiver Stände, die dann geöffnet sind.
  const bedarf = useMemo(() => {
    const aktiv = new Set(staende.map((s) => s.id));
    const m = new Map<string, number>();
    for (const z of zeiten) if (aktiv.has(z.stand_id)) m.set(k(z.wochentag, z.halbtag), (m.get(k(z.wochentag, z.halbtag)) ?? 0) + 1);
    return m;
  }, [staende, zeiten]);

  const angebot = useMemo(() => {
    const geplant = new Set(planung.map((p) => p.employee_id));
    const m = new Map<string, number>();
    for (const r of raster)
      if (r.kann && geplant.has(r.employee_id)) m.set(k(r.wochentag, r.halbtag), (m.get(k(r.wochentag, r.halbtag)) ?? 0) + 1);
    return m;
  }, [raster, planung]);

  async function fehlerOderNeu(err: { message: string } | null) {
    if (err) setFehler(err.message);
    await load();
  }

  // Zellen "malen" (Nutzer 2026-11-26): Maustaste auf einer Zelle drücken
  // schaltet sie weiter (offen -> kann -> kann nicht -> offen); mit
  // gedrückter Taste über weitere Zellen fahren setzt dort DENSELBEN Wert.
  // Gespeichert wird beim Loslassen in einem Rutsch.
  const malen = useRef<{ wert: boolean | null; geaendert: Map<string, { empId: string; tag: number; h: VtHalbtag }> } | null>(null);

  function zelleSetzenLokal(empId: string, tag: number, h: VtHalbtag, wert: boolean | null) {
    setRaster((r) => {
      const ohne = r.filter((x) => !(x.employee_id === empId && x.wochentag === tag && x.halbtag === h));
      return wert === null
        ? ohne
        : [...ohne, { id: -Date.now() - Math.random(), employee_id: empId, saison_jahr: saison, wochentag: tag, halbtag: h, kann: wert }];
    });
  }

  function malenStart(ev: React.MouseEvent, empId: string, tag: number, h: VtHalbtag) {
    if (!darfPflegen || ev.button !== 0) return;
    ev.preventDefault();
    const alt = rasterMap.get(`${empId}|${k(tag, h)}`);
    const wert = !alt ? true : alt.kann ? false : null;
    malen.current = { wert, geaendert: new Map([[`${empId}|${k(tag, h)}`, { empId, tag, h }]]) };
    zelleSetzenLokal(empId, tag, h, wert);
  }

  function malenUeber(empId: string, tag: number, h: VtHalbtag) {
    const m = malen.current;
    if (!m) return;
    const key = `${empId}|${k(tag, h)}`;
    if (m.geaendert.has(key)) return;
    m.geaendert.set(key, { empId, tag, h });
    zelleSetzenLokal(empId, tag, h, m.wert);
  }

  const malenEnde = useCallback(async () => {
    const m = malen.current;
    if (!m) return;
    malen.current = null;
    const zellen = [...m.geaendert.values()];
    const sb = getSupabaseClient();
    let error: { message: string } | null = null;
    if (m.wert === null) {
      for (const z of zellen) {
        const r = await sb
          .from("vt_verfuegbarkeit")
          .delete()
          .eq("employee_id", z.empId)
          .eq("saison_jahr", saison)
          .eq("wochentag", z.tag)
          .eq("halbtag", z.h);
        if (r.error) {
          error = r.error;
          break;
        }
      }
    } else {
      const r = await sb.from("vt_verfuegbarkeit").upsert(
        zellen.map((z) => ({ employee_id: z.empId, saison_jahr: saison, wochentag: z.tag, halbtag: z.h, kann: m.wert })),
        { onConflict: "employee_id,saison_jahr,wochentag,halbtag" }
      );
      error = r.error;
    }
    return fehlerOderNeu(error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saison]);

  // Loslassen auch außerhalb der Tabelle beendet das Malen
  useEffect(() => {
    const ende = () => malenEnde();
    window.addEventListener("mouseup", ende);
    return () => window.removeEventListener("mouseup", ende);
  }, [malenEnde]);

  // Ganze Zeile setzen: true = alles "kann", false = alles "kann nicht", null = leeren
  async function zeileSetzen(empId: string, wert: boolean | null) {
    const sb = getSupabaseClient();
    if (wert === null) {
      const { error } = await sb.from("vt_verfuegbarkeit").delete().eq("employee_id", empId).eq("saison_jahr", saison);
      return fehlerOderNeu(error);
    }
    const { error } = await sb.from("vt_verfuegbarkeit").upsert(
      SPALTEN.map((s) => ({ employee_id: empId, saison_jahr: saison, wochentag: s.tag, halbtag: s.halbtag, kann: wert })),
      { onConflict: "employee_id,saison_jahr,wochentag,halbtag" }
    );
    return fehlerOderNeu(error);
  }

  async function aktiveUebernehmen() {
    const drin = new Set(planung.map((p) => p.employee_id));
    const neu = personen.filter((p) => p.aktiv && !drin.has(p.id));
    if (!neu.length) return setFehler("Alle aktiven Verkäufer sind schon in der Planung.");
    const { error } = await getSupabaseClient()
      .from("vt_verkaeufer_saison")
      .insert(neu.map((p) => ({ employee_id: p.id, saison_jahr: saison })));
    return fehlerOderNeu(error);
  }

  async function personHinzu() {
    if (!hinzu) return;
    const { error } = await getSupabaseClient().from("vt_verkaeufer_saison").insert({ employee_id: hinzu, saison_jahr: saison });
    setHinzu("");
    return fehlerOderNeu(error);
  }

  async function personEntfernen(pl: VtVerkaeuferSaison, p: Person) {
    if (!confirm(`${p.vorname} ${p.name} aus der Planung ${saison} nehmen? Die Verfügbarkeiten dieser Saison werden gelöscht.`)) return;
    const sb = getSupabaseClient();
    const a = await sb.from("vt_verfuegbarkeit").delete().eq("employee_id", p.id).eq("saison_jahr", saison);
    if (a.error) return fehlerOderNeu(a.error);
    const { error } = await sb.from("vt_verkaeufer_saison").delete().eq("id", pl.id);
    return fehlerOderNeu(error);
  }

  async function planungFeld(pl: VtVerkaeuferSaison, feld: "max_halbtage_woche" | "notiz", wert: string) {
    const v = feld === "max_halbtage_woche" ? (wert === "" ? null : Number(wert)) : wert.trim() || null;
    if (v === pl[feld]) return;
    const { error } = await getSupabaseClient().from("vt_verkaeufer_saison").update({ [feld]: v }).eq("id", pl.id);
    return fehlerOderNeu(error);
  }

  async function fuehrerscheinSetzen(p: Person, wert: boolean) {
    // Springer sind Landwirtschafts-Personal: deren Stammsatz darf der Vertrieb
    // nicht ändern, nur den Haken über eine eigene Funktion (Vorschlag #28)
    const { error } = p.springer
      ? await getSupabaseClient().rpc("vt_springer_fuehrerschein_setzen", { p_id: p.id, p_wert: wert })
      : await getSupabaseClient().from("employees").update({ fuehrerschein_b: wert }).eq("id", p.id);
    return fehlerOderNeu(error);
  }

  async function abwesenheitAnlegen(e: React.FormEvent) {
    e.preventDefault();
    if (!abw.employee_id || !abw.von) return;
    const { data, error } = await getSupabaseClient()
      .from("vt_abwesenheit")
      .insert({
        employee_id: abw.employee_id,
        von: abw.von,
        bis: abw.bis || abw.von,
        halbtag: abw.halbtag || null,
        grund: abw.grund.trim() || null,
      })
      .select("id")
      .single();
    if (!error) {
      const p = personById.get(abw.employee_id);
      setVertretungHinweis({ id: (data as { id: number }).id, text: `Abwesenheit ${p ? `${p.vorname} ${p.name}` : ""} eingetragen.` });
      setAbw({ employee_id: abw.employee_id, von: "", bis: "", halbtag: "", grund: "" });
    }
    return fehlerOderNeu(error);
  }

  // Vertretungen im weggefallenen Zeitraum mit entfernen? (Rückfrage)
  async function vertretungenEntfernen(a: VtAbwesenheit, von: string, bis: string): Promise<boolean> {
    const sb = getSupabaseClient();
    const { ids, fehler: f } = await vertretungenImZeitraum(sb, a.employee_id, von, bis, a.halbtag);
    if (f) {
      setFehler(f);
      return false;
    }
    if (!ids.length) return true;
    const ja = confirm(
      `${ids.length} Halbtage im Zeitraum ${formatDatumDE(von)} – ${formatDatumDE(bis)} sind als Vertretung eingetragen.\n\nOK = Vertretungen entfernen, die Person steht dort wieder laut Grundplan.\nAbbrechen = Vertretungen bleiben stehen.`
    );
    if (!ja) return true;
    const { error } = await sb.from("vt_tag_aenderung").delete().in("id", ids);
    if (error) {
      setFehler(error.message);
      return false;
    }
    return true;
  }

  async function abwesenheitLoeschen(id: number) {
    const a = abwesenheiten.find((x) => x.id === id);
    if (a && !(await vertretungenEntfernen(a, a.von, a.bis))) return;
    const { error } = await getSupabaseClient().from("vt_abwesenheit").delete().eq("id", id);
    if (vertretungHinweis?.id === id) setVertretungHinweis(null);
    return fehlerOderNeu(error);
  }

  // Ende ändern: kürzer -> Vertretungen danach entfernen (Rückfrage);
  // länger -> "Vertretung regeln" für die neuen Tage anbieten.
  async function abwesenheitBisSetzen(a: VtAbwesenheit, neuBis: string) {
    setBisEdit(null);
    if (!neuBis || neuBis === a.bis) return;
    if (neuBis < a.von) return setFehler("Das Ende liegt vor dem Beginn.");
    if (neuBis < a.bis && !(await vertretungenEntfernen(a, datumPlusTageIso(neuBis, 1), a.bis))) return;
    const { error } = await getSupabaseClient().from("vt_abwesenheit").update({ bis: neuBis }).eq("id", a.id);
    if (!error && neuBis > a.bis) {
      const p = personById.get(a.employee_id);
      setVertretungHinweis({ id: a.id, text: `Abwesenheit ${p ? `${p.vorname} ${p.name}` : ""} bis ${formatDatumDE(neuBis)} verlängert.` });
    }
    return fehlerOderNeu(error);
  }

  function bisZelle(a: VtAbwesenheit) {
    if (bisEdit?.id === a.id)
      return (
        <span className="inline-flex items-center gap-1">
          <input type="date" min={a.von} value={bisEdit.bis} onChange={(e) => setBisEdit({ id: a.id, bis: e.target.value })} />
          <button className="btn-secondary px-2 text-xs" onClick={() => abwesenheitBisSetzen(a, bisEdit.bis)}>
            OK
          </button>
          <button className="btn-secondary px-2 text-xs" onClick={() => setBisEdit(null)}>
            ✕
          </button>
        </span>
      );
    return (
      <>
        {formatDatumDE(a.von)}
        {a.bis !== a.von && ` – ${formatDatumDE(a.bis)}`}
      </>
    );
  }
  function abwAktionen(a: VtAbwesenheit) {
    return (
      <span className="flex flex-wrap gap-1">
        <Link href={`/vertrieb/vertretung?abw=${a.id}`} className="btn-secondary px-2 text-xs">
          Vertretung
        </Link>
        <button className="btn-secondary px-2 text-xs" onClick={() => setBisEdit({ id: a.id, bis: a.bis })} title="verlängern oder verkürzen">
          Ende ändern
        </button>
        <button className="btn-secondary px-2 text-xs" onClick={() => abwesenheitLoeschen(a.id)}>
          Löschen
        </button>
      </span>
    );
  }

  const nichtGeplant = personen.filter((p) => !planung.some((pl) => pl.employee_id === p.id));
  const saisonen = [planungsSaison() - 1, planungsSaison(), planungsSaison() + 1];

  return (
    <div className="flex flex-col gap-6">
      <VertriebTabs />
      <PageHeader
        icon={CalendarCheck}
        titel="Verfügbarkeit"
        beschreibung={`Wann die Verkäufer können - je Wochentag Vormittag/Nachmittag.${
          darfPflegen ? " Klick auf ein Feld: ✓ kann → ✗ kann nicht → offen. Mit gedrückter Maustaste über weitere Felder fahren setzt dort denselben Wert." : ""
        }`}
        aktionen={
          <select value={saison} onChange={(e) => setSaison(Number(e.target.value))}>
            {saisonen.map((s) => (
              <option key={s} value={s}>
                Saison {s}
              </option>
            ))}
          </select>
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {ohneKopie.length > 0 && (
        <p className="text-sm text-amber-800" title={ohneKopie.map(({ p }) => `${p.name}, ${p.vorname}`).join("\n")}>
          {ohneKopie.length} {ohneKopie.length === 1 ? "Person hat" : "Personen haben"} den Führerschein nur angegeben - die Kopie fehlt noch in der
          Personalakte.
        </p>
      )}

      {darfPflegen && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button className="btn-secondary" onClick={aktiveUebernehmen}>
            Aktive Verkäufer übernehmen
          </button>
          <select value={hinzu} onChange={(e) => setHinzu(e.target.value)} className="max-w-72">
            <option value="">Person hinzufügen …</option>
            {nichtGeplant.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}, {p.vorname} ({p.personal_nr}){p.springer ? " – Springer" : ""}{p.aktiv ? "" : " – inaktiv"}
              </option>
            ))}
          </select>
          <button className="btn-secondary" disabled={!hinzu} onClick={personHinzu}>
            Hinzufügen
          </button>
        </div>
      )}

      {!loading && zeilen.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          text={`Für die Saison ${saison} ist noch niemand in der Planung.`}
          hinweis={darfPflegen ? 'Mit "Aktive Verkäufer übernehmen" oder einzeln hinzufügen.' : undefined}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th rowSpan={2}>Verkäufer</th>
                <th rowSpan={2} title="Führerschein (Pflicht für den Fahrer der Tour)">
                  FS
                </th>
                {WOCHENTAGE.map((t) => (
                  <th key={t.nr} colSpan={2} className="text-center">
                    {t.kurz}
                  </th>
                ))}
                <th rowSpan={2} title="Halbtage mit ✓ / gewünschtes Maximum je Woche">
                  ✓ / max
                </th>
                <th rowSpan={2}>Notiz</th>
                {darfPflegen && <th rowSpan={2}></th>}
              </tr>
              <tr>
                {SPALTEN.map((s) => (
                  <th key={k(s.tag, s.halbtag)} className="px-1 text-center text-xs font-normal text-neutral-500">
                    {s.halbtag}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {zeilen.map(({ pl, p }) => {
                const anzahl = SPALTEN.filter((s) => rasterMap.get(`${p.id}|${k(s.tag, s.halbtag)}`)?.kann).length;
                const abwAnz = abwesenheiten.filter((a) => a.employee_id === p.id).length;
                const fsStatus = fuehrerscheinStatus(p.id, p.fuehrerschein_b, fsDoku);
                return (
                  <tr key={pl.id}>
                    <td className="whitespace-nowrap">
                      {p.name}, {p.vorname}
                      <span className="ml-1 text-xs text-neutral-500">{p.personal_nr}</span>
                      {p.springer && (
                        <span className="badge-neutral ml-1" title="Springer aus der Landwirtschaft - Lohn läuft dort weiter">
                          Springer
                        </span>
                      )}
                      {abwAnz > 0 && (
                        <span className="badge-neutral ml-1" title="Abwesenheiten in dieser Saison (unten)">
                          {abwAnz} abw.
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-center">
                      {fsStatus === "kopie" ? (
                        <span className="text-emerald-700" title="Führerschein-Kopie liegt in der Personalakte">
                          ✓ Kopie
                        </span>
                      ) : darfPflegen ? (
                        <label className="inline-flex items-center gap-1" title="Planungsangabe, bis die Führerschein-Kopie in der Personalakte ist">
                          <input type="checkbox" checked={!!p.fuehrerschein_b} onChange={(e) => fuehrerscheinSetzen(p, e.target.checked)} />
                          {fsStatus === "angegeben" && <span className="text-xs text-amber-700">angegeben</span>}
                        </label>
                      ) : fsStatus === "angegeben" ? (
                        <span className="text-xs text-amber-700" title={FS_NUR_ANGEGEBEN}>
                          angegeben
                        </span>
                      ) : (
                        <span className="text-neutral-300">–</span>
                      )}
                    </td>
                    {SPALTEN.map((s) => {
                      const r = rasterMap.get(`${p.id}|${k(s.tag, s.halbtag)}`);
                      const cls = !r
                        ? "bg-white text-neutral-300"
                        : r.kann
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-beere-50 text-beere-600";
                      return (
                        <td
                          key={k(s.tag, s.halbtag)}
                          onMouseDown={(ev) => malenStart(ev, p.id, s.tag, s.halbtag)}
                          onMouseEnter={() => malenUeber(p.id, s.tag, s.halbtag)}
                          className={`select-none px-1 text-center ${cls} ${darfPflegen ? "cursor-pointer hover:ring-1 hover:ring-emerald-400" : ""} ${
                            s.halbtag === "VM" ? "border-l border-linie" : ""
                          }`}
                          title={`${s.kurz} ${s.halbtag === "VM" ? "Vormittag" : "Nachmittag"}`}
                        >
                          {!r ? "·" : r.kann ? "✓" : "✗"}
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap text-center">
                      <span className={pl.max_halbtage_woche != null && anzahl < pl.max_halbtage_woche ? "text-amber-700" : ""}>{anzahl}</span>
                      {" / "}
                      {darfPflegen ? (
                        <input
                          type="number"
                          min={0}
                          max={14}
                          className="w-14"
                          defaultValue={pl.max_halbtage_woche ?? ""}
                          onBlur={(e) => planungFeld(pl, "max_halbtage_woche", e.target.value)}
                        />
                      ) : (
                        (pl.max_halbtage_woche ?? "–")
                      )}
                    </td>
                    <td>
                      {darfPflegen ? (
                        <input className="w-40" defaultValue={pl.notiz ?? ""} onBlur={(e) => planungFeld(pl, "notiz", e.target.value)} />
                      ) : (
                        pl.notiz
                      )}
                    </td>
                    {darfPflegen && (
                      <td className="whitespace-nowrap">
                        <button className="btn-secondary px-2 text-xs" title="alle Halbtage: kann" onClick={() => zeileSetzen(p.id, true)}>
                          alle ✓
                        </button>{" "}
                        <button className="btn-secondary px-2 text-xs" title="Zeile leeren" onClick={() => zeileSetzen(p.id, null)}>
                          leeren
                        </button>{" "}
                        <button className="btn-secondary px-2 text-xs" title="aus der Planung nehmen" onClick={() => personEntfernen(pl, p)}>
                          ✕
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="font-medium">
                <td colSpan={2}>Können</td>
                {SPALTEN.map((s) => {
                  const a = angebot.get(k(s.tag, s.halbtag)) ?? 0;
                  const b = bedarf.get(k(s.tag, s.halbtag)) ?? 0;
                  return (
                    <td
                      key={k(s.tag, s.halbtag)}
                      className={`px-1 text-center ${b > 0 && a < b ? "bg-amber-100 text-amber-800" : ""}`}
                      title={`${a} können, ${b} Stände offen`}
                    >
                      {a}
                    </td>
                  );
                })}
                <td colSpan={darfPflegen ? 3 : 2}></td>
              </tr>
              <tr className="text-neutral-500">
                <td colSpan={2}>Stände offen</td>
                {SPALTEN.map((s) => (
                  <td key={k(s.tag, s.halbtag)} className="px-1 text-center">
                    {bedarf.get(k(s.tag, s.halbtag)) ?? 0}
                  </td>
                ))}
                <td colSpan={darfPflegen ? 3 : 2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="font-semibold text-emerald-900">Abwesenheiten {saison}</h2>
        {vertretungHinweis && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
            <span>{vertretungHinweis.text}</span>
            <Link href={`/vertrieb/vertretung?abw=${vertretungHinweis.id}`} className="btn text-xs">
              Vertretung regeln →
            </Link>
            <button className="ml-auto text-emerald-700" onClick={() => setVertretungHinweis(null)} aria-label="Hinweis schließen">
              ✕
            </button>
          </div>
        )}
        {darfPflegen && zeilen.length > 0 && (
          <form onSubmit={abwesenheitAnlegen} className="grid grid-cols-2 items-end gap-2 text-sm sm:flex sm:flex-wrap">
            <select required className="col-span-2 sm:col-span-1" value={abw.employee_id} onChange={(e) => setAbw({ ...abw, employee_id: e.target.value })}>
              <option value="">Person …</option>
              {zeilen.map(({ p }) => (
                <option key={p.id} value={p.id}>
                  {p.name}, {p.vorname}
                </option>
              ))}
            </select>
            <label className="flex flex-col gap-1">
              von
              <input type="date" required value={abw.von} onChange={(e) => setAbw({ ...abw, von: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              bis
              <input type="date" min={abw.von} value={abw.bis} onChange={(e) => setAbw({ ...abw, bis: e.target.value })} />
            </label>
            <select className="col-span-2 sm:col-span-1" value={abw.halbtag} onChange={(e) => setAbw({ ...abw, halbtag: e.target.value })}>
              <option value="">ganzer Tag</option>
              <option value="VM">nur Vormittag</option>
              <option value="NM">nur Nachmittag</option>
            </select>
            <input className="col-span-2 sm:col-span-1" placeholder="Grund (optional)" value={abw.grund} onChange={(e) => setAbw({ ...abw, grund: e.target.value })} />
            <button className="btn col-span-2 sm:col-span-1" type="submit">
              Eintragen
            </button>
          </form>
        )}
        {abwesenheiten.length === 0 ? (
          <p className="text-sm text-neutral-500">Keine Abwesenheiten eingetragen.</p>
        ) : (
          <>
          {/* Handy (Vorschlag #1, 2026-11-28): Karten statt Tabelle - die
              Tabelle lief rechts aus dem Bild. */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {abwesenheiten.map((a) => {
              const p = personById.get(a.employee_id);
              return (
                <li key={a.id} className="card flex items-start justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{p ? `${p.name}, ${p.vorname}` : "—"}</div>
                    <div className="text-neutral-600">
                      {bisZelle(a)} · {a.halbtag === "VM" ? "Vormittag" : a.halbtag === "NM" ? "Nachmittag" : "ganzer Tag"}
                    </div>
                    {a.grund && <div className="text-neutral-500">{a.grund}</div>}
                    {darfPflegen && <div className="mt-2">{abwAktionen(a)}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
          <table className="hidden text-sm sm:table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Zeitraum</th>
                <th>Halbtag</th>
                <th>Grund</th>
                {darfPflegen && <th></th>}
              </tr>
            </thead>
            <tbody>
              {abwesenheiten.map((a) => {
                const p = personById.get(a.employee_id);
                return (
                  <tr key={a.id}>
                    <td>{p ? `${p.name}, ${p.vorname}` : "—"}</td>
                    <td className="whitespace-nowrap">{bisZelle(a)}</td>
                    <td>{a.halbtag === "VM" ? "Vormittag" : a.halbtag === "NM" ? "Nachmittag" : "ganzer Tag"}</td>
                    <td>{a.grund}</td>
                    {darfPflegen && (
                      <td>{abwAktionen(a)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </section>
    </div>
  );
}
