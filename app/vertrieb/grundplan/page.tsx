"use client";

// Vertrieb → Grundplan (Vertriebsplanung V3, docs/vertriebsplanung-plan.md).
// Je Saison ein fester Plan: Stand x Wochentag x Vormittag/Nachmittag ->
// Person. Zeilen nach Tour (Mo-Sa) gruppiert, damit sichtbar ist, wer
// zusammen im Auto sitzt; Fahrer = Person am letzten mitfahrenden Stand.
// Lücken, "kann nicht", Fahrer ohne Führerschein usw. werden sofort
// angezeigt (lib/vertrieb.ts planPruefen).
//
// Ansicht (Nutzer 2026-11-26 "übersichtlicher und arbeitsfreundlicher"):
// - Planen je Stand ("Stammbesetzung": eine Person in alle passenden
//   Halbtage der Zeile) statt nur Feld für Feld,
// - Auswahl direkt am angeklickten Feld, mit Tastatur (Pfeile, Enter springt
//   zum nächsten offenen Feld der Zeile),
// - feste Farbe je Person, gleiche Person VM+NM = ein Feld,
// - leere offene Felder neutral, gelb/rot nur bei echten Problemen,
// - Fortschritt je Stand/Tour, Filter, Sonntag ausblendbar, fester Kopf.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Car, CalendarRange, ChevronDown, ChevronRight, GripVertical, PanelRightClose, PanelRightOpen, Phone, Printer, UserMinus, UserPlus, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import StandZeitenDialog from "@/components/StandZeitenDialog";
import type {
  FuehrerscheinEintrag,
  VtGrundplan,
  VtGrundplanWechsel,
  VtHalbtag,
  VtStand,
  VtStandSaison,
  VtStandZeit,
  VtTour,
  VtTourStand,
  VtVerfuegbarkeit,
  VtVerkaeuferSaison,
} from "@/lib/types";
import {
  HALBTAGE,
  WOCHENTAGE,
  farbeGeschlecht,
  fahrerStandId,
  tourTitel,
  FS_NUR_ANGEGEBEN,
  fuehrerscheinStatus,
  planKey,
  planPruefen,
  planungsSaison,
  type PlanHinweis,
  type TourMitStaenden,
  zeitKurz,
} from "@/lib/vertrieb";
import { ladeAlleSeiten, ladeAlleMitFehler } from "@/lib/ladeAlle";
import { grundplanAm, nochDabei, saisonText } from "@/lib/tagesplan";
import { sucheNormal } from "@/lib/suche";
import { ankunftZeiten, ausladenMin, fruehesteOeffnung, kmText, minutenText, useTourRouten } from "@/lib/strassenroute";
import { mitSpringern, springerKopien, springerLaden } from "@/lib/vtSpringer";

type Person = { id: string; personal_nr: string; name: string; vorname: string; fuehrerschein_b: boolean | null; geschlecht: "M" | "F" | null; springer?: boolean };
type Feld = { stand_id: number; wochentag: number; halbtag: VtHalbtag };
type Umfang = "VM" | "NM" | "TAG";
// Auswahl-Fenster: entweder für ein Feld (Tag eines Standes) oder für die ganze Zeile
type Auswahl =
  | { art: "feld"; stand_id: number; wochentag: number; umfang: Umfang; x: number; y: number; h: number }
  | { art: "zeile"; stand_id: number; umfang: Umfang; mitSonntag: boolean; ueberschreiben: boolean; x: number; y: number; h: number };

const LS_SONNTAG = "grundplan.sonntag";
const LS_TOURENINFO = "grundplan.toureninfo";
const LS_LEISTE = "grundplan.leiste";
const DND_TYP = "application/x-spargar-person";
const DND_STAND = "application/x-spargar-stand";
const POP_BREITE = 360;
const POP_HOEHE = 420;

function datumDE(iso: string, mitJahr = false): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${mitJahr ? iso.slice(0, 4) : ""}`;
}

const SCHRAFFUR = {
  backgroundImage: "repeating-linear-gradient(135deg, transparent 0 5px, rgba(0,0,0,0.045) 5px 6px)",
};

export default function VertriebGrundplanPage() {
  const { profile } = useProfile();
  const darfPflegen = darf(profile, "vertrieb.planung:S");

  const [saison, setSaison] = useState(planungsSaison());
  const [personen, setPersonen] = useState<Person[]>([]);
  const [fsDoku, setFsDoku] = useState<FuehrerscheinEintrag[]>([]);
  const [planung, setPlanung] = useState<VtVerkaeuferSaison[]>([]);
  const [verf, setVerf] = useState<VtVerfuegbarkeit[]>([]);
  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [touren, setTouren] = useState<VtTour[]>([]);
  const [tourStaende, setTourStaende] = useState<VtTourStand[]>([]);
  // Paket 3 (Nutzer 2026-12-03): Grundplan ab Saisonbeginn + Wechsel ab Datum.
  // "ab" = angezeigter/bearbeiteter Stand; null = ab Saisonbeginn.
  const [basis, setBasis] = useState<VtGrundplan[]>([]);
  const [wechsel, setWechsel] = useState<VtGrundplanWechsel[]>([]);
  const [ab, setAb] = useState<string | null>(null);
  const [abGesetzt, setAbGesetzt] = useState(false);
  // Paket 4: private Nummern der Verkäufer (nur über vt_verkaeufer_telefone)
  const [telefone, setTelefone] = useState<Map<string, string>>(new Map());
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  // Klick auf den Standnamen: Öffnungszeiten + Saison bearbeiten
  const [standDialog, setStandDialog] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const [auswahl, setAuswahl] = useState<Auswahl | null>(null);
  const [suche, setSuche] = useState("");
  const [markiert, setMarkiert] = useState(0);
  const [zeigeListe, setZeigeListe] = useState(false);
  const [markierePerson, setMarkierePerson] = useState<string>("");

  // Verkäufer-Seitenleiste + Drag & Drop (Stufe 3)
  const [zeigeLeiste, setZeigeLeiste] = useState(true);
  const [leisteSuche, setLeisteSuche] = useState("");
  const [leisteSort, setLeisteSort] = useState<"frei" | "name">("frei");
  const [nurFs, setNurFs] = useState(false);
  const [ziehe, setZiehe] = useState<string | null>(null);
  const [dropZiel, setDropZiel] = useState<string | null>(null);
  // Stand per Drag & Drop in eine andere Tour / an andere Stelle (wie /vertrieb/touren)
  const [zieheStand, setZieheStand] = useState<number | null>(null);
  const [standZiel, setStandZiel] = useState<{ standId: number; unten: boolean } | { gruppe: string } | null>(null);
  const [tourRueckgaengig, setTourRueckgaengig] = useState<{ text: string; teile: { tourId: number; liste: { stand_id: number; nur_ware: boolean }[] }[] } | null>(null);

  // Filter
  const [standSuche, setStandSuche] = useState("");
  const [tourFilter, setTourFilter] = useState<string>("alle");
  const [nurLuecken, setNurLuecken] = useState(false);
  const [nurKonflikte, setNurKonflikte] = useState(false);
  const [zeigeSonntag, setZeigeSonntag] = useState(false);
  const [toureninfo, setToureninfo] = useState(true);
  const [zu, setZu] = useState<Set<string>>(new Set());
  const sucheRef = useRef<HTMLInputElement>(null);
  // Eigenes Scrollen (nächstes Feld ins Bild holen) soll die Auswahl nicht schließen
  const scrollIgnorierenBis = useRef(0);

  useEffect(() => {
    try {
      setZeigeSonntag(localStorage.getItem(LS_SONNTAG) === "1");
      setToureninfo(localStorage.getItem(LS_TOURENINFO) !== "0");
      setZeigeLeiste(localStorage.getItem(LS_LEISTE) !== "0");
    } catch {
      /* ohne Speicher: Standard */
    }
  }, []);
  function leisteUmschalten(an: boolean) {
    setZeigeLeiste(an);
    try {
      localStorage.setItem(LS_LEISTE, an ? "1" : "0");
    } catch {
      /* egal */
    }
  }
  function toureninfoUmschalten(an: boolean) {
    setToureninfo(an);
    try {
      localStorage.setItem(LS_TOURENINFO, an ? "1" : "0");
    } catch {
      /* egal */
    }
  }
  function sonntagUmschalten(an: boolean) {
    setZeigeSonntag(an);
    try {
      localStorage.setItem(LS_SONNTAG, an ? "1" : "0");
    } catch {
      /* egal */
    }
  }

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [p, fs, pl, v, s, z, t, ts, g, ss, gw, sp] = await Promise.all([
      // seitenweise - PostgREST liefert je Abfrage höchstens 1000 Zeilen
      ladeAlleSeiten<Person>((von, bis) =>
        sb
          .from("employees")
          .select("id, personal_nr, name, vorname, fuehrerschein_b, geschlecht")
          .eq("bereich", "VT")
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
      sb.from("vt_stand").select("*").order("nummer"),
      ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").order("id").range(von, bis)),
      sb.from("vt_tour").select("*").order("nummer"),
      sb.from("vt_tour_stand").select("*"),
      ladeAlleMitFehler<VtGrundplan>((von, bis) =>
        sb.from("vt_grundplan").select("*").eq("saison_jahr", saison).order("id").range(von, bis)
      ),
      sb.from("vt_stand_saison").select("*").eq("saison_jahr", saison),
      ladeAlleMitFehler<VtGrundplanWechsel>((von, bis) =>
        sb.from("vt_grundplan_wechsel").select("*").eq("saison_jahr", saison).order("id").range(von, bis)
      ),
      springerLaden(sb),
    ]);
    const err = pl.error ?? v.error ?? s.error ?? z.error ?? t.error ?? ts.error ?? g.error ?? gw.error;
    setFehler(err ? err.message : null);
    setPersonen(mitSpringern<Person>(p, sp.map((x) => ({ ...x, springer: true }))));
    setFsDoku([...fs, ...springerKopien(sp)]);
    setPlanung((pl.data as VtVerkaeuferSaison[]) ?? []);
    setVerf((v.data as VtVerfuegbarkeit[]) ?? []);
    setStaende((s.data as VtStand[]) ?? []);
    setZeiten((z.data as VtStandZeit[]) ?? []);
    setTouren((t.data as VtTour[]) ?? []);
    setTourStaende((ts.data as VtTourStand[]) ?? []);
    setBasis((g.data as VtGrundplan[]) ?? []);
    setWechsel(gw.data);
    const tel = await sb.rpc("vt_verkaeufer_telefone", { p_saison: saison });
    setTelefone(new Map(((tel.data as { employee_id: string; telefon: string }[] | null) ?? []).map((x) => [x.employee_id, x.telefon])));
    setStandSaison(ss.error ? [] : ((ss.data as VtStandSaison[]) ?? []));
    setLoading(false);
  }, [saison]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  // Läuft die Saison schon, wird ab heute geändert - nie aus Versehen rückwirkend
  // (Saisonbeginn = früheste Eröffnung laut Stand-Saison).
  const saisonBeginn = useMemo(() => {
    const d = standSaison.map((x) => x.eroeffnung).filter((x): x is string => !!x).sort();
    return d[0] ?? null;
  }, [standSaison]);
  const heute = new Date().toLocaleDateString("sv-SE");
  const saisonLaeuft = Number(heute.slice(0, 4)) === saison && (saisonBeginn === null ? true : heute >= saisonBeginn);
  useEffect(() => {
    if (loading || abGesetzt) return;
    setAb(saisonLaeuft ? heute : null);
    setAbGesetzt(true);
  }, [loading, abGesetzt, saisonLaeuft, heute]);

  const plan = useMemo(() => grundplanAm(basis, wechsel, saison, ab), [basis, wechsel, saison, ab]);
  // Wechsel-Daten der Saison (für die Auswahl "Plan gültig ab")
  const wechselDaten = useMemo(() => [...new Set(wechsel.map((w) => w.ab_datum))].sort(), [wechsel]);
  // Wechsel genau am angezeigten Datum (zum Zurücknehmen) und später geplante je Feld
  const wechselAm = useMemo(
    () => new Map(wechsel.filter((w) => ab !== null && w.ab_datum === ab).map((w) => [planKey(w.stand_id, w.wochentag, w.halbtag), w])),
    [wechsel, ab]
  );
  // Feld ist durch einen Wechsel (am oder vor dem angezeigten Datum) so besetzt
  const wechselAktiv = useMemo(() => {
    const m = new Map<string, VtGrundplanWechsel>();
    if (ab === null) return m;
    for (const w of wechsel) {
      if (w.ab_datum > ab) continue;
      const k = planKey(w.stand_id, w.wochentag, w.halbtag);
      const da = m.get(k);
      if (!da || w.ab_datum > da.ab_datum) m.set(k, w);
    }
    return m;
  }, [wechsel, ab]);
  const spaeter = useMemo(() => {
    const m = new Map<string, VtGrundplanWechsel>();
    for (const w of wechsel) {
      if (ab !== null && w.ab_datum <= ab) continue;
      const k = planKey(w.stand_id, w.wochentag, w.halbtag);
      const da = m.get(k);
      if (!da || w.ab_datum < da.ab_datum) m.set(k, w);
    }
    return m;
  }, [wechsel, ab]);
  // Verkäufer, die am angezeigten Datum noch dabei sind
  const planungAktiv = useMemo(() => planung.filter((pl) => nochDabei(pl, ab ?? saisonBeginn ?? `${saison}-01-01`)), [planung, ab, saisonBeginn, saison]);

  // --- abgeleitete Daten ---------------------------------------------------
  const personById = useMemo(() => new Map(personen.map((p) => [p.id, p])), [personen]);
  const ausgeschiedene = useMemo(
    () => planung.filter((pl) => !planungAktiv.includes(pl)).map((pl) => ({ pl, p: personById.get(pl.employee_id) })).filter((x) => !!x.p),
    [planung, planungAktiv, personById]
  );
  const standById = useMemo(() => new Map(staende.map((s) => [s.id, s])), [staende]);
  const personName = useCallback(
    (id: string) => {
      const p = personById.get(id);
      return p ? `${p.vorname} ${p.name}` : "?";
    },
    [personById]
  );
  const kurzName = (id: string) => {
    const p = personById.get(id);
    return p ? `${p.vorname} ${p.name.charAt(0)}.` : "?";
  };
  const farbe = (id: string) => farbeGeschlecht(personById.get(id)?.geschlecht);
  const standName = useCallback(
    (id: number) => {
      const s = standById.get(id);
      return s ? `${s.nummer} ${s.name}` : `#${id}`;
    },
    [standById]
  );
  const hatFuehrerschein = useCallback(
    (id: string) =>
      !!personById.get(id)?.fuehrerschein_b ||
      fsDoku.some((f) => f.employee_id === id && f.fuehrerschein_kategorien.length > 0),
    [personById, fsDoku]
  );
  const fsNurAngegeben = useCallback(
    (id: string) => fuehrerscheinStatus(id, personById.get(id)?.fuehrerschein_b, fsDoku) === "angegeben",
    [personById, fsDoku]
  );
  // Auto-Symbol: voll = Kopie da, orange = nur angegeben
  const fsSymbol = (id: string, cls: string) =>
    hatFuehrerschein(id) ? (
      fsNurAngegeben(id) ? (
        <span title={FS_NUR_ANGEGEBEN} className="inline-flex shrink-0">
          <Car className={`${cls} text-amber-600`} />
        </span>
      ) : (
        <span title="Führerschein-Kopie liegt vor" className="inline-flex shrink-0">
          <Car className={cls} />
        </span>
      )
    ) : null;
  const verfMap = useMemo(() => new Map(verf.map((v) => [`${v.employee_id}|${v.wochentag}|${v.halbtag}`, v.kann])), [verf]);
  const kann = useCallback(
    (emp: string, tag: number, h: VtHalbtag) => verfMap.get(`${emp}|${tag}|${h}`) ?? null,
    [verfMap]
  );
  const planMap = useMemo(() => new Map(plan.map((g) => [planKey(g.stand_id, g.wochentag, g.halbtag), g])), [plan]);
  const planEmpMap = useMemo(() => new Map(plan.map((g) => [planKey(g.stand_id, g.wochentag, g.halbtag), g.employee_id])), [plan]);
  const personBelegt = useMemo(() => new Map(plan.map((g) => [`${g.employee_id}|${g.wochentag}|${g.halbtag}`, g])), [plan]);
  const offen = useMemo(() => new Set(zeiten.map((z) => planKey(z.stand_id, z.wochentag, z.halbtag))), [zeiten]);
  const zeitVon = useMemo(() => new Map(zeiten.map((z) => [planKey(z.stand_id, z.wochentag, z.halbtag), z])), [zeiten]);

  // Paket 5 (Nutzer 2026-12-03): Abfahrt + Straßenroute in der Tourzeile
  const { routen } = useTourRouten(touren, tourStaende, staende);
  const tourRouteInfo = (tourId: number | null) => {
    const t = tourId != null ? touren.find((x) => x.id === tourId) : undefined;
    if (!t) return null;
    const halte = tourStaende.filter((x) => x.tour_id === t.id).sort((a, b) => a.reihenfolge - b.reihenfolge);
    const route = routen.get(t.id) ?? null;
    const ankunft = ankunftZeiten(t.abfahrt, route, halte.map((h) => ausladenMin(staende.find((x) => x.id === h.stand_id))));
    const zuSpaet = halte.filter((h, i) => {
      const o = fruehesteOeffnung(zeiten, h.stand_id, t.tagesart);
      return !!(o && ankunft[i] && ankunft[i]! > o);
    });
    const ohnePos = halte.filter((h) => {
      const st = staende.find((x) => x.id === h.stand_id);
      return !st || st.lat === null || st.lng === null;
    }).length;
    return { abfahrt: t.abfahrt, route, ankunftLetzter: ankunft[ankunft.length - 1] ?? null, zuSpaet, ohnePos };
  };
  // je Stand (Mo-Sa-Tour): Ankunft laut Straßenroute + früheste Öffnung laut Stammdaten
  const standAnkunft = useMemo(() => {
    const m = new Map<number, string>();
    for (const t of touren.filter((x) => x.tagesart === "MO_SA")) {
      const halte = tourStaende.filter((x) => x.tour_id === t.id).sort((a, b) => a.reihenfolge - b.reihenfolge);
      const an = ankunftZeiten(t.abfahrt, routen.get(t.id) ?? null, halte.map((h) => ausladenMin(staende.find((x) => x.id === h.stand_id))));
      halte.forEach((h, i) => an[i] && m.set(h.stand_id, an[i]!));
    }
    return m;
  }, [touren, tourStaende, routen, staende]);

  const tourenMit: TourMitStaenden[] = useMemo(
    () =>
      touren.map((t) => ({
        id: t.id,
        nummer: t.nummer,
        tagesart: t.tagesart,
        aktiv: t.aktiv,
        staende: tourStaende.filter((x) => x.tour_id === t.id),
      })),
    [touren, tourStaende]
  );

  const sonntagsTour = useMemo(() => {
    const m = new Map<number, TourMitStaenden>();
    for (const t of tourenMit.filter((x) => x.tagesart === "SO")) for (const s of t.staende) m.set(s.stand_id, t);
    return m;
  }, [tourenMit]);
  const tourVonStandTag = (standId: number, tag: number): TourMitStaenden | null => {
    // Inaktive Touren zählen nicht (wie in planPruefen).
    if (tag === 7) {
      const t = sonntagsTour.get(standId);
      return t && t.aktiv ? t : null;
    }
    return tourenMit.find((t) => t.aktiv && t.tagesart === "MO_SA" && t.staende.some((s) => s.stand_id === standId)) ?? null;
  };

  const hinweise: PlanHinweis[] = useMemo(
    () =>
      planPruefen({
        besetzung: plan,
        zeiten,
        aktiveStandIds: new Set(staende.filter((s) => s.aktiv).map((s) => s.id)),
        touren: tourenMit,
        kann,
        hatFuehrerschein,
        fuehrerscheinNurAngegeben: fsNurAngegeben,
        personName,
        standName,
      }),
    [plan, zeiten, staende, tourenMit, kann, hatFuehrerschein, fsNurAngegeben, personName, standName]
  );
  const istLuecke = (h: PlanHinweis) => h.art === "warnung" && h.text.endsWith("unbesetzt");
  // Nur echte Probleme färben Felder ein - eine Lücke ist (noch) kein Problem.
  const problemFelder = useMemo(() => {
    const m = new Map<string, PlanHinweis[]>();
    for (const h of hinweise)
      if (h.stand_id != null && h.wochentag != null && !istLuecke(h) && h.art !== "info") {
        const keys = h.halbtag ? [planKey(h.stand_id, h.wochentag, h.halbtag)] : HALBTAGE.map((x) => planKey(h.stand_id!, h.wochentag!, x.wert));
        for (const key of keys) m.set(key, [...(m.get(key) ?? []), h]);
      }
    return m;
  }, [hinweise]);

  const anzahlJePerson = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of plan) m.set(g.employee_id, (m.get(g.employee_id) ?? 0) + 1);
    return m;
  }, [plan]);

  // Fortschritt je Stand: besetzte / offene Halbtage der angezeigten Tage
  // (Sonntag nur, wenn er eingeblendet ist)
  const fortschritt = useMemo(() => {
    const m = new Map<number, { soll: number; ist: number; konflikt: boolean }>();
    for (const z of zeiten) {
      if (z.wochentag === 7 && !zeigeSonntag) continue;
      const e = m.get(z.stand_id) ?? { soll: 0, ist: 0, konflikt: false };
      e.soll++;
      if (planMap.has(planKey(z.stand_id, z.wochentag, z.halbtag))) e.ist++;
      m.set(z.stand_id, e);
    }
    for (const key of problemFelder.keys()) {
      const [sid, tag] = key.split("|").map(Number);
      if (tag === 7 && !zeigeSonntag) continue;
      const e = m.get(sid) ?? { soll: 0, ist: 0, konflikt: false };
      if (problemFelder.get(key)!.some((h) => h.art === "fehler")) e.konflikt = true;
      m.set(sid, e);
    }
    return m;
  }, [zeiten, planMap, problemFelder, zeigeSonntag]);

  // Stände, die den Fahrer stellen (letzter mitfahrender Stand einer aktiven Tour)
  const istFahrerStandMoSa = (id: number) =>
    tourenMit.some((t) => t.aktiv && t.tagesart === "MO_SA" && fahrerStandId(t.staende) === id);
  const istFahrerStandSo = (id: number) => tourenMit.some((t) => t.aktiv && t.tagesart === "SO" && fahrerStandId(t.staende) === id);
  const nurWareStaende = useMemo(
    () => new Set(tourenMit.filter((t) => t.aktiv && t.tagesart === "MO_SA").flatMap((t) => t.staende.filter((x) => x.nur_ware).map((x) => x.stand_id))),
    [tourenMit]
  );
  const tage = useMemo(() => WOCHENTAGE.filter((t) => zeigeSonntag || t.nr !== 7), [zeigeSonntag]);
  const sonntagOffen = useMemo(() => new Set(zeiten.filter((z) => z.wochentag === 7).map((z) => z.stand_id)).size, [zeiten]);

  // Zeilen: aktive Stände (+ inaktive mit Planeinträgen) nach Mo-Sa-Tour gruppiert, gefiltert
  const gruppen = useMemo(() => {
    const geplant = new Set(plan.map((g) => g.stand_id));
    const q = sucheNormal(standSuche);
    const passt = (s: VtStand) => {
      if (!(s.aktiv || geplant.has(s.id))) return false;
      if (q && !sucheNormal(`${s.nummer} ${s.name}`).includes(q)) return false;
      const f = fortschritt.get(s.id);
      if (nurLuecken && !(f && f.ist < f.soll)) return false;
      if (nurKonflikte && !f?.konflikt) return false;
      return true;
    };
    const res: { key: string; tourId: number | null; titel: string; staende: VtStand[]; alle: VtStand[] }[] = [];
    const vergeben = new Set<number>();
    for (const t of tourenMit.filter((x) => x.tagesart === "MO_SA")) {
      const alle = [...t.staende]
        .sort((a, b) => a.reihenfolge - b.reihenfolge)
        .map((x) => standById.get(x.stand_id))
        .filter((s): s is VtStand => !!s && (s.aktiv || geplant.has(s.id)));
      alle.forEach((s) => vergeben.add(s.id));
      if (tourFilter !== "alle" && tourFilter !== String(t.id)) continue;
      const name = touren.find((x) => x.id === t.id)?.name ?? null;
      const fs = fahrerStandId(t.staende);
      const liste = alle.filter(passt);
      if (liste.length)
        res.push({ key: `t${t.id}`, tourId: t.id, titel: `${tourTitel({ nummer: t.nummer, name }, fs != null ? standById.get(fs)?.name : null)}${t.aktiv ? "" : " (inaktiv)"}`, staende: liste, alle });
    }
    if (tourFilter === "alle" || tourFilter === "ohne") {
      const alle = staende.filter((s) => (s.aktiv || geplant.has(s.id)) && !vergeben.has(s.id));
      const liste = alle.filter(passt);
      if (liste.length) res.push({ key: "ohne", tourId: null, titel: "Ohne Tour (Mo–Sa)", staende: liste, alle });
    }
    return res;
  }, [staende, plan, tourenMit, standById, touren, standSuche, tourFilter, nurLuecken, nurKonflikte, fortschritt]);

  const summe = (liste: VtStand[]) =>
    liste.reduce(
      (acc, s) => {
        const f = fortschritt.get(s.id);
        return { soll: acc.soll + (f?.soll ?? 0), ist: acc.ist + (f?.ist ?? 0) };
      },
      { soll: 0, ist: 0 }
    );
  const gesamt = useMemo(() => {
    const aktiv = new Set(staende.filter((s) => s.aktiv).map((s) => s.id));
    let soll = 0;
    let ist = 0;
    for (const z of zeiten)
      if (aktiv.has(z.stand_id) && (zeigeSonntag || z.wochentag !== 7)) {
        soll++;
        if (planMap.has(planKey(z.stand_id, z.wochentag, z.halbtag))) ist++;
      }
    return { soll, ist };
  }, [staende, zeiten, planMap, zeigeSonntag]);

  // --- Zielfelder einer Auswahl -----------------------------------------------
  const halbtageVon = (u: Umfang): VtHalbtag[] => (u === "TAG" ? ["VM", "NM"] : [u]);
  const zielFelder = useCallback(
    (a: Auswahl): Feld[] => {
      const res: Feld[] = [];
      const tageListe = a.art === "feld" ? [a.wochentag] : [1, 2, 3, 4, 5, 6, ...(a.mitSonntag ? [7] : [])];
      for (const tag of tageListe)
        for (const h of halbtageVon(a.umfang)) {
          const key = planKey(a.stand_id, tag, h);
          if (offen.has(key) || planMap.has(key)) res.push({ stand_id: a.stand_id, wochentag: tag, halbtag: h });
        }
      return res;
    },
    [offen, planMap]
  );

  // --- Schreiben -----------------------------------------------------------
  // Feld-Modus: bewusst gewählt -> überschreibt, verschiebt die Person von
  // einem anderen Stand her und trägt auch bei "kann nicht" ein (wird rot).
  // Zeilen-Modus (Stammbesetzung): nur passende Felder, nichts verschieben.
  // Felder auf Personen setzen (null = leer). Ohne Datum wird der Plan ab
  // Saisonbeginn geändert, mit Datum entsteht je Feld ein Wechsel ab diesem
  // Tag (gleicht er dem Stand am Vortag, wird er wieder entfernt).
  async function felderSetzen(liste: { feld: Feld; emp: string | null }[]): Promise<string | null> {
    const sb = getSupabaseClient();
    if (!liste.length) return null;
    if (ab === null) {
      const loeschen = liste
        .filter((x) => x.emp === null)
        .map((x) => basis.find((g) => g.stand_id === x.feld.stand_id && g.wochentag === x.feld.wochentag && g.halbtag === x.feld.halbtag)?.id)
        .filter((x): x is number => x != null);
      if (loeschen.length) {
        const { error } = await sb.from("vt_grundplan").delete().in("id", loeschen);
        if (error) return error.message;
      }
      const neu = liste
        .filter((x) => x.emp !== null)
        .map((x) => ({ saison_jahr: saison, stand_id: x.feld.stand_id, wochentag: x.feld.wochentag, halbtag: x.feld.halbtag, employee_id: x.emp! }));
      if (neu.length) {
        const { error } = await sb.from("vt_grundplan").upsert(neu, { onConflict: "saison_jahr,stand_id,wochentag,halbtag" });
        if (error) return error.message;
      }
      return null;
    }
    const vortag = new Date(`${ab}T12:00:00Z`);
    vortag.setUTCDate(vortag.getUTCDate() - 1);
    const vorher = new Map(
      grundplanAm(basis, wechsel, saison, vortag.toISOString().slice(0, 10)).map((g) => [planKey(g.stand_id, g.wochentag, g.halbtag), g.employee_id])
    );
    const zuruecknehmen: number[] = [];
    const neu: Omit<VtGrundplanWechsel, "id">[] = [];
    for (const x of liste) {
      const k = planKey(x.feld.stand_id, x.feld.wochentag, x.feld.halbtag);
      if ((vorher.get(k) ?? null) === x.emp) {
        const w = wechselAm.get(k);
        if (w) zuruecknehmen.push(w.id);
      } else neu.push({ saison_jahr: saison, stand_id: x.feld.stand_id, wochentag: x.feld.wochentag, halbtag: x.feld.halbtag, ab_datum: ab, employee_id: x.emp });
    }
    if (zuruecknehmen.length) {
      const { error } = await sb.from("vt_grundplan_wechsel").delete().in("id", zuruecknehmen);
      if (error) return error.message;
    }
    if (neu.length) {
      const { error } = await sb.from("vt_grundplan_wechsel").upsert(neu, { onConflict: "saison_jahr,stand_id,wochentag,halbtag,ab_datum" });
      if (error) return error.message;
    }
    return null;
  }

  // Feld-Modus: bewusst gewählt -> überschreibt, verschiebt die Person von
  // einem anderen Stand her und trägt auch bei "kann nicht" ein (wird rot).
  // Zeilen-Modus (Stammbesetzung): nur passende Felder, nichts verschieben.
  async function eintragen(felder: Feld[], empId: string | null, modus: "feld" | "zeile", ueberschreiben: boolean) {
    setFehler(null);
    setMeldung(null);
    if (empId === null) {
      const err = await felderSetzen(felder.filter((f) => planMap.has(planKey(f.stand_id, f.wochentag, f.halbtag))).map((feld) => ({ feld, emp: null })));
      if (err) setFehler(err);
      await load();
      return;
    }
    const liste: { feld: Feld; emp: string | null }[] = [];
    let anzahl = 0;
    let uebersprungen = 0;
    for (const f of felder) {
      const key = planKey(f.stand_id, f.wochentag, f.halbtag);
      const vorhanden = planMap.get(key);
      if (vorhanden?.employee_id === empId) continue;
      const woanders = personBelegt.get(`${empId}|${f.wochentag}|${f.halbtag}`);
      const anderswo = woanders && woanders.stand_id !== f.stand_id;
      if (modus === "zeile") {
        if ((vorhanden && !ueberschreiben) || anderswo || !offen.has(key) || kann(empId, f.wochentag, f.halbtag) === false) {
          uebersprungen++;
          continue;
        }
      } else if (anderswo) liste.push({ feld: { stand_id: woanders.stand_id, wochentag: woanders.wochentag, halbtag: woanders.halbtag }, emp: null });
      liste.push({ feld: f, emp: empId });
      anzahl++;
    }
    const err = await felderSetzen(liste);
    if (err) setFehler(err);
    if (modus === "zeile")
      setMeldung(
        `${personName(empId)}: ${anzahl} Halbtag${anzahl === 1 ? "" : "e"} eingetragen` +
          (uebersprungen ? `, ${uebersprungen} übersprungen (belegt, kann nicht oder steht dann woanders)` : "")
      );
    await load();
  }

  // Montag in leere Felder Di-Sa übernehmen, wo der Stand offen ist, die
  // Person nicht "kann nicht" gemeldet hat und zur Zeit frei ist.
  async function montagUebernehmen() {
    const belegt = new Set(plan.map((g) => `${g.employee_id}|${g.wochentag}|${g.halbtag}`));
    const liste: { feld: Feld; emp: string | null }[] = [];
    for (const g of plan.filter((x) => x.wochentag === 1))
      for (const tag of [2, 3, 4, 5, 6]) {
        const key = planKey(g.stand_id, tag, g.halbtag);
        const pk = `${g.employee_id}|${tag}|${g.halbtag}`;
        if (!offen.has(key) || planMap.has(key) || belegt.has(pk) || kann(g.employee_id, tag, g.halbtag) === false) continue;
        belegt.add(pk);
        liste.push({ feld: { stand_id: g.stand_id, wochentag: tag, halbtag: g.halbtag }, emp: g.employee_id });
      }
    if (!liste.length) return setFehler("Nichts zu übernehmen - alle passenden Felder Di–Sa sind schon belegt.");
    if (!confirm(`${liste.length} leere Felder (Di–Sa) mit der Montagsbesetzung füllen${ab ? ` (ab ${datumDE(ab)})` : ""}?`)) return;
    const err = await felderSetzen(liste);
    if (err) setFehler(err);
    load();
  }

  // Wechsel am angezeigten Datum für Felder zurücknehmen (wieder wie am Vortag)
  async function wechselZuruecknehmen(felder: Feld[]) {
    const ids = felder.map((f) => wechselAm.get(planKey(f.stand_id, f.wochentag, f.halbtag))?.id).filter((x): x is number => x != null);
    if (!ids.length) return;
    const { error } = await getSupabaseClient().from("vt_grundplan_wechsel").delete().in("id", ids);
    if (error) setFehler(error.message);
    await load();
  }

  // Person scheidet aus: Datum merken und auf Wunsch alle ihre Felder ab dem Tag leeren
  async function ausscheiden(empId: string) {
    const pl = planung.find((x) => x.employee_id === empId);
    if (!pl) return;
    const vorschlag = pl.ausgeschieden_ab ?? ab ?? heute;
    const eingabe = prompt(
      `${personName(empId)} scheidet aus ab (TT.MM.JJJJ) - leer lassen = doch nicht ausgeschieden:`,
      datumDE(vorschlag, true)
    );
    if (eingabe === null) return;
    const t = eingabe.trim();
    let datum: string | null = null;
    if (t) {
      const m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      if (!m) return setFehler("Bitte das Datum als TT.MM.JJJJ eingeben.");
      datum = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      if (Number(m[3]) !== saison) return setFehler(`Das Datum muss in der Saison ${saison} liegen.`);
    }
    const sb = getSupabaseClient();
    const { error } = await sb.from("vt_verkaeufer_saison").update({ ausgeschieden_ab: datum }).eq("id", pl.id);
    if (error) return setFehler(error.message);
    if (datum) {
      // Felder, auf denen die Person ab dem Datum (oder durch spätere Wechsel) steht
      const felder = new Map<string, Feld>();
      for (const g of grundplanAm(basis, wechsel, saison, datum))
        if (g.employee_id === empId) felder.set(planKey(g.stand_id, g.wochentag, g.halbtag), g);
      const spaetere = wechsel.filter((w) => w.employee_id === empId && w.ab_datum > datum!);
      if ((felder.size || spaetere.length) && confirm(`${personName(empId)} steht ab ${datumDE(datum)} noch auf ${felder.size} Halbtag${felder.size === 1 ? "" : "en"}${spaetere.length ? ` (+${spaetere.length} spätere Wechsel)` : ""}. Diese ab ${datumDE(datum)} leeren?`)) {
        const neu = [...felder.values()].map((f) => ({ saison_jahr: saison, stand_id: f.stand_id, wochentag: f.wochentag, halbtag: f.halbtag, ab_datum: datum!, employee_id: null }));
        if (neu.length) {
          const r = await sb.from("vt_grundplan_wechsel").upsert(neu, { onConflict: "saison_jahr,stand_id,wochentag,halbtag,ab_datum" });
          if (r.error) setFehler(r.error.message);
        }
        if (spaetere.length) {
          const r = await sb.from("vt_grundplan_wechsel").update({ employee_id: null }).in("id", spaetere.map((w) => w.id));
          if (r.error) setFehler(r.error.message);
        }
        setAb(datum);
        setMeldung(`${personName(empId)} ab ${datumDE(datum)} ausgeschieden, Felder geleert - jetzt neu besetzen.`);
      } else setMeldung(`${personName(empId)} ab ${datumDE(datum)} ausgeschieden.`);
    } else setMeldung(`${personName(empId)} ist wieder dabei.`);
    await load();
  }

  // --- Auswahl öffnen / bewegen -----------------------------------------------
  function position(el: Element) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, h: r.height };
  }
  function feldOeffnen(el: Element, stand_id: number, wochentag: number, umfang: Umfang) {
    if (!darfPflegen) return;
    setSuche("");
    setMarkiert(0);
    setAuswahl({ art: "feld", stand_id, wochentag, umfang, ...position(el) });
  }
  function zeileOeffnen(el: Element, stand_id: number) {
    if (!darfPflegen) return;
    setSuche("");
    setMarkiert(0);
    setAuswahl({ art: "zeile", stand_id, umfang: "TAG", mitSonntag: false, ueberschreiben: false, ...position(el) });
  }
  // Nach Enter: zum nächsten offenen Feld rechts in derselben Zeile springen
  function naechstesFeld(a: Extract<Auswahl, { art: "feld" }>) {
    const reihe: { tag: number; umfang: VtHalbtag }[] = [];
    for (const t of tage)
      for (const u of ["VM", "NM"] as const) reihe.push({ tag: t.nr, umfang: u });
    const start = reihe.findIndex((r) => r.tag === a.wochentag && (a.umfang === "TAG" ? r.umfang === "NM" : r.umfang === a.umfang));
    for (const r of reihe.slice(start + 1)) {
      const k = planKey(a.stand_id, r.tag, r.umfang);
      if (!offen.has(k) || planMap.has(k)) continue;
      const el =
        document.querySelector(`[data-zelle="${a.stand_id}|${r.tag}|${r.umfang}"]`) ??
        document.querySelector(`[data-zelle="${a.stand_id}|${r.tag}|TAG"]`);
      if (!el) break;
      scrollIgnorierenBis.current = Date.now() + 400;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      // Ganzen Tag weiterplanen, wenn vorher der ganze Tag gewählt war und beide Hälften offen sind
      const beideOffen = offen.has(planKey(a.stand_id, r.tag, "VM")) && offen.has(planKey(a.stand_id, r.tag, "NM"));
      const umfang: Umfang = a.umfang === "TAG" && beideOffen ? "TAG" : r.umfang;
      setSuche("");
      setMarkiert(0);
      setAuswahl({ art: "feld", stand_id: a.stand_id, wochentag: r.tag, umfang, ...position(el) });
      return;
    }
    setAuswahl(null);
  }

  // --- Kandidaten für die Auswahl ---------------------------------------------
  const kandidaten = useMemo(() => {
    if (!auswahl) return [];
    const felder = zielFelder(auswahl).filter((f) => offen.has(planKey(f.stand_id, f.wochentag, f.halbtag)));
    const q = sucheNormal(suche);
    return planungAktiv
      .map((pl) => ({ p: personById.get(pl.employee_id), max: pl.max_halbtage_woche ?? null }))
      .filter((x): x is { p: Person; max: number | null } => !!x.p)
      .filter(({ p }) => !q || sucheNormal(`${p.vorname} ${p.name} ${p.personal_nr}`).includes(q))
      .map(({ p, max }) => {
        let ja = 0;
        let nein = 0;
        let woandersN = 0;
        let passt = 0;
        let woandersStand: number | null = null;
        for (const f of felder) {
          const k = kann(p.id, f.wochentag, f.halbtag);
          if (k === true) ja++;
          if (k === false) nein++;
          const w = personBelegt.get(`${p.id}|${f.wochentag}|${f.halbtag}`);
          const anderswo = !!w && w.stand_id !== f.stand_id;
          if (anderswo) {
            woandersN++;
            woandersStand = w!.stand_id;
          }
          const vorhanden = planMap.get(planKey(f.stand_id, f.wochentag, f.halbtag));
          const frei = !vorhanden || vorhanden.employee_id === p.id || (auswahl.art === "zeile" && auswahl.ueberschreiben);
          if (k !== false && !anderswo && frei) passt++;
        }
        const anz = anzahlJePerson.get(p.id) ?? 0;
        const status: "ja" | "nein" | "?" =
          auswahl.art === "zeile"
            ? passt === 0
              ? "nein"
              : passt === felder.length
                ? "ja"
                : "?"
            : nein > 0
              ? "nein"
              : felder.length > 0 && ja === felder.length
                ? "ja"
                : "?";
        const rang =
          auswahl.art === "zeile"
            ? -passt * 10 + (nein ? 1 : 0)
            : (status === "ja" ? 0 : status === "?" ? 1 : 2) + (woandersN ? 3 : 0) + (max != null && anz >= max ? 1 : 0);
        return { p, max, anz, status, woandersN, woandersStand, passt, gesamt: felder.length, rang };
      })
      .sort((a, b) => a.rang - b.rang || a.p.name.localeCompare(b.p.name, "de"));
  }, [auswahl, suche, planungAktiv, personById, kann, personBelegt, planMap, anzahlJePerson, zielFelder, offen]);

  function waehlen(empId: string, perTastatur: boolean) {
    if (!auswahl) return;
    const a = auswahl;
    const felder = zielFelder(a);
    if (a.art === "zeile") {
      setAuswahl(null);
      eintragen(felder, empId, "zeile", a.ueberschreiben);
      return;
    }
    eintragen(felder, empId, "feld", true);
    if (perTastatur) naechstesFeld(a);
    else setAuswahl(null);
  }
  function leeren() {
    if (!auswahl) return;
    const a = auswahl;
    const felder = zielFelder(a).filter((f) => planMap.has(planKey(f.stand_id, f.wochentag, f.halbtag)));
    if (!felder.length) return setAuswahl(null);
    if (a.art === "zeile" && !confirm(`${felder.length} Einträge bei ${standName(a.stand_id)} entfernen?`)) return;
    setAuswahl(null);
    eintragen(felder, null, a.art, true);
  }

  function tastatur(e: React.KeyboardEvent) {
    if (e.key === "Escape") return setAuswahl(null);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setMarkiert((m) => Math.min(m + 1, kandidaten.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMarkiert((m) => Math.max(m - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const k = kandidaten[markiert];
      if (k) waehlen(k.p.id, true);
    }
  }
  useEffect(() => {
    document.querySelector(`[data-kandidat="${markiert}"]`)?.scrollIntoView({ block: "nearest" });
  }, [markiert]);
  useEffect(() => {
    if (auswahl) sucheRef.current?.focus();
  }, [auswahl]);

  const saisonen = [planungsSaison() - 1, planungsSaison(), planungsSaison() + 1];
  const zaehler = {
    fehler: hinweise.filter((h) => h.art === "fehler").length,
    warnung: hinweise.filter((h) => h.art === "warnung" && !istLuecke(h)).length,
    info: hinweise.filter((h) => h.art === "info").length,
  };
  const prozent = gesamt.soll ? Math.round((gesamt.ist / gesamt.soll) * 100) : 0;
  const tourOptionen = touren.filter((t) => t.tagesart === "MO_SA");

  // --- Drag & Drop -------------------------------------------------------------
  // Person aus der Seitenleiste (oder ein Namens-Chip aus dem Plan) auf ein
  // Feld ziehen = dort einplanen (wie Auswahl am Feld; steht sie zur selben
  // Zeit woanders, wird sie verschoben). Auf den Standnamen ziehen =
  // Stammbesetzung Mo-Sa (nur passende Halbtage).
  const dndAktiv = darfPflegen && auswahl === null;
  function ziehStart(e: React.DragEvent, empId: string) {
    e.dataTransfer.setData(DND_TYP, empId);
    e.dataTransfer.setData("text/plain", personName(empId));
    e.dataTransfer.effectAllowed = "copyMove";
    setZiehe(empId);
  }
  function ziehEnde() {
    setZiehe(null);
    setDropZiel(null);
  }
  function ueber(e: React.DragEvent, ziel: string) {
    if (!ziehe) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (dropZiel !== ziel) setDropZiel(ziel);
  }
  function aufFeld(e: React.DragEvent, standId: number, tag: number, umfang: Umfang) {
    e.preventDefault();
    const empId = e.dataTransfer.getData(DND_TYP) || ziehe;
    ziehEnde();
    if (!empId) return;
    const felder = halbtageVon(umfang)
      .map((h) => ({ stand_id: standId, wochentag: tag, halbtag: h }))
      .filter((f) => {
        const k = planKey(f.stand_id, f.wochentag, f.halbtag);
        return offen.has(k) || planMap.has(k);
      });
    eintragen(felder, empId, "feld", true);
  }
  function aufZeile(e: React.DragEvent, standId: number) {
    e.preventDefault();
    const empId = e.dataTransfer.getData(DND_TYP) || ziehe;
    ziehEnde();
    if (!empId) return;
    const felder: Feld[] = [];
    for (const t of [1, 2, 3, 4, 5, 6])
      for (const h of ["VM", "NM"] as const)
        if (offen.has(planKey(standId, t, h))) felder.push({ stand_id: standId, wochentag: t, halbtag: h });
    eintragen(felder, empId, "zeile", false);
  }

  // --- Stände zwischen Touren verschieben (nur Mo–Sa-Touren) -------------------
  type TourListe = { tourId: number; liste: { stand_id: number; nur_ware: boolean }[] };
  const tourListe = (tourId: number): TourListe => ({
    tourId,
    liste: tourStaende
      .filter((x) => x.tour_id === tourId)
      .sort((a, b) => a.reihenfolge - b.reihenfolge)
      .map((x) => ({ stand_id: x.stand_id, nur_ware: x.nur_ware })),
  });
  const moSaTourVon = (standId: number) =>
    tourStaende.find((x) => x.stand_id === standId && touren.find((t) => t.id === x.tour_id)?.tagesart === "MO_SA")?.tour_id ?? null;

  async function toureSetzen(teile: TourListe[]): Promise<boolean> {
    const [q, z] = teile;
    const { error } = await getSupabaseClient().rpc("vt_touren_umbauen", {
      p_quelle_tour: q?.tourId ?? null,
      p_quelle_staende: q?.liste.map((e) => e.stand_id) ?? null,
      p_quelle_nur_ware: q?.liste.map((e) => e.nur_ware) ?? null,
      p_ziel_tour: z?.tourId ?? null,
      p_ziel_staende: z?.liste.map((e) => e.stand_id) ?? null,
      p_ziel_nur_ware: z?.liste.map((e) => e.nur_ware) ?? null,
    });
    if (error) setFehler(error.message);
    await load();
    return !error;
  }

  // ziel: vor/nach einem Stand oder ans Ende einer Gruppe (Tour bzw. "Ohne Tour")
  async function standVerschieben(standId: number, ziel: { standId: number; unten: boolean } | { gruppe: string }) {
    const quellTour = moSaTourVon(standId);
    let zielTour: number | null;
    let zielStand: number | null = null;
    let unten = true;
    if ("gruppe" in ziel) zielTour = ziel.gruppe === "ohne" ? null : Number(ziel.gruppe.slice(1));
    else {
      if (ziel.standId === standId) return;
      zielTour = moSaTourVon(ziel.standId);
      zielStand = ziel.standId;
      unten = ziel.unten;
    }
    if (quellTour === null && zielTour === null) return;
    const vorher: TourListe[] = [];
    const nachher: TourListe[] = [];
    let eintrag = { stand_id: standId, nur_ware: false };
    if (quellTour !== null) {
      const q = tourListe(quellTour);
      vorher.push(q);
      eintrag = q.liste.find((x) => x.stand_id === standId) ?? eintrag;
      nachher.push({ tourId: quellTour, liste: q.liste.filter((x) => x.stand_id !== standId) });
    }
    if (zielTour !== null) {
      const basis = zielTour === quellTour ? nachher[0] : tourListe(zielTour);
      if (zielTour !== quellTour) vorher.push(tourListe(zielTour));
      const liste = basis.liste.filter((x) => x.stand_id !== standId);
      let pos = liste.length;
      if (zielStand !== null) {
        const i = liste.findIndex((x) => x.stand_id === zielStand);
        if (i >= 0) pos = unten ? i + 1 : i;
      }
      liste.splice(pos, 0, eintrag);
      if (zielTour === quellTour) nachher[0] = { tourId: zielTour, liste };
      else nachher.push({ tourId: zielTour, liste });
    }
    const tourText = (id: number | null) => (id === null ? "Ohne Tour" : `Tour ${touren.find((t) => t.id === id)?.nummer ?? "?"}`);
    const text =
      quellTour === zielTour ? `${standName(standId)}: Reihenfolge in ${tourText(zielTour)} geändert` : `${standName(standId)}: ${tourText(quellTour)} → ${tourText(zielTour)}`;
    setMeldung(null);
    // Quelle immer zuerst (Eindeutigkeit Stand je Tagesart)
    if (await toureSetzen(nachher)) {
      setTourRueckgaengig({ text, teile: vorher });
      setMeldung(text);
    }
  }
  async function tourRueckgaengigMachen() {
    if (!tourRueckgaengig) return;
    // Rückgängig: erst die Tour leeren, die den Stand jetzt hat (= Ziel), dann die alte Quelle
    const teile = [...tourRueckgaengig.teile].reverse();
    setTourRueckgaengig(null);
    setMeldung(null);
    await toureSetzen(teile);
  }
  const standZiehbar = darfPflegen && auswahl === null;
  function standZiehStart(e: React.DragEvent, standId: number) {
    e.dataTransfer.setData(DND_STAND, String(standId));
    e.dataTransfer.setData("text/plain", standName(standId));
    e.dataTransfer.effectAllowed = "move";
    setZieheStand(standId);
  }
  function standZiehEnde() {
    setZieheStand(null);
    setStandZiel(null);
  }
  function standUeber(e: React.DragEvent, standId: number) {
    if (zieheStand === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const unten = e.clientY > r.top + r.height / 2;
    if (!standZiel || !("standId" in standZiel) || standZiel.standId !== standId || standZiel.unten !== unten) setStandZiel({ standId, unten });
  }
  function standAufStand(e: React.DragEvent, standId: number) {
    e.preventDefault();
    const quelle = zieheStand;
    const ziel = standZiel && "standId" in standZiel ? standZiel : { standId, unten: true };
    standZiehEnde();
    if (quelle !== null) standVerschieben(quelle, ziel);
  }

  // Seitenleiste: Verkäufer der Saison mit Auslastung
  const leiste = useMemo(() => {
    const q = sucheNormal(leisteSuche);
    const sichtTage = tage.map((t) => t.nr);
    return planungAktiv
      .map((pl) => ({ p: personById.get(pl.employee_id), max: pl.max_halbtage_woche ?? null }))
      .filter((x): x is { p: Person; max: number | null } => !!x.p)
      .filter(({ p }) => !q || sucheNormal(`${p.vorname} ${p.name} ${p.personal_nr}`).includes(q))
      .filter(({ p }) => !nurFs || hatFuehrerschein(p.id))
      .map(({ p, max }) => {
        let kannN = 0;
        for (const t of sichtTage) for (const h of ["VM", "NM"] as const) if (kann(p.id, t, h) === true) kannN++;
        const anz = anzahlJePerson.get(p.id) ?? 0;
        const ziel = max ?? kannN;
        return { p, max, anz, kannN, ziel, frei: ziel - anz };
      })
      .sort((a, b) =>
        leisteSort === "name" ? a.p.name.localeCompare(b.p.name, "de") : b.frei - a.frei || a.p.name.localeCompare(b.p.name, "de")
      );
  }, [planungAktiv, personById, leisteSuche, nurFs, hatFuehrerschein, kann, anzahlJePerson, leisteSort, tage]);

  // --- Darstellung einer Zelle ------------------------------------------------
  function chip(empId: string) {
    const fs = hatFuehrerschein(empId);
    const gedimmt = markierePerson && markierePerson !== empId;
    return (
      <span
        draggable={dndAktiv}
        onDragStart={(e) => {
          e.stopPropagation();
          ziehStart(e, empId);
        }}
        onDragEnd={ziehEnde}
        className={`inline-flex max-w-[7.5rem] items-center gap-0.5 truncate rounded border px-1.5 py-0.5 text-[11px] font-medium leading-tight ${dndAktiv ? "cursor-grab" : ""} ${
          gedimmt ? "opacity-30" : ""
        } ${markierePerson === empId ? "ring-2 ring-emerald-700" : ""}`}
        style={farbe(empId)}
        title={`${personName(empId)}${telefone.get(empId) ? ` · ${telefone.get(empId)}` : ""}`}
      >
        {fs && fsSymbol(empId, "h-3 w-3")}
        <span className="truncate">{kurzName(empId)}</span>
      </span>
    );
  }
  function leerInhalt(standId: number, tag: number, h: VtHalbtag, nurWare: boolean) {
    // Bei hervorgehobener Person: zeigen, ob sie hier könnte
    if (markierePerson) {
      const k = kann(markierePerson, tag, h);
      const w = personBelegt.get(`${markierePerson}|${tag}|${h}`);
      if (k === true && !w) return <span className="text-emerald-500" title="hervorgehobene Person kann hier und ist frei">✓</span>;
      if (k === false) return <span className="text-beere-300" title="hervorgehobene Person kann nicht">✗</span>;
    }
    return (
      <span className="text-neutral-300" title={nurWare ? "Stand bekommt nur Ware - Verkäufer trotzdem einplanen" : undefined}>
        ·
      </span>
    );
  }

  function tagZellen(s: VtStand, tag: number) {
    const kVM = planKey(s.id, tag, "VM");
    const kNM = planKey(s.id, tag, "NM");
    const vm = planMap.get(kVM);
    const nm = planMap.get(kNM);
    const oVM = offen.has(kVM);
    const oNM = offen.has(kNM);
    const tour = tourVonStandTag(s.id, tag);
    // Fahrer-Stand dieser Tour an diesem Tag -> Feld leicht hervorheben
    const fahrerStand = !!tour && fahrerStandId(tour.staende) === s.id;
    const nurWare = !!tour?.staende.find((x) => x.stand_id === s.id)?.nur_ware;
    const gewaehlt = (u: Umfang) =>
      auswahl?.art === "feld" && auswahl.stand_id === s.id && auswahl.wochentag === tag && (auswahl.umfang === u || (u !== "TAG" && auswahl.umfang === "TAG"));

    const zelle = (u: Umfang, eintrag: VtGrundplan | undefined, istOffen: boolean, keys: string[]) => {
      const probleme = keys.flatMap((k) => problemFelder.get(k) ?? []);
      const istFehler = probleme.some((p) => p.art === "fehler");
      const istWarn = !istFehler && probleme.length > 0;
      const geschlossen = !istOffen && !eintrag;
      const klickbar = darfPflegen && (istOffen || !!eintrag);
      // Leerer Tag mit beiden Hälften offen: Klick/Ablegen plant gleich den ganzen Tag
      const ganzTag = u === "TAG" || (oVM && oNM && !vm && !nm);
      const zielKey = `${s.id}|${tag}|${ganzTag ? "TAG" : u}`;
      const zeit = u !== "TAG" ? zeitVon.get(planKey(s.id, tag, u)) : null;
      const titel = [
        `${s.nummer} ${s.name} · ${WOCHENTAGE.find((w) => w.nr === tag)!.lang} ${u === "TAG" ? "ganzer Tag" : u === "VM" ? "Vormittag" : "Nachmittag"}`,
        zeit ? `${zeit.von.slice(0, 5)}–${zeit.bis.slice(0, 5)}` : geschlossen ? "Stand geschlossen" : "",
        eintrag ? personName(eintrag.employee_id) : "",
        ...probleme.map((p) => p.text),
      ]
        .filter(Boolean)
        .join("\n");
      return (
        <td
          key={`${tag}${u}`}
          colSpan={u === "TAG" ? 2 : 1}
          data-zelle={`${s.id}|${tag}|${u}`}
          onClick={(e) => klickbar && feldOeffnen(e.currentTarget, s.id, tag, ganzTag ? "TAG" : u)}
          onDragOver={klickbar && ziehe ? (e) => ueber(e, zielKey) : undefined}
          onDragLeave={() => dropZiel === zielKey && setDropZiel(null)}
          onDrop={klickbar ? (e) => aufFeld(e, s.id, tag, ganzTag ? "TAG" : u) : undefined}
          title={titel}
          style={geschlossen ? SCHRAFFUR : undefined}
          className={`h-8 min-w-[4.25rem] whitespace-nowrap border-r-0 border-t-0 px-0.5 py-0.5 text-center align-middle ${u === "NM" ? "border-l-0" : ""} ${istFehler ? "bg-beere-50 ring-1 ring-inset ring-beere-300" : istWarn ? "bg-amber-50" : geschlossen ? "bg-neutral-50" : fahrerStand ? "bg-violet-50" : "bg-white"} ${
            klickbar ? "cursor-pointer hover:bg-emerald-50/60" : ""
          } ${gewaehlt(u) ? "!bg-amber-100 ring-2 ring-inset ring-amber-500" : ""} ${
            ziehe && (dropZiel === zielKey || dropZiel === `${s.id}|${tag}|TAG`) ? "!bg-emerald-100 ring-2 ring-inset ring-emerald-500" : ""
          }`}
        >
          {eintrag ? chip(eintrag.employee_id) : istOffen ? leerInhalt(s.id, tag, u === "TAG" ? "VM" : u, nurWare) : null}
          {(() => {
            const wa = keys.map((k) => wechselAktiv.get(k)).find(Boolean);
            const sp = keys.map((k) => spaeter.get(k)).filter((x): x is VtGrundplanWechsel => !!x).sort((a, b) => a.ab_datum.localeCompare(b.ab_datum))[0];
            if (!wa && !sp) return null;
            return (
              <div className="text-[9px] leading-none text-violet-700">
                {wa && <span title={`seit ${datumDE(wa.ab_datum, true)} so besetzt (Wechsel)`}>ab {datumDE(wa.ab_datum)}</span>}
                {wa && sp && " "}
                {sp && (
                  <span title={`ab ${datumDE(sp.ab_datum, true)}: ${sp.employee_id ? personName(sp.employee_id) : "unbesetzt"}`}>→ {datumDE(sp.ab_datum)}</span>
                )}
              </div>
            );
          })()}
        </td>
      );
    };

    if (vm && nm && vm.employee_id === nm.employee_id) return [zelle("TAG", vm, true, [kVM, kNM])];
    return [zelle("VM", vm, oVM, [kVM]), zelle("NM", nm, oNM, [kNM])];
  }

  const aktTitel = (() => {
    if (!auswahl) return null;
    const st = standName(auswahl.stand_id);
    if (auswahl.art === "zeile") return `${st} · Stammbesetzung`;
    return `${st} · ${WOCHENTAGE.find((w) => w.nr === auswahl.wochentag)!.lang}`;
  })();
  const popStil = (() => {
    if (!auswahl || typeof window === "undefined") return {};
    const left = Math.max(8, Math.min(auswahl.x, window.innerWidth - POP_BREITE - 8));
    const unten = auswahl.y + auswahl.h + 4;
    const top = unten + POP_HOEHE > window.innerHeight ? Math.max(8, auswahl.y - POP_HOEHE - 4) : unten;
    return { left, top, width: POP_BREITE, maxHeight: POP_HOEHE };
  })();
  const felderDerAuswahl = auswahl ? zielFelder(auswahl) : [];
  const belegteDerAuswahl = felderDerAuswahl.filter((f) => planMap.has(planKey(f.stand_id, f.wochentag, f.halbtag))).length;

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={CalendarRange}
        titel={`Grundplan ${saison}`}
        beschreibung={`Wer steht wann an welchem Stand. Änderungen gelten ab dem gewählten Datum, frühere Tage bleiben, wie sie waren.${
          darfPflegen ? " Feld anklicken = einen Tag planen, Personen-Symbol am Stand = ganze Woche auf einmal, Standname anklicken = Öffnungszeiten und Saison." : ""
        }`}
        aktionen={
          <>
            <select
              value={saison}
              onChange={(e) => {
                setLoading(true);
                setAbGesetzt(false);
                setSaison(Number(e.target.value));
              }}
              className="print:hidden"
            >
              {saisonen.map((s) => (
                <option key={s} value={s}>
                  Saison {s}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-sm print:hidden" title="Welcher Stand des Plans gezeigt und bearbeitet wird. Leer = ab Saisonbeginn.">
              gültig ab
              <input
                type="date"
                value={ab ?? ""}
                min={`${saison}-01-01`}
                max={`${saison}-12-31`}
                onChange={(e) => {
                  setAbGesetzt(true);
                  setAb(e.target.value && e.target.value.startsWith(String(saison)) ? e.target.value : null);
                }}
                className="w-36"
              />
            </label>
            {(wechselDaten.length > 0 || ab !== null) && (
              <select
                className="print:hidden"
                value=""
                onChange={(e) => {
                  setAbGesetzt(true);
                  setAb(e.target.value === "-" ? null : e.target.value);
                }}
                title="Zu einem Datum springen"
              >
                <option value="">springen …</option>
                <option value="-">Saisonbeginn</option>
                {Number(heute.slice(0, 4)) === saison && <option value={heute}>heute</option>}
                {wechselDaten.map((d) => (
                  <option key={d} value={d}>
                    Wechsel ab {datumDE(d, true)}
                  </option>
                ))}
              </select>
            )}
            {darfPflegen && (
              <button className="btn-secondary print:hidden" onClick={montagUebernehmen} title="Leere Felder Di–Sa mit der Montagsbesetzung füllen">
                Montag → Di–Sa
              </button>
            )}
            <button className="btn-secondary print:hidden" onClick={() => window.print()}>
              <Printer className="mr-1 inline h-4 w-4" />
              Drucken
            </button>
          </>
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {!loading && (
        <p className={`text-sm ${ab === null && saisonLaeuft ? "font-medium text-amber-700" : "text-neutral-600"}`}>
          {ab === null
            ? saisonLaeuft
              ? "⚠ Plan ab Saisonbeginn: Änderungen gelten auch für schon vergangene Tage. Für Wechsel während der Saison oben ein Datum wählen."
              : `Plan ab Saisonbeginn ${saison}.`
            : `Plan gültig ab ${datumDE(ab, true)}: Änderungen gelten ab diesem Tag bis zum nächsten Wechsel, frühere Tage bleiben unverändert.`}
          {spaeter.size > 0 && <span className="text-neutral-500"> · {spaeter.size} Feld{spaeter.size === 1 ? "" : "er"} ändern sich später (→ Datum im Feld).</span>}
        </p>
      )}
      {meldung && (
        <p className="flex items-center gap-2 text-sm text-emerald-700 print:hidden">
          {meldung}
          {tourRueckgaengig && meldung === tourRueckgaengig.text && (
            <button className="btn-secondary px-2 py-0.5 text-xs" onClick={tourRueckgaengigMachen}>
              Rückgängig
            </button>
          )}
        </p>
      )}

      {!loading && planung.length === 0 && (
        <p className="text-sm text-amber-700 print:hidden">
          Für {saison} ist noch kein Verkäufer in der Planung - erst unter „Verfügbarkeit“ Verkäufer übernehmen.
        </p>
      )}

      {/* Stand der Planung */}
      <div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
        <div className="flex min-w-64 items-center gap-2">
          <div className="h-2 w-40 overflow-hidden rounded-full bg-neutral-200">
            <div className="h-full bg-emerald-600" style={{ width: `${prozent}%` }} />
          </div>
          <span>
            <b>{gesamt.ist.toLocaleString("de-DE")}</b> von {gesamt.soll.toLocaleString("de-DE")} Halbtagen besetzt ({prozent} %){zeigeSonntag ? "" : " · Mo–Sa"}
          </span>
        </div>
        <button
          className={zaehler.fehler ? "badge-danger" : "badge-ok"}
          onClick={() => zaehler.fehler && setNurKonflikte((x) => !x)}
          title={zaehler.fehler ? "nur Stände mit Konflikten zeigen" : undefined}
        >
          {zaehler.fehler} Konflikte
        </button>
        {zaehler.warnung > 0 && <span className="badge-warn">{zaehler.warnung} Hinweise</span>}
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={zeigeListe} onChange={(e) => setZeigeListe(e.target.checked)} />
          Konflikte als Liste
        </label>
      </div>
      {zeigeListe && (
        <ul className="max-h-64 overflow-y-auto rounded border border-linie bg-white p-2 text-sm print:hidden">
          {hinweise
            .filter((h) => !istLuecke(h))
            .sort((a, b) => ["fehler", "warnung", "info"].indexOf(a.art) - ["fehler", "warnung", "info"].indexOf(b.art))
            .map((h, i) => (
              <li key={i} className={h.art === "fehler" ? "text-beere-700" : h.art === "warnung" ? "text-amber-700" : "text-neutral-500"}>
                {h.art === "fehler" ? "✗" : h.art === "warnung" ? "⚠" : "ℹ"} {h.text}
              </li>
            ))}
          {hinweise.every(istLuecke) && <li className="text-neutral-500">Keine Konflikte oder Hinweise.</li>}
        </ul>
      )}

      {/* Filter */}
      <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
        <input placeholder="Stand suchen …" value={standSuche} onChange={(e) => setStandSuche(e.target.value)} className="w-44" />
        <select value={tourFilter} onChange={(e) => setTourFilter(e.target.value)}>
          <option value="alle">Alle Touren</option>
          {tourOptionen.map((t) => (
            <option key={t.id} value={String(t.id)}>
              {(() => {
                const mit = tourenMit.find((x) => x.id === t.id);
                const fs = mit ? fahrerStandId(mit.staende) : null;
                return tourTitel(t, fs != null ? standById.get(fs)?.name : null);
              })()}
            </option>
          ))}
          <option value="ohne">Ohne Tour</option>
        </select>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={nurLuecken} onChange={(e) => setNurLuecken(e.target.checked)} />
          nur mit Lücken
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={nurKonflikte} onChange={(e) => setNurKonflikte(e.target.checked)} />
          nur mit Konflikten
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={toureninfo} onChange={(e) => toureninfoUmschalten(e.target.checked)} />
          Toureninfo ein/aus
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={zeigeSonntag} onChange={(e) => sonntagUmschalten(e.target.checked)} />
          Sonntag zeigen{sonntagOffen ? ` (${sonntagOffen} Stände offen)` : ""}
        </label>
        <select value={markierePerson} onChange={(e) => setMarkierePerson(e.target.value)} className="ml-auto max-w-64">
          <option value="">Person hervorheben …</option>
          {planung
            .map((pl) => ({ p: personById.get(pl.employee_id), max: pl.max_halbtage_woche }))
            .filter((x): x is { p: Person; max: number | null } => !!x.p)
            .sort((a, b) => a.p.name.localeCompare(b.p.name, "de"))
            .map(({ p, max }) => (
              <option key={p.id} value={p.id}>
                {p.name}, {p.vorname} ({anzahlJePerson.get(p.id) ?? 0}
                {max != null ? `/${max}` : ""} Halbtage)
              </option>
            ))}
        </select>
      </div>

      {!loading && staende.length === 0 ? (
        <EmptyState icon={CalendarRange} text="Noch keine Stände angelegt." />
      ) : (
        <div className="flex flex-col gap-3 xl:flex-row xl:items-start">
        <div
          className="max-h-[calc(100vh-15rem)] min-w-0 flex-1 overflow-auto rounded border border-linie print:max-h-none print:overflow-visible"
          onScroll={() => auswahl && Date.now() > scrollIgnorierenBis.current && setAuswahl(null)}
        >
          <table className="w-auto min-w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 min-w-56 border-x-0 border-t-0 bg-emerald-50 text-sm">Stand</th>
                {tage.map((t) => (
                  <th key={t.nr} colSpan={2} className="sticky top-0 z-20 border-r-0 border-t-0 bg-emerald-50 p-0 text-center">
                    <div className="pt-1 text-sm">{t.kurz}</div>
                    <div className="grid grid-cols-2 pb-0.5 text-[10px] font-normal text-neutral-500">
                      <span>VM</span>
                      <span>NM</span>
                    </div>
                  </th>
                ))}
                <th className="sticky top-0 z-20 border-r-0 border-t-0 bg-emerald-50 px-1 text-center text-[11px] font-normal text-neutral-600">besetzt</th>
              </tr>
            </thead>
            <tbody>
              {gruppen.map((g) => {
                const eingeklappt = zu.has(g.key);
                const sum = summe(g.alle);
                const ri = tourRouteInfo(g.tourId);
                return (
                  <Fragment key={g.key}>
                    <tr
                      onDragOver={
                        standZiehbar && zieheStand !== null
                          ? (e) => {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "move";
                              if (!standZiel || !("gruppe" in standZiel) || standZiel.gruppe !== g.key) setStandZiel({ gruppe: g.key });
                            }
                          : undefined
                      }
                      onDrop={
                        standZiehbar
                          ? (e) => {
                              e.preventDefault();
                              const q = zieheStand;
                              standZiehEnde();
                              if (q !== null) standVerschieben(q, { gruppe: g.key });
                            }
                          : undefined
                      }
                    >
                      <td
                        className={`sticky left-0 z-10 border-x-0 border-b border-t-0 py-1.5 ${
                          zieheStand !== null && standZiel && "gruppe" in standZiel && standZiel.gruppe === g.key ? "bg-emerald-100" : "bg-sand"
                        }`}
                        title={standZiehbar ? "Stand hierher ziehen = ans Ende dieser Tour" : undefined}
                      >
                        <button
                          className="flex w-full items-center gap-1 text-left text-sm font-semibold text-emerald-900"
                          onClick={() =>
                            setZu((alt) => {
                              const n = new Set(alt);
                              if (n.has(g.key)) n.delete(g.key);
                              else n.add(g.key);
                              return n;
                            })
                          }
                        >
                          {eingeklappt ? <ChevronRight className="h-4 w-4 print:hidden" /> : <ChevronDown className="h-4 w-4 print:hidden" />}
                          {g.titel}
                          {toureninfo && ri?.abfahrt && <span className="ml-1 font-bold tabular-nums text-red-600">{zeitKurz(ri.abfahrt)}</span>}
                          <span className="ml-auto text-xs font-normal text-neutral-500">{g.alle.length} Stände</span>
                        </button>
                      </td>
                      <td colSpan={tage.length * 2} className="border-x-0 border-b border-t-0 bg-sand px-2 text-xs text-neutral-600">
                        {!toureninfo ? null : ri?.route ? (
                          <span className="whitespace-nowrap">
                            Strecke Hof → Fahrer-Stand: <b>{kmText(ri.route.meter)}</b> · <b>{minutenText(ri.route.sekunden)}</b> Fahrzeit
                            {ri.ankunftLetzter && <> · Ankunft letzter Halt {zeitKurz(ri.ankunftLetzter)}</>}
                            {ri.zuSpaet.length > 0 && (
                              <span
                                className="ml-2 font-semibold text-amber-700"
                                title="Fahrzeit laut Straßenroute + Ausladezeit je Halt"
                              >
                                ⚠ nach Öffnung an: {ri.zuSpaet.map((h) => staende.find((x) => x.id === h.stand_id)?.name ?? "?").join(", ")}
                              </span>
                            )}
                          </span>
                        ) : ri && ri.ohnePos > 0 ? (
                          <span className="text-neutral-400">Route: {ri.ohnePos} Stand ohne Position auf der Karte</span>
                        ) : null}
                      </td>
                      <td className="border-r-0 border-t-0 bg-sand text-center text-[11px] text-neutral-600">
                        {sum.ist}/{sum.soll}
                      </td>
                    </tr>
                    {!eingeklappt &&
                      g.staende.map((s) => {
                        const soTour = sonntagsTour.get(s.id);
                        const f = fortschritt.get(s.id) ?? { soll: 0, ist: 0, konflikt: false };
                        const voll = f.soll > 0 && f.ist >= f.soll;
                        const fahrerMoSa = istFahrerStandMoSa(s.id);
                        return (
                          <tr key={s.id} className={`group ${s.aktiv ? "" : "opacity-50"} ${zieheStand === s.id ? "opacity-40" : ""}`}>
                            <td
                              className={`sticky left-0 z-10 whitespace-nowrap border-x-0 border-b border-t-0 py-0.5 text-sm group-hover:bg-neutral-50 ${
                                ziehe && dropZiel === `zeile|${s.id}` ? "bg-emerald-100 ring-2 ring-inset ring-emerald-500" : fahrerMoSa ? "bg-violet-50" : "bg-white"
                              } ${
                                zieheStand !== null && standZiel && "standId" in standZiel && standZiel.standId === s.id
                                  ? standZiel.unten
                                    ? "shadow-[inset_0_-3px_0_0_#059669]"
                                    : "shadow-[inset_0_3px_0_0_#059669]"
                                  : ""
                              }`}
                              onDragOver={
                                zieheStand !== null && standZiehbar
                                  ? (e) => standUeber(e, s.id)
                                  : dndAktiv && ziehe
                                    ? (e) => ueber(e, `zeile|${s.id}`)
                                    : undefined
                              }
                              onDragLeave={() => dropZiel === `zeile|${s.id}` && setDropZiel(null)}
                              onDrop={(e) => {
                                if (zieheStand !== null && standZiehbar) standAufStand(e, s.id);
                                else if (dndAktiv) aufZeile(e, s.id);
                              }}
                              title={dndAktiv ? "Person hierher ziehen = Stammbesetzung Mo–Sa · Stand am Griff ziehen = in andere Tour / andere Reihenfolge" : undefined}
                            >
                              <div className="flex items-center gap-1.5">
                                {standZiehbar && (
                                  <span
                                    draggable
                                    onDragStart={(e) => standZiehStart(e, s.id)}
                                    onDragEnd={standZiehEnde}
                                    className="cursor-grab text-neutral-300 hover:text-neutral-600 print:hidden"
                                    title="Stand ziehen: in eine andere Tour oder an eine andere Stelle"
                                  >
                                    <GripVertical className="h-4 w-4" />
                                  </span>
                                )}
                                <span className="w-7 text-right text-xs tabular-nums text-neutral-400">{s.nummer}</span>
                                {darfPflegen ? (
                                  <button
                                    className={`truncate text-left hover:text-emerald-700 hover:underline ${fahrerMoSa ? "font-semibold" : ""}`}
                                    onClick={() => setStandDialog(s.id)}
                                    title="Öffnungszeiten und Saison (geöffnet ab/bis) bearbeiten"
                                  >
                                    {s.name}
                                  </button>
                                ) : (
                                  <span className={`truncate ${fahrerMoSa ? "font-semibold" : ""}`}>{s.name}</span>
                                )}
                                {toureninfo &&
                                  (() => {
                                    const an = standAnkunft.get(s.id);
                                    const oe = fruehesteOeffnung(zeiten, s.id, "MO_SA");
                                    if (!an && !oe) return null;
                                    const spaet = !!(an && oe && an > oe);
                                    return (
                                      <span
                                        className={`text-[11px] tabular-nums ${spaet ? "font-semibold text-amber-700" : "text-neutral-500"}`}
                                        title={`${an ? `Ankunft laut Straßenroute (Abfahrt + Fahrzeit + Ausladezeit der vorherigen Halte)` : ""}${an && oe ? ", " : ""}${oe ? "früheste Öffnung Mo–Sa laut Stammdaten" : ""}`}
                                      >
                                        {an && `an ${zeitKurz(an)}`}
                                        {an && oe && " · "}
                                        {oe && `öffnet ${zeitKurz(oe)}`}
                                        {spaet && " ⚠"}
                                      </span>
                                    );
                                  })()}
                                {fahrerMoSa && (
                                  <span title="Fahrer-Stand: wer hier steht, fährt das Auto der Tour (Führerschein nötig, den ganzen Tag)">
                                    <Car className="h-4 w-4 text-violet-700" />
                                  </span>
                                )}
                                {saisonText(standSaison, s.id, saison) && (
                                  <span className="text-[11px] text-amber-700" title="Eröffnung / Schluss in dieser Saison (Ständeliste → Bearbeiten)">
                                    {saisonText(standSaison, s.id, saison)}
                                  </span>
                                )}
                                {nurWareStaende.has(s.id) && (
                                  <span className="rounded bg-sand-200 px-1 text-[10px] text-neutral-600" title="Stand bekommt nur Ware, der Verkäufer fährt nicht mit - trotzdem einplanen">
                                    nur Ware
                                  </span>
                                )}
                                {zeigeSonntag && soTour && (
                                  <span className="text-[11px] text-neutral-500">
                                    So: T{soTour.nummer}
                                    {istFahrerStandSo(s.id) && <Car className="ml-0.5 inline h-3 w-3 text-violet-700" />}
                                  </span>
                                )}
                                {zeigeSonntag && !soTour && offen.has(planKey(s.id, 7, "VM")) && (
                                  <span className="text-[11px] text-amber-700" title="Sonntags offen, aber in keiner Sonntagstour">
                                    So: keine Tour
                                  </span>
                                )}
                                {darfPflegen && (
                                  <button
                                    className="ml-auto rounded p-0.5 text-emerald-700 opacity-40 hover:bg-emerald-50 group-hover:opacity-100 print:hidden"
                                    title="Stammbesetzung: eine Person für die ganze Woche eintragen"
                                    onClick={(e) => zeileOeffnen(e.currentTarget, s.id)}
                                  >
                                    <UserPlus className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                            {tage.flatMap((t) => tagZellen(s, t.nr))}
                            <td
                              className={`whitespace-nowrap border-r-0 border-t-0 px-1 text-center text-[11px] tabular-nums ${
                                f.konflikt ? "text-beere-700" : voll ? "text-emerald-700" : f.ist > 0 ? "text-amber-700" : "text-neutral-400"
                              }`}
                            >
                              {f.soll ? `${f.ist}/${f.soll}` : "–"}
                              {voll && !f.konflikt && " ✓"}
                            </td>
                          </tr>
                        );
                      })}
                  </Fragment>
                );
              })}
              {gruppen.length === 0 && !loading && (
                <tr>
                  <td colSpan={tage.length * 2 + 2} className="py-6 text-center text-sm text-neutral-500">
                    Kein Stand passt zum Filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {zeigeLeiste ? (
          <aside className="flex max-h-[calc(100vh-15rem)] w-full shrink-0 flex-col gap-2 rounded border border-linie bg-white p-2 print:hidden xl:w-72">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-emerald-900">Verkäufer {saison}</span>
              <button className="rounded p-1 hover:bg-neutral-100" onClick={() => leisteUmschalten(false)} title="Liste ausblenden">
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
            <input placeholder="Name suchen …" value={leisteSuche} onChange={(e) => setLeisteSuche(e.target.value)} />
            <div className="flex items-center gap-2 text-xs">
              <select value={leisteSort} onChange={(e) => setLeisteSort(e.target.value as "frei" | "name")} className="py-0.5 text-xs">
                <option value="frei">noch frei zuerst</option>
                <option value="name">nach Name</option>
              </select>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={nurFs} onChange={(e) => setNurFs(e.target.checked)} />
                <Car className="h-3 w-3" /> Führerschein
              </label>
            </div>
            {darfPflegen && (
              <p className="text-[11px] leading-snug text-neutral-500">
                Auf ein Feld ziehen = dort einplanen, auf den Standnamen = ganze Woche. Klick = im Plan hervorheben.
              </p>
            )}
            <div className="-mx-1 flex-1 overflow-y-auto">
              {leiste.map(({ p, max, anz, kannN, ziel }) => {
                const voll = ziel > 0 && anz >= ziel;
                const aktiv = markierePerson === p.id;
                return (
                  <div
                    key={p.id}
                    draggable={dndAktiv}
                    onDragStart={(e) => ziehStart(e, p.id)}
                    onDragEnd={ziehEnde}
                    onClick={() => setMarkierePerson(aktiv ? "" : p.id)}
                    className={`group/p flex cursor-pointer items-start gap-1.5 rounded px-1 py-1 text-xs hover:bg-neutral-50 ${aktiv ? "bg-emerald-50 ring-1 ring-emerald-500" : ""} ${
                      ziehe === p.id ? "opacity-50" : ""
                    }`}
                    title={`${p.vorname} ${p.name} · ${anz} Halbtage verplant${max != null ? `, höchstens ${max}` : ""} · kann laut Verfügbarkeit ${kannN} Halbtage`}
                  >
                    {dndAktiv && <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-grab text-neutral-300 group-hover/p:text-neutral-500" />}
                    <span className="mt-0.5 h-3 w-3 shrink-0 rounded-sm border" style={farbe(p.id)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-medium">
                          {p.name}, {p.vorname}
                        </span>
                        {p.springer && (
                          <span className="shrink-0 rounded bg-sand-200 px-1 text-[10px] text-neutral-600" title="Springer aus der Landwirtschaft">
                            Springer
                          </span>
                        )}
                        {fsSymbol(p.id, "h-3 w-3 text-neutral-500")}
                        {telefone.get(p.id) && (
                          <a
                            href={`tel:${telefone.get(p.id)!.replace(/[^0-9+]/g, "")}`}
                            onClick={(e) => e.stopPropagation()}
                            className="shrink-0 text-neutral-400 hover:text-emerald-700"
                            title={`privat: ${telefone.get(p.id)}`}
                          >
                            <Phone className="h-3 w-3" />
                          </a>
                        )}
                        {darfPflegen && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              ausscheiden(p.id);
                            }}
                            className="hidden shrink-0 text-neutral-400 hover:text-beere-700 group-hover/p:inline"
                            title="Scheidet aus ab …"
                          >
                            <UserMinus className="h-3 w-3" />
                          </button>
                        )}
                        <span
                          className={`ml-auto shrink-0 tabular-nums ${
                            max != null && anz > max ? "font-semibold text-beere-700" : voll ? "text-emerald-700" : anz > 0 ? "text-neutral-700" : "text-neutral-400"
                          }`}
                        >
                          {anz}/{ziel || "–"}
                        </span>
                      </div>
                      {/* Woche im Kleinen: Farbe = verplant, grün = kann, rot = kann nicht, grau = unbekannt */}
                      <div className="mt-0.5 flex gap-[3px]">
                        {tage.map((t) => (
                          <div key={t.nr} className="flex gap-px" title={t.lang}>
                            {(["VM", "NM"] as const).map((h) => {
                              const b = personBelegt.get(`${p.id}|${t.nr}|${h}`);
                              const k = kann(p.id, t.nr, h);
                              return (
                                <span
                                  key={h}
                                  className={`h-2 w-1.5 rounded-[1px] ${b ? "" : k === true ? "bg-emerald-300" : k === false ? "bg-beere-200" : "bg-neutral-200"}`}
                                  style={b ? { background: farbe(p.id).borderColor } : undefined}
                                  title={`${t.kurz} ${h}: ${b ? standName(b.stand_id) : k === true ? "kann" : k === false ? "kann nicht" : "unbekannt"}`}
                                />
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
              {leiste.length === 0 && <div className="px-1 py-2 text-sm text-neutral-500">Niemand gefunden.</div>}
              {ausgeschiedene.length > 0 && (
                <div className="mt-2 border-t border-linie px-1 pt-1 text-[11px] text-neutral-500">
                  <div className="font-medium">Ausgeschieden</div>
                  {ausgeschiedene.map(({ pl, p }) => (
                    <div key={pl.id} className="flex items-center gap-1">
                      <span className="truncate">
                        {p!.name}, {p!.vorname}
                      </span>
                      <span className="ml-auto shrink-0">ab {datumDE(pl.ausgeschieden_ab!)}</span>
                      {darfPflegen && (
                        <button className="shrink-0 underline hover:text-emerald-700" onClick={() => ausscheiden(pl.employee_id)}>
                          ändern
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[10px] leading-snug text-neutral-500">
              Kästchen je Halbtag: kräftig = verplant, grün = kann, rot = kann nicht, grau = unbekannt. Zahl = verplant / höchstens (sonst: kann).
            </p>
          </aside>
        ) : (
          <button className="btn-secondary self-start print:hidden" onClick={() => leisteUmschalten(true)} title="Verkäufer-Liste einblenden">
            <PanelRightOpen className="mr-1 inline h-4 w-4" />
            Verkäufer
          </button>
        )}
        </div>
      )}
      <p className="text-xs text-neutral-500">
        <span className="rounded border px-1" style={farbeGeschlecht("F")}>gelb</span> = Frau,{" "}
        <span className="rounded border px-1" style={farbeGeschlecht("M")}>blau</span> = Mann.{" "}
        <Car className="inline h-3 w-3" /> am Namen = hat Führerschein. Lila Zeile mit <Car className="inline h-3 w-3 text-violet-700" /> =
        Fahrer-Stand (letzter mitfahrender Stand der Tour: wer dort steht, fährt das Auto, den ganzen Tag). Steht eine Person vormittags und
        nachmittags am selben Stand, ist es ein Feld. · = offen, noch niemand eingeplant. Schraffiert = Stand geschlossen. Rot = Konflikt, gelb
        hinterlegt = Hinweis. Stand am Griff <GripVertical className="inline h-3 w-3" /> ziehen = in eine andere Tour oder an eine andere Stelle
        (auf eine Tour-Überschrift = ans Ende). Sonntags gelten die Sonntagstouren.
      </p>

      {/* Auswahl-Fenster direkt am Feld */}
      {auswahl && darfPflegen && (
        <>
          <div className="fixed inset-0 z-40 print:hidden" onClick={() => setAuswahl(null)} />
          <div
            className="fixed z-50 flex flex-col gap-2 overflow-hidden rounded-lg border border-linie bg-white p-3 shadow-xl print:hidden"
            style={popStil}
            onKeyDown={tastatur}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-semibold leading-tight">{aktTitel}</div>
              <button className="rounded p-0.5 hover:bg-neutral-100" onClick={() => setAuswahl(null)} title="schließen (Esc)">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Umfang */}
            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(["TAG", "VM", "NM"] as Umfang[])
                .filter((u) => {
                  if (auswahl.art === "zeile" || u === "TAG") return true;
                  const k = planKey(auswahl.stand_id, auswahl.wochentag, u);
                  return offen.has(k) || planMap.has(k);
                })
                .map((u) => (
                  <button
                    key={u}
                    className={`rounded border px-2 py-0.5 ${auswahl.umfang === u ? "border-emerald-600 bg-emerald-50 font-medium" : "border-linie hover:bg-neutral-50"}`}
                    onClick={() => {
                      setAuswahl({ ...auswahl, umfang: u });
                      sucheRef.current?.focus();
                    }}
                  >
                    {u === "TAG" ? "ganzer Tag" : u === "VM" ? "Vormittag" : "Nachmittag"}
                  </button>
                ))}
              {auswahl.art === "feld" &&
                (() => {
                  const z = halbtageVon(auswahl.umfang)
                    .map((h) => zeitVon.get(planKey(auswahl.stand_id, auswahl.wochentag, h)))
                    .filter(Boolean);
                  return z.length ? (
                    <span className="ml-1 text-neutral-500">
                      {z[0]!.von.slice(0, 5)}–{z[z.length - 1]!.bis.slice(0, 5)}
                    </span>
                  ) : (
                    <span className="ml-1 text-amber-700">Stand geschlossen</span>
                  );
                })()}
            </div>
            {auswahl.art === "zeile" && (
              <div className="flex flex-wrap gap-3 text-xs">
                {offen.has(planKey(auswahl.stand_id, 7, "VM")) || offen.has(planKey(auswahl.stand_id, 7, "NM")) ? (
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={auswahl.mitSonntag} onChange={(e) => setAuswahl({ ...auswahl, mitSonntag: e.target.checked })} />
                    mit Sonntag
                  </label>
                ) : null}
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={auswahl.ueberschreiben}
                    onChange={(e) => setAuswahl({ ...auswahl, ueberschreiben: e.target.checked })}
                  />
                  belegte Felder überschreiben
                </label>
                <span className="text-neutral-500">Mo–Sa, nur Halbtage, an denen die Person kann und frei ist.</span>
              </div>
            )}

            <input ref={sucheRef} placeholder="Name tippen … (↑↓ Enter)" value={suche} onChange={(e) => { setSuche(e.target.value); setMarkiert(0); }} />

            <div className="-mx-1 flex-1 overflow-y-auto">
              {kandidaten.map(({ p, max, anz, status, woandersN, woandersStand, passt, gesamt: g }, i) => {
                const aktuell = auswahl.art === "feld" && felderDerAuswahl.some((f) => planMap.get(planKey(f.stand_id, f.wochentag, f.halbtag))?.employee_id === p.id);
                return (
                  <button
                    key={p.id}
                    data-kandidat={i}
                    onMouseEnter={() => setMarkiert(i)}
                    onClick={() => waehlen(p.id, false)}
                    className={`flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs ${i === markiert ? "bg-emerald-50" : ""} ${
                      status === "nein" ? "text-beere-700" : ""
                    }`}
                  >
                    <span className="h-3 w-3 shrink-0 rounded-sm border" style={farbe(p.id)} />
                    <span className="w-3 shrink-0 text-center">{status === "ja" ? "✓" : status === "nein" ? "✗" : auswahl.art === "zeile" ? "◐" : "?"}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`font-medium ${aktuell ? "underline" : ""}`}>
                        {p.vorname} {p.name}
                      </span>
                      <span className="ml-1 inline-flex align-middle">{fsSymbol(p.id, "h-3 w-3 text-neutral-500")}</span>
                      <span className="block truncate text-neutral-500">
                        {auswahl.art === "zeile" ? `passt ${passt}/${g} · ` : ""}
                        {anz}
                        {max != null ? `/${max}` : ""} Halbtage
                        {auswahl.art === "feld" && woandersN > 0 && woandersStand != null && ` · steht bei ${standName(woandersStand)} → wird verschoben`}
                      </span>
                    </span>
                  </button>
                );
              })}
              {kandidaten.length === 0 && <div className="px-1 py-2 text-sm text-neutral-500">Niemand gefunden.</div>}
            </div>

            <div className="flex flex-wrap gap-2">
              {belegteDerAuswahl > 0 && (
                <button className="btn-secondary self-start text-xs" onClick={leeren}>
                  {auswahl.art === "zeile" ? `Zeile leeren (${belegteDerAuswahl})` : "Feld leeren"}
                  {ab ? ` ab ${datumDE(ab)}` : ""}
                </button>
              )}
              {ab !== null && felderDerAuswahl.some((f) => wechselAm.has(planKey(f.stand_id, f.wochentag, f.halbtag))) && (
                <button
                  className="btn-secondary self-start text-xs"
                  title="Wieder so wie am Tag davor"
                  onClick={() => {
                    const f = felderDerAuswahl;
                    setAuswahl(null);
                    wechselZuruecknehmen(f);
                  }}
                >
                  Wechsel ab {datumDE(ab)} zurücknehmen
                </button>
              )}
            </div>
            {ab !== null && <p className="text-[11px] text-neutral-500">Gilt ab {datumDE(ab, true)} bis zum nächsten Wechsel.</p>}
          </div>
        </>
      )}
      {standDialog !== null && standById.get(standDialog) && (
        <StandZeitenDialog
          stand={standById.get(standDialog)!}
          zeiten={zeiten}
          standSaison={standSaison.find((x) => x.stand_id === standDialog)}
          saison={saison}
          onSchliessen={() => setStandDialog(null)}
          onGespeichert={() => {
            setStandDialog(null);
            load();
          }}
        />
      )}
    </div>
  );
}
