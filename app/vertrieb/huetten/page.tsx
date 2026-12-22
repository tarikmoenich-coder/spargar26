"use client";

// Vertrieb → Hütten (Paket 6, docs/vertrieb-anregungen-plan.md; Nutzer
// 2026-12-03 "Hört sich mega gut an!"): Auf- und Abbau der Verkaufshütten.
// - Wochenansicht Mo–So, Stände per Mehrfachauswahl auf einen Tag legen
//   (fürs Handy gebaut), Reihenfolge je Tag, Straßenroute ab Hof.
// - Aufbau erledigt nur MIT Foto ("Hütte steht"), Abbau Foto freiwillig.
// - "Vermieter informiert" mit Datum und Name - nur für den Vertrieb
//   (Recht Vertriebsplanung), der Logistik-Mitarbeiter sieht es nicht.
// - Tagesplan je Vormittag / Nachmittag (Nutzer 2026-12-03), Route je Halbtag ab Hof.
// Logistik-Mitarbeiter: eigene Rolle mit Recht vertrieb.huetten.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Camera, Check, MessageCircle, Phone, ChevronLeft, ChevronRight, Moon, Navigation, Plus, Sun, Tent, Truck, X } from "lucide-react";
import { uebersetzung, type TKey } from "@/lib/i18n";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtHalbtag, VtHuetteArt, VtHuetteEinsatz, VtKanal, VtStand, VtStandSaison } from "@/lib/types";
import { KANAELE, labelVon, telLink, whatsappLink } from "@/lib/standmieten";
import { bescheidAmpel, bescheidFrist, isoWochentag } from "@/lib/standmietenListe";
import { HALBTAGE, planungsSaison, WOCHENTAGE } from "@/lib/vertrieb";
import { datumKurz, kalenderwoche, montagVon } from "@/lib/tagesplan";
import { datumPlusTageIso } from "@/lib/datum";
import { sucheNormal } from "@/lib/suche";
import { bildVerkleinern } from "@/lib/unterkunft";
import { hofHolen, kmText, minutenText, strassenrouteHolen, type LngLat, type Strassenroute } from "@/lib/strassenroute";

const BUCKET = "vertrieb-fotos";
const ART_LABEL: Record<VtHuetteArt, string> = {
  aufbau: "Aufbau",
  abbau: "Abbau",
};
const ART_STIL: Record<VtHuetteArt, string> = {
  aufbau: "bg-emerald-100 text-emerald-800",
  abbau: "bg-amber-100 text-amber-800",
};

const WT_KEY: TKey[] = ["huetten.mo", "huetten.di", "huetten.mi", "huetten.do", "huetten.fr", "huetten.sa", "huetten.so"];
// Luftlinie in km (Sortierung "nächster Stand zuerst" in der Einfach-Ansicht)
function kmZwischen(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
// Fahrzeuge / Touren (Nutzer 2026-12-03: höchstens 2 gleichzeitig, DB erlaubt bis 4)
const TOUREN = [1, 2] as const;
const TOUR_STIL: Record<number, { knopf: string; text: string; punkt: string }> = {
  1: { knopf: "border-sky-600 bg-sky-600 text-white", text: "text-sky-700", punkt: "bg-sky-600" },
  2: { knopf: "border-violet-600 bg-violet-600 text-white", text: "text-violet-700", punkt: "bg-violet-600" },
};
const tourStil = (n: number) => TOUR_STIL[n] ?? TOUR_STIL[1];
const halbtagText = (h: VtHalbtag) => (h === "NM" ? "Nachmittag" : "Vormittag");
function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}
function zeitpunktKurz(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", {
    day: "numeric",
    month: "numeric",
  });
}

export default function VertriebHuettenPage() {
  const { profile } = useProfile();
  const darfPflegen = darf(profile, "vertrieb.huetten:S", "vertrieb.planung:S");
  // "Vermieter informiert" ist Sache des Vertriebs, nicht der Logistik
  const siehtVermieter = darf(profile, "vertrieb.planung:L");
  const darfVermieter = darf(profile, "vertrieb.planung:S");
  // Einfach-Ansicht (Nutzer 2026-12-03, Logistik-Mitarbeiter, kein Muttersprachler):
  // automatisch ohne Vertriebsplanung; Vertrieb kann sie zum Ansehen einschalten.
  const [einfachAn, setEinfachAn] = useState(false);
  const einfach = !siehtVermieter || einfachAn;
  const t = uebersetzung(profile?.sprache);
  // Welcher LKW dieses Handy ist - je Gerät gemerkt (gemeinsamer Zugang möglich)
  const [meinLkw, setMeinLkwState] = useState<number>(1);
  useEffect(() => {
    const v = Number(localStorage.getItem("huetten-lkw"));
    if (v >= 1 && v <= 4) setMeinLkwState(v);
  }, []);
  function setMeinLkw(n: number) {
    setMeinLkwState(n);
    localStorage.setItem("huetten-lkw", String(n));
  }
  const [ansichtHalbtag, setAnsichtHalbtag] = useState<VtHalbtag>(() => (new Date().getHours() >= 12 ? "NM" : "VM"));

  const [saison, setSaison] = useState(planungsSaison());
  const [staende, setStaende] = useState<VtStand[]>([]);
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  const [einsaetze, setEinsaetze] = useState<VtHuetteEinsatz[]>([]);
  const [namen, setNamen] = useState<Map<string, string>>(new Map());
  // Paket 4 Standmieten: Name + Telefon des Vermieters (nur Stände mit „Bescheid an Vermieter“)
  const [vermieterKontakt, setVermieterKontakt] = useState<Map<number, { name: string | null; telefon: string | null }>>(new Map());
  // gewählter Kanal je Einsatz, bevor „Vermieter informiert“ abgehakt wird
  const [kanalWahl, setKanalWahl] = useState<Map<number, VtKanal>>(new Map());
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [montag, setMontag] = useState<string | null>(null);

  // Einplanen
  const [art, setArt] = useState<VtHuetteArt>("aufbau");
  const [gewaehlt, setGewaehlt] = useState<Set<number>>(new Set());
  const [zielTag, setZielTag] = useState<string>("");
  // Handy: ein Tag sichtbar, Wechsel per Wischen / Tagesleiste (Nutzer 2026-12-03)
  const [tagAnsicht, setTagAnsicht] = useState<string | null>(null);
  const wischStart = useRef<{ x: number; y: number } | null>(null);
  const [zielHalbtag, setZielHalbtag] = useState<VtHalbtag>("VM");
  const [zielTour, setZielTour] = useState<number>(1);
  const [suche, setSuche] = useState("");
  const [arbeitet, setArbeitet] = useState(false);

  // Fotos (signierte Links) und Foto-Aufnahme
  const [fotoUrls, setFotoUrls] = useState<Map<string, string>>(new Map());
  const [grossFoto, setGrossFoto] = useState<string | null>(null);
  const fotoInput = useRef<HTMLInputElement>(null);
  const fotoFuer = useRef<VtHuetteEinsatz | null>(null);

  const [hof, setHof] = useState<LngLat | null>(null);
  const [routen, setRouten] = useState<Map<string, Strassenroute | null>>(new Map());

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [s, ss, e, vk] = await Promise.all([
      sb.from("vt_stand").select("*").order("nummer"),
      sb.from("vt_stand_saison").select("*").eq("saison_jahr", saison),
      sb.from("vt_huette_einsatz").select("*").eq("saison_jahr", saison).order("datum").order("reihenfolge").order("id"),
      sb.rpc("vt_aufbau_vermieter_kontakte"),
    ]);
    setVermieterKontakt(
      new Map(
        ((vk.error ? [] : vk.data) as { stand_id: number; name: string | null; telefon: string | null }[] | null ?? []).map((x) => [x.stand_id, { name: x.name, telefon: x.telefon }]),
      ),
    );
    const err = s.error ?? e.error;
    setFehler(err ? err.message : null);
    setStaende((s.data as VtStand[]) ?? []);
    setStandSaison(ss.error ? [] : ((ss.data as VtStandSaison[]) ?? []));
    const liste = (e.data as VtHuetteEinsatz[]) ?? [];
    setEinsaetze(liste);
    const ids = [...new Set(liste.flatMap((x) => [x.erledigt_von, x.vermieter_informiert_von]).filter((x): x is string => !!x))];
    if (ids.length) {
      const { data } = await sb.from("profile_namen").select("id, full_name").in("id", ids);
      setNamen(new Map(((data as { id: string; full_name: string | null }[] | null) ?? []).map((x) => [x.id, x.full_name ?? "?"])));
    }
    setLoading(false);
  }, [saison]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);
  useEffect(() => {
    hofHolen().then(setHof);
  }, []);

  // Startwoche: diese Woche (Saison läuft) bzw. erste Woche mit Einsätzen bzw. März
  useEffect(() => {
    if (loading || montag) return;
    const heute = heuteIso();
    if (Number(heute.slice(0, 4)) === saison) return setMontag(montagVon(heute));
    const erster = einsaetze.map((x) => x.datum).sort()[0];
    setMontag(montagVon(erster ?? `${saison}-03-01`));
  }, [loading, montag, saison, einsaetze]);

  const standById = useMemo(() => new Map(staende.map((s) => [s.id, s])), [staende]);
  const saisonVon = useMemo(() => new Map(standSaison.map((x) => [x.stand_id, x])), [standSaison]);
  const tage = useMemo(
    () =>
      montag
        ? WOCHENTAGE.map((w, i) => ({
            ...w,
            datum: datumPlusTageIso(montag, i),
          }))
        : [],
    [montag],
  );
  useEffect(() => {
    if (tage.length && !tage.some((t) => t.datum === zielTag)) {
      const heute = heuteIso();
      setZielTag(tage.find((t) => t.datum === heute)?.datum ?? tage[0].datum);
    }
  }, [tage, zielTag]);
  useEffect(() => {
    if (tage.length && !tage.some((t) => t.datum === tagAnsicht)) {
      const heute = heuteIso();
      setTagAnsicht(tage.find((t) => t.datum === heute)?.datum ?? tage[0].datum);
    }
  }, [tage, tagAnsicht]);
  // Tag in der Handy-Ansicht wechseln, über die Wochengrenze hinweg
  function tagWaehlen(datum: string) {
    if (montag && (datum < montag || datum > datumPlusTageIso(montag, 6))) setMontag(montagVon(datum));
    setTagAnsicht(datum);
    setZielTag(datum);
  }

  // Schlüssel "datum|VM|1" (Tag, Halbtag, Tour) - je Schlüssel eine Fahrt mit eigener Reihenfolge
  const jeTag = useMemo(() => {
    const m = new Map<string, VtHuetteEinsatz[]>();
    for (const e of einsaetze) {
      const k = `${e.datum}|${e.halbtag ?? "VM"}|${e.tour ?? 1}`;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    for (const l of m.values()) l.sort((a, b) => a.reihenfolge - b.reihenfolge || a.id - b.id);
    return m;
  }, [einsaetze]);
  const fahrt = (datum: string, ht: VtHalbtag, tour: number) => jeTag.get(`${datum}|${ht}|${tour}`) ?? [];
  // Anzahl über alle Touren (ohne ht: ganzer Tag)
  const anzahlAm = (datum: string, ht?: VtHalbtag) => einsaetze.filter((e) => e.datum === datum && (!ht || (e.halbtag ?? "VM") === ht)).length;

  // Noch einzuplanen: aktive Stände ohne Einsatz dieser Art in der Saison
  const offen = useMemo(() => {
    const geplant = new Set(einsaetze.filter((e) => e.art === art).map((e) => e.stand_id));
    const q = sucheNormal(suche);
    return staende.filter((s) => s.aktiv && !geplant.has(s.id)).filter((s) => !q || sucheNormal(`${s.nummer} ${s.name} ${s.adresse ?? ""}`).includes(q));
  }, [staende, einsaetze, art, suche]);

  // Hinweis: Aufbau erst nach der Eröffnung / Abbau vor dem Schluss
  function terminWarnung(e: VtHuetteEinsatz): string | null {
    const ss = saisonVon.get(e.stand_id);
    if (e.art === "aufbau" && ss?.eroeffnung && e.datum > ss.eroeffnung) return `Eröffnung schon am ${datumKurz(ss.eroeffnung)}`;
    if (e.art === "abbau" && ss?.schluss && e.datum < ss.schluss) return `Stand offen bis ${datumKurz(ss.schluss)}`;
    const wt = isoWochentag(e.datum);
    if (e.art === "aufbau" && standById.get(e.stand_id)?.aufbau_gesperrt?.includes(wt)) return `${WOCHENTAGE[wt - 1].lang}: hier kein Aufbau`;
    return null;
  }

  // --- Straßenroute je Tag (Hof -> Stände in Reihenfolge) -----------------------------
  const punkteVon = useCallback(
    (liste: VtHuetteEinsatz[]): LngLat[] => {
      const p: LngLat[] = [];
      for (const e of liste) {
        const s = standById.get(e.stand_id);
        if (s && s.lat != null && s.lng != null) p.push([s.lng, s.lat]);
      }
      return hof && p.length ? [hof, ...p] : [];
    },
    [standById, hof],
  );
  useEffect(() => {
    let aus = false;
    for (const liste of jeTag.values()) {
      if (!tage.some((t) => t.datum === liste[0]?.datum)) continue;
      const punkte = punkteVon(liste);
      if (punkte.length < 2) continue;
      const k = punkte.map((x) => x.join(",")).join(";");
      if (routen.has(k)) continue;
      strassenrouteHolen(punkte).then((r) => !aus && setRouten((alt) => new Map(alt).set(k, r)));
    }
    return () => {
      aus = true;
    };
  }, [tage, jeTag, punkteVon, routen]);
  const routeVon = (liste: VtHuetteEinsatz[]) => {
    const punkte = punkteVon(liste);
    if (punkte.length < 2) return null;
    return routen.get(punkte.map((x) => x.join(",")).join(";")) ?? null;
  };
  // Navigation in Google Maps (lat,lng), bis 9 Zwischenziele
  const mapsLink = (liste: VtHuetteEinsatz[]) => {
    const p = punkteVon(liste).map(([lng, lat]) => `${lat},${lng}`);
    if (p.length < 2) return null;
    const ziel = p[p.length - 1];
    const zwischen = p.slice(1, -1).slice(0, 9);
    return `https://www.google.com/maps/dir/?api=1&origin=${p[0]}&destination=${ziel}${zwischen.length ? `&waypoints=${encodeURIComponent(zwischen.join("|"))}` : ""}&travelmode=driving`;
  };

  // --- Fotos der angezeigten Woche signieren -------------------------------------------
  useEffect(() => {
    const pfade = tage
      .flatMap((t) => einsaetze.filter((e) => e.datum === t.datum))
      .map((e) => e.foto_pfad)
      .filter((x): x is string => !!x && !fotoUrls.has(x));
    if (!pfade.length) return;
    getSupabaseClient()
      .storage.from(BUCKET)
      .createSignedUrls(pfade, 3600)
      .then(({ data }) => {
        if (!data) return;
        setFotoUrls((alt) => {
          const n = new Map(alt);
          for (const d of data) if (d.path && d.signedUrl) n.set(d.path, d.signedUrl);
          return n;
        });
      });
  }, [tage, einsaetze, fotoUrls]);

  // --- Schreiben -----------------------------------------------------------------------
  async function aufTagLegen() {
    if (!gewaehlt.size || !zielTag) return;
    setArbeitet(true);
    setFehler(null);
    const start = Math.max(0, ...fahrt(zielTag, zielHalbtag, zielTour).map((e) => e.reihenfolge));
    const liste = offen.filter((s) => gewaehlt.has(s.id));
    const neu = liste.map((s, i) => ({
      stand_id: s.id,
      saison_jahr: saison,
      art,
      datum: zielTag,
      halbtag: zielHalbtag,
      tour: zielTour,
      reihenfolge: start + i + 1,
    }));
    const { error } = await getSupabaseClient().from("vt_huette_einsatz").insert(neu);
    setArbeitet(false);
    if (error) return setFehler(error.message);
    setMeldung(
      `${neu.length} × ${ART_LABEL[art]} auf ${WOCHENTAGE.find((w) => w.nr === tage.findIndex((t) => t.datum === zielTag) + 1)?.lang ?? ""} ${datumKurz(zielTag)} ${halbtagText(zielHalbtag)}, LKW ${zielTour} gelegt.`,
    );
    setGewaehlt(new Set());
    load();
  }

  async function aendern(e: VtHuetteEinsatz, patch: Partial<VtHuetteEinsatz>) {
    setFehler(null);
    // sofort anzeigen, danach neu laden
    setEinsaetze((alt) => alt.map((x) => (x.id === e.id ? { ...x, ...patch } : x)));
    if (patch.vermieter_informiert_von && profile) setNamen((alt) => new Map(alt).set(profile.id, profile.full_name));
    const { error } = await getSupabaseClient()
      .from("vt_huette_einsatz")
      .update({ ...patch, geaendert_am: new Date().toISOString() })
      .eq("id", e.id);
    if (error) setFehler(error.message);
    load();
  }

  function tagVerschieben(e: VtHuetteEinsatz, tage: number) {
    const neu = datumPlusTageIso(e.datum, tage);
    const s = standById.get(e.stand_id);
    const wt = WOCHENTAGE[(new Date(`${neu}T12:00:00Z`).getUTCDay() + 6) % 7].kurz;
    setMeldung(`${s?.name ?? "Stand"} → ${wt} ${datumKurz(neu)} ${halbtagText(e.halbtag ?? "VM")}`);
    aendern(e, { datum: neu, reihenfolge: 999 });
  }

  async function verschieben(liste: VtHuetteEinsatz[], i: number, richtung: -1 | 1) {
    const j = i + richtung;
    if (j < 0 || j >= liste.length) return;
    const neu = [...liste];
    [neu[i], neu[j]] = [neu[j], neu[i]];
    const sb = getSupabaseClient();
    const ergebnisse = await Promise.all(
      neu.map((e, k) =>
        e.reihenfolge === k + 1
          ? null
          : sb
              .from("vt_huette_einsatz")
              .update({ reihenfolge: k + 1 })
              .eq("id", e.id),
      ),
    );
    const err = ergebnisse.find((r) => r?.error)?.error;
    if (err) setFehler(err.message);
    load();
  }

  async function entfernen(e: VtHuetteEinsatz, frage?: string) {
    const s = standById.get(e.stand_id);
    if (!confirm(frage ?? `${ART_LABEL[e.art]} ${s?.name ?? ""} wieder aus dem Plan nehmen?`)) return;
    const { error } = await getSupabaseClient().from("vt_huette_einsatz").delete().eq("id", e.id);
    if (error) setFehler(error.message);
    load();
  }

  function fotoAufnehmen(e: VtHuetteEinsatz) {
    fotoFuer.current = e;
    if (fotoInput.current) {
      fotoInput.current.value = "";
      fotoInput.current.click();
    }
  }

  // Erledigt melden (Aufbau nur mit Foto - prüft auch die Datenbank)
  async function erledigt(e: VtHuetteEinsatz, datei: File | null) {
    if (e.art === "aufbau" && !datei) return setFehler("Für den Aufbau bitte ein Foto der stehenden Hütte machen.");
    setArbeitet(true);
    setFehler(null);
    const sb = getSupabaseClient();
    let pfad: string | null = null;
    try {
      if (datei) {
        const bild = await bildVerkleinern(datei);
        pfad = `huetten/${e.saison_jahr}/${e.id}-${e.art}-${Date.now()}.jpg`;
        const up = await sb.storage.from(BUCKET).upload(pfad, bild.blob, { contentType: "image/jpeg" });
        if (up.error) throw new Error(`Foto nicht gespeichert: ${up.error.message}`);
      }
      const { error } = await sb
        .from("vt_huette_einsatz")
        .update({
          erledigt_am: new Date().toISOString(),
          erledigt_von: profile?.id ?? null,
          foto_pfad: pfad,
          geaendert_am: new Date().toISOString(),
        })
        .eq("id", e.id);
      if (error) {
        if (pfad) await sb.storage.from(BUCKET).remove([pfad]);
        throw new Error(error.message);
      }
      const s = standById.get(e.stand_id);
      setMeldung(`${s?.name ?? "Stand"}: ${e.art === "aufbau" ? "Hütte steht" : "Hütte abgebaut"} ✓`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Fehler beim Speichern");
    }
    setArbeitet(false);
    load();
  }

  async function erledigtZuruecknehmen(e: VtHuetteEinsatz, frage?: string) {
    if (!confirm(frage ?? "Erledigt zurücknehmen? Das Foto wird gelöscht.")) return;
    const sb = getSupabaseClient();
    const { error } = await sb.from("vt_huette_einsatz").update({ erledigt_am: null, erledigt_von: null, foto_pfad: null }).eq("id", e.id);
    if (error) return setFehler(error.message);
    if (e.foto_pfad) await sb.storage.from(BUCKET).remove([e.foto_pfad]);
    load();
  }

  function kanalVon(e: VtHuetteEinsatz): VtKanal {
    return kanalWahl.get(e.id) ?? standById.get(e.stand_id)?.aufbau_kanal ?? "telefon";
  }

  function vermieter(e: VtHuetteEinsatz, an: boolean) {
    aendern(
      e,
      an
        ? {
            vermieter_informiert_am: new Date().toISOString(),
            vermieter_informiert_von: profile?.id ?? null,
            vermieter_informiert_kanal: kanalVon(e),
          }
        : { vermieter_informiert_am: null, vermieter_informiert_von: null, vermieter_informiert_kanal: null },
    );
  }

  function vorbereitungUmschalten(e: VtHuetteEinsatz, punkt: string) {
    const alt = e.vorbereitung_erledigt ?? [];
    aendern(e, { vorbereitung_erledigt: alt.includes(punkt) ? alt.filter((x) => x !== punkt) : [...alt, punkt] });
  }

  // Wem Bescheid geben: Kontakt vor Ort oder Vermieter (Name + Telefon)
  function bescheidKontakt(s: VtStand | undefined): { name: string | null; telefon: string | null } | null {
    if (!s?.aufbau_an) return null;
    if (s.aufbau_an === "vor_ort")
      return { name: [s.vor_ort_name, s.vor_ort_funktion ? `(${s.vor_ort_funktion})` : null].filter(Boolean).join(" ") || "Kontakt vor Ort", telefon: s.vor_ort_telefon ?? null };
    return vermieterKontakt.get(s.id) ?? { name: "Vermieter", telefon: null };
  }

  function telefonLinks(nummer: string | null, kanal: VtKanal | null | undefined) {
    if (!nummer) return null;
    const wa = kanal === "whatsapp" ? whatsappLink(nummer) : null;
    return (
      <>
        <a href={telLink(nummer)} className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline">
          <Phone className="h-3 w-3" />
          {nummer}
        </a>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline">
            <MessageCircle className="h-3 w-3" />
            WhatsApp
          </a>
        )}
      </>
    );
  }

  // „Bescheid bis Di 17.03. – per Telefon an Hr. Becker, 0171 …“ (nur Aufbau, nur Vertrieb)
  function bescheidZeile(e: VtHuetteEinsatz) {
    if (e.art !== "aufbau" || e.erledigt_am) return null;
    const s = standById.get(e.stand_id);
    if (!s || (s.aufbau_vorlauf_tage == null && !s.aufbau_an && !s.aufbau_kanal)) return null;
    const frist = bescheidFrist(e.datum, s.aufbau_vorlauf_tage);
    const ampel = frist && !e.vermieter_informiert_am ? bescheidAmpel(frist, heuteIso()) : null;
    const k = bescheidKontakt(s);
    return (
      <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs ${ampel === "vorbei" ? "text-beere-600" : ampel === "bald" ? "text-amber-700" : "text-neutral-600"}`}>
        <span className="font-medium">
          {frist ? `Bescheid bis ${WOCHENTAGE[isoWochentag(frist) - 1].kurz} ${datumKurz(frist)}` : "Bescheid geben"}
          {ampel === "vorbei" && " – Frist vorbei!"}
        </span>
        {s.aufbau_kanal && <span>per {labelVon(KANAELE, s.aufbau_kanal)}</span>}
        {k && <span>an {k.name}</span>}
        {k && telefonLinks(k.telefon, s.aufbau_kanal)}
      </div>
    );
  }

  // Vorbereitung als Checkliste + Lage (Vertrieb und Logistik)
  function aufbauHinweise(e: VtHuetteEinsatz, gross = false) {
    if (e.art !== "aufbau") return null;
    const s = standById.get(e.stand_id);
    const punkte = s?.aufbau_vorbereitung ?? [];
    const erledigtListe = e.vorbereitung_erledigt ?? [];
    if (!punkte.length && !s?.lage && !(gross && (s?.vor_ort_name || s?.vor_ort_telefon))) return null;
    return (
      <div className={`flex flex-col gap-1 ${gross ? "text-base" : "text-xs"}`}>
        {s?.lage && (
          <div className="whitespace-pre-line text-neutral-700">
            <span className="font-semibold">{t("huetten.lage")}:</span> {s.lage}
          </div>
        )}
        {gross && (s?.vor_ort_name || s?.vor_ort_telefon) && (
          <div className="flex flex-wrap items-center gap-2 text-neutral-700">
            <span className="font-semibold">{t("huetten.kontakt")}:</span>
            {s?.vor_ort_name && <span>{s.vor_ort_name}</span>}
            {s?.vor_ort_telefon && telefonLinks(s.vor_ort_telefon, null)}
          </div>
        )}
        {punkte.length > 0 && (
          <div>
            <div className="font-semibold text-neutral-700">{t("huetten.vorher")}:</div>
            {punkte.map((p) => (
              <label key={p} className={`flex items-start gap-2 ${gross ? "py-1" : ""}`}>
                <input
                  type="checkbox"
                  className={gross ? "mt-1 h-5 w-5" : "mt-0.5"}
                  disabled={!darfPflegen || !!e.erledigt_am}
                  checked={erledigtListe.includes(p)}
                  onChange={() => vorbereitungUmschalten(e, p)}
                />
                <span className={erledigtListe.includes(p) ? "text-neutral-400 line-through" : ""}>{p}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- Zahlen ------------------------------------------------------------------------
  const zahlen = useMemo(() => {
    const aktiv = staende.filter((s) => s.aktiv).length;
    const z = (a: VtHuetteArt) => {
      const l = einsaetze.filter((e) => e.art === a);
      return {
        geplant: l.length,
        erledigt: l.filter((e) => e.erledigt_am).length,
      };
    };
    return { aktiv, aufbau: z("aufbau"), abbau: z("abbau") };
  }, [staende, einsaetze]);
  // Paket 4: nach Bescheid-Frist (Aufbaudatum minus Vorlauf) sortiert, sonst nach Datum
  const fristVon = useCallback(
    (e: VtHuetteEinsatz) => (e.art === "aufbau" ? bescheidFrist(e.datum, standById.get(e.stand_id)?.aufbau_vorlauf_tage) : null),
    [standById],
  );
  const nichtInformiert = useMemo(
    () =>
      einsaetze
        .filter((e) => !e.vermieter_informiert_am && !e.erledigt_am)
        .sort((a, b) => (fristVon(a) ?? a.datum).localeCompare(fristVon(b) ?? b.datum)),
    [einsaetze, fristVon],
  );

  // --- Darstellung -------------------------------------------------------------------
  function vermieterFeld(e: VtHuetteEinsatz) {
    return (
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-700">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" disabled={!darfVermieter} checked={!!e.vermieter_informiert_am} onChange={(ev) => vermieter(e, ev.target.checked)} />
          Vermieter informiert
        </label>
        {e.vermieter_informiert_am ? (
          <span className="text-neutral-500">
            ({zeitpunktKurz(e.vermieter_informiert_am)}
            {e.vermieter_informiert_kanal ? ` per ${labelVon(KANAELE, e.vermieter_informiert_kanal)}` : ""}
            {e.vermieter_informiert_von ? `, ${namen.get(e.vermieter_informiert_von) ?? "?"}` : ""})
          </span>
        ) : (
          darfVermieter && (
            <select
              className="py-0 text-xs"
              value={kanalVon(e)}
              onChange={(ev) => setKanalWahl((alt) => new Map(alt).set(e.id, ev.target.value as VtKanal))}
              aria-label="Wie informiert"
              title="Wie wurde Bescheid gegeben? Wird beim Abhaken gespeichert."
            >
              {KANAELE.map((k) => (
                <option key={k.wert} value={k.wert}>
                  per {k.label}
                </option>
              ))}
            </select>
          )
        )}
      </span>
    );
  }

  function eintrag(e: VtHuetteEinsatz, liste: VtHuetteEinsatz[], i: number) {
    const s = standById.get(e.stand_id);
    const warn = terminWarnung(e);
    const foto = e.foto_pfad ? fotoUrls.get(e.foto_pfad) : undefined;
    return (
      <li key={e.id} className={`flex flex-col gap-1.5 rounded border p-2 ${e.erledigt_am ? "border-emerald-300 bg-emerald-50/50" : "border-linie bg-white"}`}>
        <div className="flex items-start gap-2">
          <span className="mt-0.5 w-5 shrink-0 text-center text-xs text-neutral-500">{i + 1}.</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${ART_STIL[e.art]}`}>{ART_LABEL[e.art]}</span>
              <span className="font-medium">{s ? `${s.nummer} ${s.name}` : `Stand #${e.stand_id}`}</span>
            </div>
            {s?.adresse && <div className="text-xs text-neutral-500">{s.adresse}</div>}
            {s && (s.lat == null || s.lng == null) && <div className="text-xs text-amber-700">ohne Position auf der Karte - fehlt in der Route</div>}
            {warn && !e.erledigt_am && <div className="text-xs font-medium text-amber-700">⚠ {warn}</div>}
            {siehtVermieter && bescheidZeile(e)}
            {aufbauHinweise(e)}
          </div>
          {foto && (
            <button onClick={() => setGrossFoto(foto)} className="shrink-0" title="Foto groß">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={foto} alt="Foto der Hütte" className="h-14 w-14 rounded object-cover" />
            </button>
          )}
        </div>
        {e.erledigt_am ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-emerald-800">
            <Check className="h-4 w-4" />
            {e.art === "aufbau" ? "steht seit" : "abgebaut am"} {zeitpunktKurz(e.erledigt_am)}
            {e.erledigt_von && <span className="text-xs text-neutral-500">({namen.get(e.erledigt_von) ?? "?"})</span>}
            {darfPflegen && (
              <button className="ml-auto text-xs text-neutral-500 underline" onClick={() => erledigtZuruecknehmen(e)}>
                zurücknehmen
              </button>
            )}
          </div>
        ) : (
          darfPflegen && (
            <div className="flex flex-wrap items-center gap-1.5">
              {e.art === "aufbau" ? (
                <button className="btn flex items-center gap-1 px-3 py-2" disabled={arbeitet} onClick={() => fotoAufnehmen(e)}>
                  <Camera className="h-4 w-4" /> Hütte steht
                </button>
              ) : (
                <>
                  <button className="btn flex items-center gap-1 px-3 py-2" disabled={arbeitet} onClick={() => fotoAufnehmen(e)}>
                    <Camera className="h-4 w-4" /> Abgebaut + Foto
                  </button>
                  <button className="btn-secondary px-3 py-2" disabled={arbeitet} onClick={() => erledigt(e, null)}>
                    Abgebaut
                  </button>
                </>
              )}
              <span className="ml-auto flex items-center gap-1">
                <button
                  className="rounded border border-linie px-1.5 py-1 text-xs"
                  onClick={() =>
                    aendern(e, {
                      halbtag: e.halbtag === "NM" ? "VM" : "NM",
                      reihenfolge: 999,
                    })
                  }
                  title={e.halbtag === "NM" ? "auf Vormittag legen" : "auf Nachmittag legen"}
                >
                  → {e.halbtag === "NM" ? "VM" : "NM"}
                </button>
                <button
                  className={`flex items-center gap-0.5 rounded border border-linie px-1.5 py-1 text-xs ${tourStil(e.tour === 2 ? 1 : 2).text}`}
                  onClick={() => aendern(e, { tour: e.tour === 2 ? 1 : 2, reihenfolge: 999 })}
                  title={`auf LKW ${e.tour === 2 ? 1 : 2} legen`}
                >
                  → <Truck className="h-3.5 w-3.5" />
                  {e.tour === 2 ? 1 : 2}
                </button>
                <button className="rounded border border-linie p-1.5 disabled:opacity-30" disabled={i === 0} onClick={() => verschieben(liste, i, -1)} title="früher anfahren">
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button className="rounded border border-linie p-1.5 disabled:opacity-30" disabled={i === liste.length - 1} onClick={() => verschieben(liste, i, 1)} title="später anfahren">
                  <ArrowDown className="h-4 w-4" />
                </button>
                <span className="flex overflow-hidden rounded border border-linie text-xs" title="Tag verschieben">
                  {[-2, -1, 1, 2].map((d) => (
                    <button
                      key={d}
                      className="border-l border-linie px-2 py-1.5 first:border-l-0 active:bg-emerald-50"
                      onClick={() => tagVerschieben(e, d)}
                      title={`${Math.abs(d)} Tag${Math.abs(d) > 1 ? "e" : ""} ${d < 0 ? "früher" : "später"}`}
                    >
                      {d < 0 ? `−${-d}` : `+${d}`}
                    </button>
                  ))}
                </span>
                <button className="rounded border border-linie p-1.5 text-neutral-500" onClick={() => entfernen(e)} title="aus dem Plan nehmen">
                  <X className="h-4 w-4" />
                </button>
              </span>
            </div>
          )
        )}
        {siehtVermieter && vermieterFeld(e)}
      </li>
    );
  }

  // ===== Einfach-Ansicht (Logistik) =====================================================
  // Saison folgt dem angesehenen Tag (keine Saison-Auswahl in der Einfach-Ansicht)
  useEffect(() => {
    if (einfach && tagAnsicht && Number(tagAnsicht.slice(0, 4)) !== saison) setSaison(Number(tagAnsicht.slice(0, 4)));
  }, [einfach, tagAnsicht, saison]);

  const posVon = useCallback(
    (standId: number): LngLat | null => {
      const s = standById.get(standId);
      return s && s.lat != null && s.lng != null ? [s.lng, s.lat] : null;
    },
    [standById],
  );
  const einfachListe = useMemo(() => (tagAnsicht ? (jeTag.get(`${tagAnsicht}|${ansichtHalbtag}|${meinLkw}`) ?? []) : []), [jeTag, tagAnsicht, ansichtHalbtag, meinLkw]);
  // Noch nicht eingeplante Stände, nächster zuerst (ab letztem Stand des Halbtags bzw. Hof)
  const einfachOffen = useMemo(() => {
    const letzter =
      [...einfachListe]
        .reverse()
        .map((e) => posVon(e.stand_id))
        .find((x) => x) ?? hof;
    return offen
      .map((s) => {
        const p = posVon(s.id);
        return { s, km: p && letzter ? kmZwischen(letzter, p) : null };
      })
      .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || a.s.nummer - b.s.nummer);
  }, [offen, einfachListe, posVon, hof]);

  // Einplanen mit einem Tipp; danach offene Stände des Halbtags als kürzesten
  // Weg (nächster Nachbar ab letztem erledigten Stand bzw. Hof) ordnen.
  async function einfachEinplanen(standId: number) {
    if (!tagAnsicht || arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from("vt_huette_einsatz")
      .insert({
        stand_id: standId,
        saison_jahr: Number(tagAnsicht.slice(0, 4)),
        art,
        datum: tagAnsicht,
        halbtag: ansichtHalbtag,
        tour: meinLkw,
        reihenfolge: 999,
      })
      .select("*")
      .single();
    if (error) {
      setArbeitet(false);
      return setFehler(error.message);
    }
    const alle = [...einfachListe, data as VtHuetteEinsatz];
    const erledigtL = alle.filter((e) => e.erledigt_am);
    let rest = alle.filter((e) => !e.erledigt_am);
    let pos =
      [...erledigtL]
        .reverse()
        .map((e) => posVon(e.stand_id))
        .find((x) => x) ?? hof;
    const ordnung: VtHuetteEinsatz[] = [];
    while (rest.length) {
      let best = 0;
      if (pos) {
        let bestKm = Infinity;
        rest.forEach((e, i) => {
          const p = posVon(e.stand_id);
          const km = p ? kmZwischen(pos!, p) : 1e6;
          if (km < bestKm) {
            bestKm = km;
            best = i;
          }
        });
      }
      const e = rest[best];
      ordnung.push(e);
      pos = posVon(e.stand_id) ?? pos;
      rest = rest.filter((_, i) => i !== best);
    }
    const neu = [...erledigtL, ...ordnung];
    const ergebnisse = await Promise.all(
      neu.map((e, k) =>
        e.reihenfolge === k + 1
          ? null
          : sb
              .from("vt_huette_einsatz")
              .update({ reihenfolge: k + 1 })
              .eq("id", e.id),
      ),
    );
    const err = ergebnisse.find((x) => x?.error)?.error;
    if (err) setFehler(err.message);
    setArbeitet(false);
    load();
  }

  if (einfach) {
    const naechster = einfachListe.find((e) => !e.erledigt_am) ?? null;
    const ns = naechster ? standById.get(naechster.stand_id) : undefined;
    const fertig = einfachListe.length > 0 && !naechster;
    const nErledigt = einfachListe.filter((e) => e.erledigt_am).length;
    const artBadge = (a: VtHuetteArt, gross = false) => (
      <span
        className={`inline-flex items-center gap-1 rounded-full font-semibold ${gross ? "px-3 py-1 text-base" : "px-2 py-0.5 text-xs"} ${a === "aufbau" ? "bg-emerald-600 text-white" : "bg-orange-500 text-white"}`}
      >
        {a === "aufbau" ? <ArrowUp className={gross ? "h-5 w-5" : "h-3.5 w-3.5"} /> : <ArrowDown className={gross ? "h-5 w-5" : "h-3.5 w-3.5"} />}
        {t(a === "aufbau" ? "huetten.aufbau" : "huetten.abbau")}
      </span>
    );
    const warnung = (e: VtHuetteEinsatz) => {
      const ss = saisonVon.get(e.stand_id);
      if (e.art === "aufbau" && ss?.eroeffnung && e.datum > ss.eroeffnung) return t("huetten.eroeffnung", { datum: datumKurz(ss.eroeffnung) });
      if (e.art === "abbau" && ss?.schluss && e.datum < ss.schluss) return t("huetten.offenbis", { datum: datumKurz(ss.schluss) });
      const wt = isoWochentag(e.datum);
      if (e.art === "aufbau" && standById.get(e.stand_id)?.aufbau_gesperrt?.includes(wt)) return t("huetten.gesperrt", { tag: t(WT_KEY[wt - 1]) });
      return null;
    };
    const rundKnopf = "flex h-11 w-11 items-center justify-center rounded-xl border-2 border-linie bg-white text-neutral-700 active:bg-emerald-50 disabled:opacity-25";
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-3">
        {siehtVermieter && (
          <button className="self-end text-xs text-neutral-500 underline" onClick={() => setEinfachAn(false)}>
            zurück zur normalen Ansicht
          </button>
        )}
        <div className="flex items-center gap-2">
          <Tent className="h-7 w-7 text-emerald-700" />
          <h1 className="text-2xl font-semibold">{t("huetten.titel")}</h1>
          {montag && (
            <span className="ml-auto flex items-center gap-1">
              <button className={rundKnopf} onClick={() => tagWaehlen(datumPlusTageIso(montag, -7))} aria-label="-7">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button className="px-1 text-sm font-semibold" onClick={() => tagWaehlen(heuteIso())}>
                {t("huetten.kw", { kw: kalenderwoche(montag) })}
              </button>
              <button className={rundKnopf} onClick={() => tagWaehlen(datumPlusTageIso(montag, 7))} aria-label="+7">
                <ChevronRight className="h-5 w-5" />
              </button>
            </span>
          )}
        </div>

        {/* Tage */}
        <div className="sticky top-14 z-10 -mx-1 grid grid-cols-7 gap-1 bg-white/95 px-1 py-1 backdrop-blur">
          {tage.map((tg, i) => {
            const n = anzahlAm(tg.datum);
            const aktiv = tg.datum === tagAnsicht;
            return (
              <button
                key={tg.datum}
                onClick={() => tagWaehlen(tg.datum)}
                className={`flex flex-col items-center rounded-xl border-2 py-1.5 text-sm ${aktiv ? "border-emerald-600 bg-emerald-600 text-white" : tg.datum === heuteIso() ? "border-emerald-500 bg-white" : "border-linie bg-white"}`}
              >
                <span className="font-bold">{t(WT_KEY[i])}</span>
                <span className={`text-xs ${aktiv ? "text-emerald-50" : "text-neutral-500"}`}>{datumKurz(tg.datum)}</span>
                <span className={`mt-0.5 h-5 min-w-5 rounded-full px-1 text-xs font-semibold leading-5 ${n ? (aktiv ? "bg-white text-emerald-800" : "bg-emerald-100 text-emerald-800") : ""}`}>
                  {n || ""}
                </span>
              </button>
            );
          })}
        </div>

        <div
          className="flex min-h-[60vh] flex-col gap-3"
          onTouchStart={(ev) =>
            (wischStart.current = {
              x: ev.touches[0].clientX,
              y: ev.touches[0].clientY,
            })
          }
          onTouchEnd={(ev) => {
            const st = wischStart.current;
            wischStart.current = null;
            if (!st || !tagAnsicht) return;
            const dx = ev.changedTouches[0].clientX - st.x;
            const dy = ev.changedTouches[0].clientY - st.y;
            if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) tagWaehlen(datumPlusTageIso(tagAnsicht, dx < 0 ? 1 : -1));
          }}
        >
          {/* Vormittag / Nachmittag */}
          <div className="grid grid-cols-2 gap-2">
            {HALBTAGE.map((h) => {
              const n = tagAnsicht ? (jeTag.get(`${tagAnsicht}|${h.wert}|${meinLkw}`)?.length ?? 0) : 0;
              const aktiv = ansichtHalbtag === h.wert;
              return (
                <button
                  key={h.wert}
                  onClick={() => setAnsichtHalbtag(h.wert)}
                  className={`flex items-center justify-center gap-2 rounded-xl border-2 py-3 text-base font-semibold ${aktiv ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-linie bg-white text-neutral-600"}`}
                >
                  {h.wert === "VM" ? <Sun className="h-6 w-6 text-amber-500" /> : <Moon className="h-6 w-6 text-indigo-500" />}
                  {t(h.wert === "VM" ? "zeit.vormittag" : "zeit.nachmittag")}
                  {n > 0 && <span className="rounded-full bg-emerald-600 px-2 text-sm text-white">{n}</span>}
                </button>
              );
            })}
          </div>

          {/* LKW (Farbe + Nummer, ohne Text) */}
          <div className="grid grid-cols-2 gap-2">
            {TOUREN.map((n) => {
              const z = tagAnsicht ? (jeTag.get(`${tagAnsicht}|${ansichtHalbtag}|${n}`)?.length ?? 0) : 0;
              const aktiv = meinLkw === n;
              return (
                <button
                  key={n}
                  onClick={() => setMeinLkw(n)}
                  className={`flex items-center justify-center gap-2 rounded-xl border-2 py-3 text-xl font-bold ${aktiv ? tourStil(n).knopf : `border-linie bg-white ${tourStil(n).text}`}`}
                  aria-label={`LKW ${n}`}
                >
                  <Truck className="h-7 w-7" /> {n}
                  {z > 0 && <span className={`rounded-full px-2 text-sm ${aktiv ? "bg-white/90 text-neutral-800" : `${tourStil(n).punkt} text-white`}`}>{z}</span>}
                </button>
              );
            })}
          </div>

          {fehler && <p className="rounded-lg bg-beere-50 p-2 text-sm text-beere-700">{fehler}</p>}

          {/* Nächster Stand groß */}
          {naechster && ns ? (
            <section className="flex flex-col gap-3 rounded-2xl border-2 border-emerald-600 bg-white p-4 shadow-card">
              <div className="flex items-center gap-2 text-sm text-neutral-500">
                {artBadge(naechster.art, true)}
                <span className="ml-auto text-lg font-bold tabular-nums text-neutral-700">
                  {nErledigt + 1} / {einfachListe.length}
                </span>
              </div>
              <div>
                <div className="text-3xl font-bold leading-tight">{ns.name}</div>
                {ns.adresse && <div className="text-base text-neutral-600">{ns.adresse}</div>}
                {warnung(naechster) && <div className="mt-1 text-sm font-semibold text-amber-700">⚠ {warnung(naechster)}</div>}
              </div>
              {aufbauHinweise(naechster, true)}
              {ns.lat != null && ns.lng != null ? (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${ns.lat},${ns.lng}&travelmode=driving`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 py-4 text-lg font-semibold text-white active:bg-sky-700"
                >
                  <Navigation className="h-6 w-6" /> {t("huetten.navigation")}
                </a>
              ) : (
                <div className="rounded-xl bg-amber-50 py-3 text-center text-sm font-semibold text-amber-800">⚠ {t("huetten.ohnegps")}</div>
              )}
              {darfPflegen && (
                <div className="flex gap-2">
                  <button
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-4 text-lg font-semibold text-white active:bg-emerald-700 disabled:opacity-50"
                    disabled={arbeitet}
                    onClick={() => fotoAufnehmen(naechster)}
                  >
                    <Camera className="h-6 w-6" />
                    {t(naechster.art === "aufbau" ? "huetten.steht" : "huetten.abgebaut")}
                  </button>
                  {naechster.art === "abbau" && (
                    <button
                      className="flex w-20 items-center justify-center rounded-xl border-2 border-emerald-600 text-emerald-700 active:bg-emerald-50 disabled:opacity-50"
                      disabled={arbeitet}
                      onClick={() => erledigt(naechster, null)}
                      aria-label={t("huetten.abgebaut")}
                    >
                      <Check className="h-7 w-7" />
                    </button>
                  )}
                </div>
              )}
            </section>
          ) : fertig ? (
            <section className="flex flex-col items-center gap-2 rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-6 text-emerald-800">
              <Check className="h-14 w-14" />
              <div className="text-2xl font-bold">{t("huetten.fertig")}</div>
            </section>
          ) : (
            <p className="rounded-2xl border-2 border-dashed border-linie p-6 text-center text-lg text-neutral-400">{loading ? "…" : t("huetten.nichtsgeplant")}</p>
          )}

          {/* Liste des Halbtags */}
          {einfachListe.length > 0 && (
            <ul className="flex flex-col gap-2">
              {einfachListe.map((e, i) => {
                const s = standById.get(e.stand_id);
                return (
                  <li
                    key={e.id}
                    className={`flex flex-col gap-2 rounded-xl border-2 p-2 ${e.erledigt_am ? "border-emerald-200 bg-emerald-50/60" : e.id === naechster?.id ? "border-emerald-600 bg-white" : "border-linie bg-white"}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-6 text-center text-lg font-bold text-neutral-400">{i + 1}</span>
                      {e.art === "aufbau" ? <ArrowUp className="h-6 w-6 shrink-0 text-emerald-600" /> : <ArrowDown className="h-6 w-6 shrink-0 text-orange-500" />}
                      <span className={`min-w-0 flex-1 text-lg font-semibold ${e.erledigt_am ? "text-neutral-500" : ""}`}>{s?.name ?? `#${e.stand_id}`}</span>
                      {e.erledigt_am && <Check className="h-7 w-7 shrink-0 text-emerald-600" />}
                    </div>
                    {darfPflegen && !e.erledigt_am && (
                      <div className="flex items-center justify-between gap-1">
                        <button className={rundKnopf} disabled={i === 0} onClick={() => verschieben(einfachListe, i, -1)} aria-label="↑">
                          <ArrowUp className="h-5 w-5" />
                        </button>
                        <button className={rundKnopf} disabled={i === einfachListe.length - 1} onClick={() => verschieben(einfachListe, i, 1)} aria-label="↓">
                          <ArrowDown className="h-5 w-5" />
                        </button>
                        <button
                          className={rundKnopf}
                          onClick={() =>
                            aendern(e, {
                              halbtag: e.halbtag === "NM" ? "VM" : "NM",
                              reihenfolge: 999,
                            })
                          }
                          aria-label="VM/NM"
                        >
                          {e.halbtag === "NM" ? <Sun className="h-5 w-5 text-amber-500" /> : <Moon className="h-5 w-5 text-indigo-500" />}
                        </button>
                        <button className={`${rundKnopf} gap-0.5 ${tourStil(e.tour === 2 ? 1 : 2).text}`} onClick={() => aendern(e, { tour: e.tour === 2 ? 1 : 2, reihenfolge: 999 })} aria-label="LKW">
                          <Truck className="h-5 w-5" />
                          <span className="text-sm font-bold">{e.tour === 2 ? 1 : 2}</span>
                        </button>
                        <button
                          className={rundKnopf}
                          onClick={() =>
                            aendern(e, {
                              datum: datumPlusTageIso(e.datum, -1),
                              reihenfolge: 999,
                            })
                          }
                          aria-label="-1"
                        >
                          <ChevronLeft className="h-6 w-6" />
                        </button>
                        <button
                          className={rundKnopf}
                          onClick={() =>
                            aendern(e, {
                              datum: datumPlusTageIso(e.datum, 1),
                              reihenfolge: 999,
                            })
                          }
                          aria-label="+1"
                        >
                          <ChevronRight className="h-6 w-6" />
                        </button>
                        <button className={`${rundKnopf} text-beere-600`} onClick={() => entfernen(e, `${s?.name ?? ""}: ${t("huetten.entfernen")}`)} aria-label="X">
                          <X className="h-5 w-5" />
                        </button>
                      </div>
                    )}
                    {darfPflegen && e.erledigt_am && (
                      <button className="self-end text-sm text-neutral-500 underline" onClick={() => erledigtZuruecknehmen(e, `${s?.name ?? ""}: ${t("huetten.zuruecknehmen")}?`)}>
                        {t("huetten.zuruecknehmen")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {/* Einplanen: ein Tipp je Stand */}
          {darfPflegen && tagAnsicht && (
            <section className="flex flex-col gap-2 rounded-2xl border-2 border-linie bg-sand p-3">
              <div className="flex items-center gap-2">
                <Plus className="h-6 w-6 text-emerald-700" />
                <h2 className="text-lg font-semibold">{t("huetten.planen")}</h2>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(["aufbau", "abbau"] as VtHuetteArt[]).map((a) => (
                  <button
                    key={a}
                    onClick={() => setArt(a)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border-2 py-2.5 text-base font-semibold ${
                      art === a ? (a === "aufbau" ? "border-emerald-600 bg-emerald-600 text-white" : "border-orange-500 bg-orange-500 text-white") : "border-linie bg-white text-neutral-600"
                    }`}
                  >
                    {a === "aufbau" ? <ArrowUp className="h-5 w-5" /> : <ArrowDown className="h-5 w-5" />}
                    {t(a === "aufbau" ? "huetten.aufbau" : "huetten.abbau")}
                  </button>
                ))}
              </div>
              <ul className="flex flex-col gap-1.5">
                {einfachOffen.map(({ s, km }) => (
                  <li key={s.id}>
                    <button
                      className="flex w-full items-center gap-3 rounded-xl border-2 border-linie bg-white p-2 text-left active:bg-emerald-50 disabled:opacity-50"
                      disabled={arbeitet}
                      onClick={() => einfachEinplanen(s.id)}
                    >
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${art === "aufbau" ? "bg-emerald-600" : "bg-orange-500"}`}>
                        <Plus className="h-6 w-6" />
                      </span>
                      <span className="min-w-0 flex-1 text-lg font-semibold">{s.name}</span>
                      <span className="shrink-0 text-sm tabular-nums text-neutral-500">{km !== null ? `${km.toLocaleString("de-DE", { maximumFractionDigits: km < 10 ? 1 : 0 })} km` : "⚠"}</span>
                    </button>
                  </li>
                ))}
                {einfachOffen.length === 0 && <li className="p-2 text-center text-neutral-500">✓ {t("huetten.alleeingeplant")}</li>}
              </ul>
            </section>
          )}
        </div>

        <input
          ref={fotoInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(ev) => {
            const datei = ev.target.files?.[0];
            const e = fotoFuer.current;
            if (datei && e) erledigt(e, datei);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={Tent}
        titel={`Hütten ${saison}`}
        beschreibung="Auf- und Abbau der Verkaufshütten: Stände auf Tage legen, Reihenfolge festlegen, vor Ort erledigt melden (Aufbau mit Foto)."
        aktionen={
          <span className="flex flex-wrap items-center gap-2">
            <button className="btn-secondary" onClick={() => setEinfachAn(true)} title="So sieht es der Logistik-Mitarbeiter">
              Einfach-Ansicht
            </button>
            <select
              value={saison}
              onChange={(e) => {
                setMontag(null);
                setSaison(Number(e.target.value));
              }}
            >
              {[planungsSaison() - 1, planungsSaison(), planungsSaison() + 1].map((j) => (
                <option key={j} value={j}>
                  Saison {j}
                </option>
              ))}
            </select>
          </span>
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {meldung && <p className="text-sm text-emerald-700">{meldung}</p>}

      <div className="flex flex-wrap gap-3 text-sm">
        <span className="badge-neutral">
          Aufbau: {zahlen.aufbau.erledigt} von {zahlen.aufbau.geplant} erledigt · {zahlen.aktiv - zahlen.aufbau.geplant} noch nicht eingeplant
        </span>
        <span className="badge-neutral">
          Abbau: {zahlen.abbau.erledigt} von {zahlen.abbau.geplant} erledigt · {zahlen.aktiv - zahlen.abbau.geplant} noch nicht eingeplant
        </span>
      </div>

      {/* Einplanen */}
      {darfPflegen && (
        <details className="rounded border border-linie bg-white p-3" open={!loading && einsaetze.length === 0}>
          <summary className="cursor-pointer text-sm font-semibold text-emerald-900">Stände einplanen</summary>
          <div className="mt-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {(["aufbau", "abbau"] as VtHuetteArt[]).map((a) => (
                <button
                  key={a}
                  className={`rounded border px-3 py-1.5 ${art === a ? "border-emerald-600 bg-emerald-50 font-medium" : "border-linie"}`}
                  onClick={() => {
                    setArt(a);
                    setGewaehlt(new Set());
                  }}
                >
                  {ART_LABEL[a]}
                </button>
              ))}
              <input placeholder="Stand suchen …" value={suche} onChange={(e) => setSuche(e.target.value)} className="w-44" />
              <button className="text-xs underline" onClick={() => setGewaehlt(new Set(offen.map((s) => s.id)))}>
                alle wählen
              </button>
              {gewaehlt.size > 0 && (
                <button className="text-xs underline" onClick={() => setGewaehlt(new Set())}>
                  keine
                </button>
              )}
            </div>
            <ul className="max-h-72 overflow-y-auto rounded border border-linie">
              {offen.map((s) => {
                const ss = saisonVon.get(s.id);
                return (
                  <li key={s.id} className="border-b border-linie last:border-b-0">
                    <label className="flex cursor-pointer items-center gap-2 px-2 py-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-5 w-5"
                        checked={gewaehlt.has(s.id)}
                        onChange={(e) =>
                          setGewaehlt((alt) => {
                            const n = new Set(alt);
                            if (e.target.checked) n.add(s.id);
                            else n.delete(s.id);
                            return n;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1">
                        {s.nummer} {s.name}
                        {s.adresse && <span className="block truncate text-xs text-neutral-500">{s.adresse}</span>}
                      </span>
                      {art === "aufbau" && ss?.eroeffnung && <span className="shrink-0 text-xs text-neutral-500">öffnet {datumKurz(ss.eroeffnung)}</span>}
                      {art === "abbau" && ss?.schluss && <span className="shrink-0 text-xs text-neutral-500">schließt {datumKurz(ss.schluss)}</span>}
                    </label>
                  </li>
                );
              })}
              {offen.length === 0 && <li className="px-2 py-3 text-sm text-neutral-500">Alle Stände sind für den {ART_LABEL[art]} eingeplant.</li>}
            </ul>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select value={zielTag} onChange={(e) => setZielTag(e.target.value)}>
                {tage.map((t) => (
                  <option key={t.datum} value={t.datum}>
                    {t.lang} {datumKurz(t.datum)}
                  </option>
                ))}
              </select>
              <select value={zielHalbtag} onChange={(e) => setZielHalbtag(e.target.value as VtHalbtag)}>
                {HALBTAGE.map((h) => (
                  <option key={h.wert} value={h.wert}>
                    {h.label}
                  </option>
                ))}
              </select>
              <select value={zielTour} onChange={(e) => setZielTour(Number(e.target.value))}>
                {TOUREN.map((n) => (
                  <option key={n} value={n}>
                    LKW {n}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={!gewaehlt.size || arbeitet} onClick={aufTagLegen}>
                {gewaehlt.size} × {ART_LABEL[art]} einplanen
              </button>
            </div>
          </div>
        </details>
      )}

      {/* Woche */}
      {montag && (
        <div className="flex items-center gap-2 text-sm">
          <button className="rounded border border-linie p-1.5" onClick={() => setMontag(datumPlusTageIso(montag, -7))} title="Woche zurück">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="font-semibold">
            KW {kalenderwoche(montag)} · {datumKurz(montag)}–{datumKurz(datumPlusTageIso(montag, 6))}
          </span>
          <button className="rounded border border-linie p-1.5" onClick={() => setMontag(datumPlusTageIso(montag, 7))} title="Woche vor">
            <ChevronRight className="h-4 w-4" />
          </button>
          <button className="btn-secondary px-2 py-1 text-xs" onClick={() => tagWaehlen(heuteIso())}>
            heute
          </button>
        </div>
      )}
      {/* Handy: Tagesleiste */}
      <div className="sticky top-14 z-10 -mx-1 grid grid-cols-7 gap-1 bg-white/95 px-1 py-1 backdrop-blur md:hidden">
        {tage.map((t) => {
          const n = anzahlAm(t.datum);
          const aktiv = t.datum === tagAnsicht;
          return (
            <button
              key={t.datum}
              onClick={() => tagWaehlen(t.datum)}
              className={`flex flex-col items-center rounded border py-1 text-xs ${aktiv ? "border-emerald-600 bg-emerald-600 text-white" : t.datum === heuteIso() ? "border-emerald-500 bg-white" : "border-linie bg-white"}`}
            >
              <span className="font-semibold">{t.kurz}</span>
              <span className={aktiv ? "text-emerald-50" : "text-neutral-500"}>{datumKurz(t.datum)}</span>
              <span className={`mt-0.5 h-4 min-w-4 rounded-full px-1 text-[10px] leading-4 ${n ? (aktiv ? "bg-white text-emerald-800" : "bg-emerald-100 text-emerald-800") : ""}`}>{n || ""}</span>
            </button>
          );
        })}
      </div>
      <div
        className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
        onTouchStart={(ev) =>
          (wischStart.current = {
            x: ev.touches[0].clientX,
            y: ev.touches[0].clientY,
          })
        }
        onTouchEnd={(ev) => {
          const st = wischStart.current;
          wischStart.current = null;
          if (!st || !tagAnsicht || window.matchMedia("(min-width: 768px)").matches) return;
          const dx = ev.changedTouches[0].clientX - st.x;
          const dy = ev.changedTouches[0].clientY - st.y;
          if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) tagWaehlen(datumPlusTageIso(tagAnsicht, dx < 0 ? 1 : -1));
        }}
      >
        {tage.map((t) => {
          const anzahl = anzahlAm(t.datum);
          const heute = t.datum === heuteIso();
          return (
            <section
              key={t.datum}
              className={`${t.datum === tagAnsicht ? "flex" : "hidden md:flex"} min-h-[50vh] flex-col gap-2 rounded border p-2 md:min-h-0 ${heute ? "border-emerald-500" : "border-linie"} ${anzahl ? "bg-sand" : "bg-neutral-50"}`}
            >
              <div className="flex items-baseline gap-2">
                <h3 className="text-sm font-semibold">
                  {t.lang} {datumKurz(t.datum)}
                  {heute && <span className="ml-1 text-xs font-normal text-emerald-700">heute</span>}
                </h3>
                <span className="ml-auto text-xs text-neutral-500">{anzahl ? `${anzahl} Stände` : "frei"}</span>
              </div>
              {anzahl > 0 &&
                HALBTAGE.flatMap((h) => {
                  // mehrere LKWs: je Tour ein eigener Block; sonst nur Tour 1
                  const mehrere = TOUREN.some((n) => n > 1 && fahrt(t.datum, h.wert, n).length > 0);
                  return (mehrere ? TOUREN.filter((n) => fahrt(t.datum, h.wert, n).length > 0) : [1]).map((tour) => {
                    const liste = fahrt(t.datum, h.wert, tour);
                    const route = routeVon(liste);
                    const link = mapsLink(liste);
                    return (
                      <div key={`${h.wert}-${tour}`} className="flex flex-col gap-1.5 border-t border-linie pt-1.5 first:border-t-0 first:pt-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold uppercase tracking-wide text-emerald-900">{h.label}</span>
                          {mehrere && (
                            <span className={`flex items-center gap-0.5 font-semibold ${tourStil(tour).text}`}>
                              <Truck className="h-3.5 w-3.5" /> LKW {tour}
                            </span>
                          )}
                          {liste.length === 0 ? (
                            <span className="text-neutral-400">frei</span>
                          ) : route ? (
                            <span className="text-neutral-600">
                              Hof → letzter Stand: <b>{kmText(route.meter)}</b> · <b>{minutenText(route.sekunden)}</b>
                            </span>
                          ) : hof ? (
                            <span className="text-neutral-400">Route wird berechnet …</span>
                          ) : null}
                          {link && (
                            <a href={link} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 text-emerald-700 underline">
                              <Navigation className="h-3.5 w-3.5" /> Navigation
                            </a>
                          )}
                        </div>
                        {liste.length > 0 && <ul className="flex flex-col gap-2">{liste.map((e, i) => eintrag(e, liste, i))}</ul>}
                      </div>
                    );
                  });
                })}
            </section>
          );
        })}
      </div>

      {/* Vermieter */}
      {siehtVermieter && nichtInformiert.length > 0 && (
        <section className="rounded border border-linie bg-white p-3">
          <h3 className="mb-2 text-sm font-semibold text-emerald-900">Vermieter noch zu informieren ({nichtInformiert.length})</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {nichtInformiert.map((e) => {
              const s = standById.get(e.stand_id);
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-2">
                  <span className="w-24 shrink-0 tabular-nums text-neutral-600">
                    {WOCHENTAGE[(new Date(`${e.datum}T12:00:00Z`).getUTCDay() + 6) % 7].kurz} {datumKurz(e.datum)} {e.halbtag === "NM" ? "NM" : "VM"}
                  </span>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${ART_STIL[e.art]}`}>{ART_LABEL[e.art]}</span>
                  <span className="min-w-[9rem] flex-1">
                    {s ? `${s.nummer} ${s.name}` : `#${e.stand_id}`}
                    {bescheidZeile(e)}
                  </span>
                  {vermieterFeld(e)}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <input
        ref={fotoInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(ev) => {
          const datei = ev.target.files?.[0];
          const e = fotoFuer.current;
          if (datei && e) erledigt(e, datei);
        }}
      />
      {grossFoto && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4" onClick={() => setGrossFoto(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={grossFoto} alt="Foto der Hütte" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </div>
  );
}
