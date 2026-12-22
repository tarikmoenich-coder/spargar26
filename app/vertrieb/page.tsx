"use client";

// Vertrieb → Stände (Vertriebsplanung V1, docs/vertriebsplanung-plan.md).
// Stammdaten der Verkaufsstände mit Öffnungszeiten je Wochentag und Halbtag
// (Vormittag/Nachmittag). Uhrzeiten sind je Stand UND je Wochentag
// verschieden (Nutzer-Vorgabe 2026-11-25). Rechte: lesen admin/hr/
// lohnabrechnung/management/pruefer, pflegen admin/hr - jeweils nur mit
// Bereich Vertrieb (vt_darf()).

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ImageIcon, Store } from "lucide-react";
import StandBildDialog from "@/components/StandBildDialog";
import { standbildUrls } from "@/lib/standbild";
import { getSupabaseClient } from "@/lib/supabase/client";
import { ladeAlleMitFehler } from "@/lib/ladeAlle";
import { useProfile } from "@/lib/useProfile";
import { darf, vertriebStartseite } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtFeiertag, VtHalbtag, VtHuetteEinsatz, VtStand, VtStandSaison, VtStandZeit, VtTagAenderung, VtTour, VtTourStand } from "@/lib/types";
import { googleAktualitaet, googleSollBerechnen, type GoogleAktualitaet, type GoogleIst } from "@/lib/googleAbgleich";
import { datumKurz } from "@/lib/tagesplan";
import {
  HALBTAGE,
  WOCHENTAGE,
  fahrerStandId,
  koordinatenLesen,
  planungsSaison,
  tourTitel,
  zeitInput,
  zeitKurz,
} from "@/lib/vertrieb";
import { sucheNormal } from "@/lib/suche";

type ZeitFeld = { offen: boolean; von: string; bis: string };
type ZeitRaster = Record<string, ZeitFeld>; // Schlüssel "1-VM"

interface StandForm {
  nummer: string;
  name: string;
  adresse: string;
  koordinaten: string;
  radius_m: string;
  ausladen_min: string;
  aktiv: boolean;
  notiz: string;
  // Standmieten (Migration 2026-12-22): Region, z. B. Gebiet eines Vertrieblers
  region: string;
  zeiten: ZeitRaster;
  // Eröffnung/Schluss in der Planungs-Saison (leer = ganze Saison)
  eroeffnung: string;
  schluss: string;
  // Paket 4: zugeordnetes Firmenhandy (id als Text, leer = keins)
  handy: string;
}

const STANDARD_ZEIT: Record<VtHalbtag, { von: string; bis: string }> = {
  VM: { von: "08:00", bis: "13:00" },
  NM: { von: "13:00", bis: "18:00" },
};

function schluessel(tag: number, halbtag: VtHalbtag) {
  return `${tag}-${halbtag}`;
}

function leeresRaster(): ZeitRaster {
  const r: ZeitRaster = {};
  for (const t of WOCHENTAGE)
    for (const h of HALBTAGE) r[schluessel(t.nr, h.wert)] = { offen: false, ...STANDARD_ZEIT[h.wert] };
  return r;
}

function leereForm(naechsteNummer: number): StandForm {
  return {
    nummer: String(naechsteNummer),
    name: "",
    adresse: "",
    koordinaten: "",
    radius_m: "100",
    ausladen_min: "15",
    aktiv: true,
    notiz: "",
    region: "",
    zeiten: leeresRaster(),
    eroeffnung: "",
    schluss: "",
    handy: "",
  };
}

type Handy = { id: number; nummer: string; stand_id: number | null };

function telLink(nummer: string): string {
  return `tel:${nummer.replace(/[^0-9+]/g, "")}`;
}

function ausStand(s: VtStand, zeiten: VtStandZeit[], ss: VtStandSaison | undefined, handys: Handy[]): StandForm {
  const raster = leeresRaster();
  for (const z of zeiten.filter((z) => z.stand_id === s.id))
    raster[schluessel(z.wochentag, z.halbtag)] = { offen: true, von: zeitInput(z.von), bis: zeitInput(z.bis) };
  return {
    nummer: String(s.nummer),
    name: s.name,
    adresse: s.adresse ?? "",
    koordinaten: s.lat != null && s.lng != null ? `${s.lat}, ${s.lng}` : "",
    radius_m: String(s.radius_m),
    ausladen_min: String(s.ausladen_min ?? 15),
    aktiv: s.aktiv,
    notiz: s.notiz ?? "",
    region: s.region ?? "",
    zeiten: raster,
    eroeffnung: ss?.eroeffnung ?? "",
    schluss: ss?.schluss ?? "",
    handy: String(handys.find((h) => h.stand_id === s.id)?.id ?? ""),
  };
}

export default function VertriebStaendePage() {
  const { profile } = useProfile();
  const darfPflegen = darf(profile, "vertrieb.planung:S");
  // Position/Radius nur Admin und Management (Nutzer 2026-11-26), sonst über
  // die Karte (/vertrieb/karte). HR pflegt Name, Adresse, Zeiten.
  const darfPosition = darf(profile, "vertrieb.planung:S");

  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [touren, setTouren] = useState<VtTour[]>([]);
  const [tourStaende, setTourStaende] = useState<VtTourStand[]>([]);
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  const saison = planungsSaison();
  // Spalte "geöffnet": ab–bis der Planungssaison; ohne Eintrag = ganze Saison
  // Paket 6: Stand der Hütte (geplant / steht / abgebaut) für die Vermieter-Info
  const huetteZelle = (standId: number) => {
    const auf = huetten.find((h) => h.stand_id === standId && h.art === "aufbau");
    const ab = huetten.find((h) => h.stand_id === standId && h.art === "abbau");
    const kurz = (iso: string) => datumKurz(iso.slice(0, 10));
    const zeile = (h: VtHuetteEinsatz | undefined, text: [string, string]) =>
      h ? (
        <div className={h.erledigt_am ? "text-emerald-700" : "text-neutral-600"}>
          {h.erledigt_am ? `${text[1]} ${kurz(h.erledigt_am)}` : `${text[0]} ${kurz(h.datum)}`}
          {h.vermieter_informiert_am ? <span title="Vermieter informiert"> ✉</span> : !h.erledigt_am ? <span className="text-amber-700" title="Vermieter noch nicht informiert"> ✉?</span> : null}
        </div>
      ) : null;
    if (!auf && !ab) return <span className="text-neutral-400">—</span>;
    return (
      <Link href="/vertrieb/huetten" className="block hover:underline">
        {ab?.erledigt_am ? zeile(ab, ["Abbau", "abgebaut"]) : (
          <>
            {zeile(auf, ["Aufbau", "steht seit"])}
            {zeile(ab, ["Abbau", "abgebaut"])}
          </>
        )}
      </Link>
    );
  };
  const geoeffnetZelle = (standId: number) => {
    const ss = standSaison.find((x) => x.stand_id === standId && x.saison_jahr === saison);
    if (!ss || (!ss.eroeffnung && !ss.schluss)) return <span className="text-neutral-400">ganze Saison</span>;
    if (ss.eroeffnung && ss.schluss) return `${datumKurz(ss.eroeffnung)}–${datumKurz(ss.schluss)}`;
    return ss.eroeffnung ? `ab ${datumKurz(ss.eroeffnung)}` : `bis ${datumKurz(ss.schluss!)}`;
  };
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [nurAktive, setNurAktive] = useState(true);
  const [region, setRegion] = useState("");

  // Bearbeiten: null = zu, "neu" = Neuanlage, sonst id
  const [bearbeite, setBearbeite] = useState<number | "neu" | null>(null);
  // Standbild (Nutzer 2026-12-05)
  const [bildUrls, setBildUrls] = useState<Map<string, string>>(new Map());
  const [bildFuer, setBildFuer] = useState<VtStand | null>(null);
  const [form, setForm] = useState<StandForm>(leereForm(1));
  const [speichert, setSpeichert] = useState(false);
  const [alleAusladen, setAlleAusladen] = useState("15");
  const [formFehler, setFormFehler] = useState<string | null>(null);
  // Paket 4: Firmenhandys (nur Nummer + Stand, über vt_firmenhandys)
  const [handys, setHandys] = useState<Handy[]>([]);
  const [abSync, setAbSync] = useState<string | null>(null);
  // Paket 6: Hütten Auf-/Abbau der Planungs-Saison
  const [huetten, setHuetten] = useState<VtHuetteEinsatz[]>([]);
  // Aktualität bei Google (Nutzer 2026-12-04): zuletzt gelesener Google-Stand
  // gegen die aktuellen Zeiten. null = Tabelle fehlt / kein Recht -> Spalte aus.
  const [gIst, setGIst] = useState<GoogleIst[] | null>(null);
  const [gSaison, setGSaison] = useState<VtStandSaison[]>([]);
  const [gFeiertage, setGFeiertage] = useState<VtFeiertag[]>([]);
  const [gAenderungen, setGAenderungen] = useState<VtTagAenderung[]>([]);
  const [gAuto, setGAuto] = useState(false);
  const router = useRouter();
  // Nur Hütten-Recht (Logistik): direkt zur Hütten-Seite
  useEffect(() => {
    const ziel = vertriebStartseite(profile);
    if (ziel) router.replace(ziel.href);
  }, [profile, router]);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [s, z, t, ts, ss, fh, hu] = await Promise.all([
      sb.from("vt_stand").select("*").order("nummer"),
      ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").order("id").range(von, bis)),
      sb.from("vt_tour").select("*").order("nummer"),
      sb.from("vt_tour_stand").select("*"),
      sb.from("vt_stand_saison").select("*").eq("saison_jahr", planungsSaison()),
      sb.rpc("vt_firmenhandys"),
      sb.from("vt_huette_einsatz").select("*").eq("saison_jahr", planungsSaison()),
    ]);
    setHuetten(hu.error ? [] : ((hu.data as VtHuetteEinsatz[]) ?? []));
    setHandys(fh.error ? [] : ((fh.data as Handy[]) ?? []));
    const err = s.error ?? z.error ?? t.error ?? ts.error;
    setFehler(err ? err.message : null);
    setStaende((s.data as VtStand[]) ?? []);
    setBildUrls(await standbildUrls(sb, ((s.data as VtStand[]) ?? []).map((x) => x.bild_pfad)));
    setZeiten((z.data as VtStandZeit[]) ?? []);
    setTouren((t.data as VtTour[]) ?? []);
    setTourStaende((ts.data as VtTourStand[]) ?? []);
    setStandSaison(ss.error ? [] : ((ss.data as VtStandSaison[]) ?? []));
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const heute = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const ladeGoogle = useCallback(async () => {
    const sb = getSupabaseClient();
    const jahr = Number(heute.slice(0, 4));
    const [gi, ss, f, a, au] = await Promise.all([
      sb.from("vt_google_ist").select("*"),
      sb.from("vt_stand_saison").select("*").in("saison_jahr", [jahr, jahr + 1]),
      sb.from("vt_feiertag").select("*").gte("datum", heute),
      sb.from("vt_tag_aenderung").select("*").gte("datum", heute).eq("geschlossen", true),
      sb.from("google_auto").select("aktiv").maybeSingle(),
    ]);
    if (gi.error) return setGIst(null);
    setGIst((gi.data as GoogleIst[]) ?? []);
    setGSaison((ss.data as VtStandSaison[]) ?? []);
    setGFeiertage((f.data as VtFeiertag[]) ?? []);
    setGAenderungen((a.data as VtTagAenderung[]) ?? []);
    setGAuto(!au.error && !!(au.data as { aktiv?: boolean } | null)?.aktiv);
  }, [heute]);
  // nach jedem Neuladen der Stände (z. B. nach dem Speichern) mit auffrischen
  useEffect(() => {
    ladeGoogle();
  }, [ladeGoogle, staende]);

  const googleJeStand = useMemo(() => {
    const m = new Map<number, GoogleAktualitaet & { ohneZeiten: boolean }>();
    if (!gIst) return m;
    const istJe = new Map(gIst.map((x) => [x.stand_id, x]));
    for (const s of staende) {
      if (!s.aktiv) continue;
      const zs = zeiten.filter((z) => z.stand_id === s.id);
      const { soll } = googleSollBerechnen({
        heute,
        zeiten: zs,
        standSaison: gSaison.filter((x) => x.stand_id === s.id),
        feiertage: gFeiertage,
        aenderungen: gAenderungen.filter((x) => x.stand_id === s.id),
      });
      m.set(s.id, { ...googleAktualitaet(s.google_id, istJe.get(s.id), soll, heute), ohneZeiten: zs.length === 0 });
    }
    return m;
  }, [gIst, staende, zeiten, gSaison, gFeiertage, gAenderungen, heute]);

  const zeitenJeStand = useMemo(() => {
    const m = new Map<number, Map<string, VtStandZeit>>();
    for (const z of zeiten) {
      if (!m.has(z.stand_id)) m.set(z.stand_id, new Map());
      m.get(z.stand_id)!.set(schluessel(z.wochentag, z.halbtag), z);
    }
    return m;
  }, [zeiten]);

  const tourVon = useCallback(
    (standId: number, tagesart: "MO_SA" | "SO") => {
      const ts = tourStaende.find((x) => x.stand_id === standId && x.tagesart === tagesart);
      if (!ts) return null;
      const t = touren.find((x) => x.id === ts.tour_id);
      if (!t) return null;
      const fs = fahrerStandId(tourStaende.filter((x) => x.tour_id === t.id));
      return { tour: t, pos: ts.reihenfolge, nurWare: ts.nur_ware, fahrerStand: fs != null ? staende.find((s) => s.id === fs)?.name ?? null : null };
    },
    [tourStaende, touren, staende]
  );

  const sichtbar = useMemo(() => {
    const q = sucheNormal(suche);
    return staende.filter(
      (s) =>
        (!nurAktive || s.aktiv) &&
        (!region || (region === "-" ? !s.region : s.region === region)) &&
        (!q ||
          String(s.nummer) === q ||
          sucheNormal(s.name).includes(q) ||
          sucheNormal(s.adresse ?? "").includes(q))
    );
  }, [staende, suche, nurAktive, region]);
  const regionen = useMemo(
    () => Array.from(new Set(staende.map((s) => s.region).filter((r): r is string => !!r))).sort((a, b) => a.localeCompare(b, "de")),
    [staende]
  );

  function googleZelle(s: VtStand) {
    const g = googleJeStand.get(s.id);
    if (!g || g.art === "ohne") {
      return (
        <span className="text-neutral-400" title="Keinem Google-Standort zugeordnet (Vertrieb → Google)">
          —
        </span>
      );
    }
    if (g.art === "ungeprueft") {
      return (
        <Link href="/vertrieb/google" className="text-neutral-400 hover:underline" title="Noch nicht bei Google gelesen - Google-Seite öffnen">
          nicht geprüft
        </Link>
      );
    }
    const stand = g.geprueft_am ? new Date(g.geprueft_am) : null;
    const alt = stand ? Date.now() - stand.getTime() > 36 * 3600e3 : false;
    const wann = stand ? stand.toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const titel = [`Bei Google geprüft am ${wann} Uhr`, ...g.details].join("\n");
    return (
      <Link href="/vertrieb/google" title={titel} className="block leading-tight hover:underline">
        {g.art === "aktuell" ? (
          <span className="text-neutral-500">✓ aktuell</span>
        ) : (
          <>
            <span className="badge-warn">weicht ab</span>
            <span className="mt-0.5 block text-neutral-500">{g.kurz}</span>
            {gAuto && !g.ohneZeiten && <span className="block text-neutral-400">wird um 5 Uhr übertragen</span>}
            {g.ohneZeiten && <span className="block text-neutral-400">keine Zeiten eingetragen</span>}
          </>
        )}
        {alt && <span className="block text-neutral-400">geprüft {wann}</span>}
      </Link>
    );
  }

  // Ausladezeit für alle Stände auf einmal (Nutzer 2026-12-03)
  async function ausladenFuerAlle() {
    const min = Math.round(Number(alleAusladen));
    if (!Number.isFinite(min) || min < 0 || min > 120) {
      setFehler("Ausladezeit: 0 bis 120 Minuten.");
      return;
    }
    if (!window.confirm(`Ausladezeit bei allen ${staende.length} Ständen auf ${min} min setzen? Einzeln eingestellte Werte werden überschrieben.`)) return;
    setSpeichert(true);
    const { error } = await getSupabaseClient().from("vt_stand").update({ ausladen_min: min }).gte("id", 0);
    setSpeichert(false);
    setFehler(error ? error.message : null);
    await load();
  }

  function neu() {
    const max = staende.reduce((m, s) => Math.max(m, s.nummer), 0);
    setForm(leereForm(max + 1));
    setFormFehler(null);
    setBearbeite("neu");
  }

  function bearbeiten(s: VtStand) {
    setForm(ausStand(s, zeiten, standSaison.find((x) => x.stand_id === s.id), handys));
    setFormFehler(null);
    setBearbeite(s.id);
  }

  function zeitSetzen(tag: number, halbtag: VtHalbtag, teil: Partial<ZeitFeld>) {
    const k = schluessel(tag, halbtag);
    setForm((f) => ({ ...f, zeiten: { ...f.zeiten, [k]: { ...f.zeiten[k], ...teil } } }));
  }

  // Montag auf Dienstag-Samstag übertragen (Sonntag bleibt eigen).
  function montagUebertragen() {
    setForm((f) => {
      const z = { ...f.zeiten };
      for (const tag of [2, 3, 4, 5, 6])
        for (const h of HALBTAGE) z[schluessel(tag, h.wert)] = { ...f.zeiten[schluessel(1, h.wert)] };
      return { ...f, zeiten: z };
    });
  }

  // Paket 4: Adressbuch "Vertrieb" in Nextcloud neu schreiben (Server-Route)
  async function adressbuchSync() {
    setAbSync("… wird aktualisiert");
    const { data } = await getSupabaseClient().auth.getSession();
    try {
      const res = await fetch("/api/vertrieb-adressbuch", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body: JSON.stringify({ saison }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setAbSync(`Fehler: ${j.error ?? res.status}`);
      setAbSync(
        `Adressbuch aktualisiert: ${j.staende} Stände, ${j.personen} Verkäufer${j.geloescht ? `, ${j.geloescht} alte Kontakte entfernt` : ""}${
          j.fehler ? ` · ${j.fehler} Fehler${j.fehlerText?.length ? ` (${j.fehlerText.join("; ")})` : ""}` : ""
        }`
      );
    } catch (err) {
      setAbSync(`Fehler: ${err instanceof Error ? err.message : "unbekannt"}`);
    }
  }

  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    setFormFehler(null);
    const nummer = Number(form.nummer);
    if (!Number.isInteger(nummer) || nummer <= 0) return setFormFehler("Standnummer muss eine positive ganze Zahl sein.");
    if (!form.name.trim()) return setFormFehler("Name fehlt.");
    let koord: { lat: number; lng: number } | null = null;
    if (darfPosition && form.koordinaten.trim()) {
      koord = koordinatenLesen(form.koordinaten);
      if (!koord) return setFormFehler('Koordinaten nicht lesbar - bitte als "50.123, 8.654" eingeben.');
    }
    if (form.eroeffnung && form.schluss && form.schluss < form.eroeffnung) return setFormFehler("„geöffnet bis“ liegt vor „geöffnet ab“.");
    const offen = Object.entries(form.zeiten).filter(([, z]) => z.offen);
    for (const [k, z] of offen) {
      if (!z.von || !z.bis || z.bis <= z.von) {
        const [tag, h] = k.split("-");
        const tn = WOCHENTAGE.find((w) => w.nr === Number(tag))!.lang;
        return setFormFehler(`${tn} ${h === "VM" ? "Vormittag" : "Nachmittag"}: "bis" muss nach "von" liegen.`);
      }
    }

    setSpeichert(true);
    const sb = getSupabaseClient();
    const daten = {
      nummer,
      name: form.name.trim(),
      adresse: form.adresse.trim() || null,
      ...(darfPosition
        ? { lat: koord?.lat ?? null, lng: koord?.lng ?? null, radius_m: Number(form.radius_m) || 100 }
        : {}),
      aktiv: form.aktiv,
      notiz: form.notiz.trim() || null,
      region: form.region.trim() || null,
      ausladen_min: Math.min(120, Math.max(0, Math.round(Number(form.ausladen_min) || 0))),
    };
    const res =
      bearbeite === "neu"
        ? await sb.from("vt_stand").insert(daten).select("id").single()
        : await sb.from("vt_stand").update(daten).eq("id", bearbeite as number).select("id").single();
    if (res.error) {
      setSpeichert(false);
      return setFormFehler(
        res.error.code === "23505" ? `Standnummer ${nummer} ist schon vergeben.` : res.error.message
      );
    }
    const standId = (res.data as { id: number }).id;

    // Firmenhandy des Stands (nur wenn geändert)
    const altHandy = String(handys.find((h) => h.stand_id === standId)?.id ?? "");
    if (form.handy !== altHandy) {
      const r = await sb.rpc("vt_firmenhandy_stand_setzen", { p_stand: standId, p_handy: form.handy ? Number(form.handy) : null });
      if (r.error) {
        setSpeichert(false);
        return setFormFehler(`Stand gespeichert, Telefon nicht: ${r.error.message}`);
      }
    }

    // Eröffnung/Schluss der Saison: beide leer = ganze Saison (Zeile weg)
    const altSaison = standSaison.find((x) => x.stand_id === standId);
    if (form.eroeffnung || form.schluss) {
      const up = await sb
        .from("vt_stand_saison")
        .upsert(
          { stand_id: standId, saison_jahr: saison, eroeffnung: form.eroeffnung || null, schluss: form.schluss || null, geaendert_am: new Date().toISOString() },
          { onConflict: "stand_id,saison_jahr" }
        );
      if (up.error) {
        setSpeichert(false);
        return setFormFehler(`Stand gespeichert, Eröffnung/Schluss nicht: ${up.error.message}`);
      }
    } else if (altSaison) {
      const del = await sb.from("vt_stand_saison").delete().eq("id", altSaison.id);
      if (del.error) {
        setSpeichert(false);
        return setFormFehler(`Stand gespeichert, Eröffnung/Schluss nicht entfernt: ${del.error.message}`);
      }
    }

    // Öffnungszeiten: erst geöffnete Halbtage schreiben, dann die übrigen
    // löschen - schlägt das Schreiben fehl, bleibt der alte Stand erhalten.
    const zeilen = offen.map(([k, z]) => {
      const [tag, h] = k.split("-");
      return { stand_id: standId, wochentag: Number(tag), halbtag: h, von: z.von, bis: z.bis };
    });
    if (zeilen.length) {
      const up = await sb.from("vt_stand_zeit").upsert(zeilen, { onConflict: "stand_id,wochentag,halbtag" });
      if (up.error) {
        setSpeichert(false);
        return setFormFehler(`Stand gespeichert, Öffnungszeiten nicht: ${up.error.message}`);
      }
    }
    const offenKeys = new Set(offen.map(([k]) => k));
    const weg = zeiten
      .filter((z) => z.stand_id === standId && !offenKeys.has(schluessel(z.wochentag, z.halbtag)))
      .map((z) => z.id);
    if (weg.length) {
      const del = await sb.from("vt_stand_zeit").delete().in("id", weg);
      if (del.error) {
        setSpeichert(false);
        return setFormFehler(`Geschlossene Halbtage nicht entfernt: ${del.error.message}`);
      }
    }
    setSpeichert(false);
    setBearbeite(null);
    load();
  }

  async function loeschen() {
    if (typeof bearbeite !== "number") return;
    const s = staende.find((x) => x.id === bearbeite);
    if (!s) return;
    if (!confirm(`Stand ${s.nummer} "${s.name}" endgültig löschen? (Besser: auf inaktiv setzen.)`)) return;
    const { error } = await getSupabaseClient().from("vt_stand").delete().eq("id", s.id);
    if (error) return setFormFehler(error.message);
    setBearbeite(null);
    load();
  }

  const formular = bearbeite !== null && darfPflegen && (
    <form onSubmit={speichern} className="card flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-emerald-900">
          {bearbeite === "neu" ? "Neuer Stand" : `Stand ${form.nummer} bearbeiten`}
        </h2>
        <button type="button" className="btn-secondary" onClick={() => setBearbeite(null)}>
          Schließen
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm">
          Nr.
          <input type="number" min={1} required value={form.nummer} onChange={(e) => setForm({ ...form, nummer: e.target.value })} />
        </label>
        <label className="col-span-1 flex flex-col gap-1 text-sm sm:col-span-3">
          Name
          <input required placeholder="z.B. Darmstadt Rewe" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          Adresse
          <input value={form.adresse} onChange={(e) => setForm({ ...form, adresse: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm" title="Minuten zum Aus- und Einladen an diesem Halt, bevor das Auto weiterfährt - zählt in die Ankunftszeiten der folgenden Stände">
          Ausladen (min)
          <input type="number" min={0} max={120} value={form.ausladen_min} onChange={(e) => setForm({ ...form, ausladen_min: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm" title="Firmenhandy, das an diesem Stand liegt (Nummernpool unter Personal → Firmenhandys)">
          Telefon (Firmenhandy)
          <select value={form.handy} onChange={(e) => setForm({ ...form, handy: e.target.value })}>
            <option value="">— keins —</option>
            {handys
              .filter((h) => h.stand_id === null || String(h.id) === form.handy || h.stand_id === (typeof bearbeite === "number" ? bearbeite : -1))
              .map((h) => (
                <option key={h.id} value={String(h.id)}>
                  {h.nummer}
                </option>
              ))}
          </select>
        </label>
        {darfPosition && (
          <>
        <label className="flex flex-col gap-1 text-sm">
          Koordinaten
          <input
            placeholder="50.123, 8.654"
            title="Aus Google Maps: Rechtsklick auf den Stand -> Koordinaten kopieren"
            value={form.koordinaten}
            onChange={(e) => setForm({ ...form, koordinaten: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          GPS-Radius (m)
          <input type="number" min={10} max={2000} value={form.radius_m} onChange={(e) => setForm({ ...form, radius_m: e.target.value })} />
        </label>
          </>
        )}
        <label className="flex flex-col gap-1 text-sm" title="Region bzw. Gebiet, z. B. Name des zuständigen Vertrieblers - zum Filtern der Ständeliste">
          Region
          <input list="vt-regionen" maxLength={60} value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
          <datalist id="vt-regionen">
            {regionen.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          Notiz
          <input value={form.notiz} onChange={(e) => setForm({ ...form, notiz: e.target.value })} />
        </label>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={form.aktiv} onChange={(e) => setForm({ ...form, aktiv: e.target.checked })} />
          aktiv
        </label>
        <label className="flex flex-col gap-1 text-sm" title="Nur nötig, wenn der Stand später als die anderen aufmacht - leer = ganze Saison">
          Saison {saison}: geöffnet ab
          <input type="date" value={form.eroeffnung} onChange={(e) => setForm({ ...form, eroeffnung: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm" title="Nur nötig, wenn der Stand früher als die anderen schließt - leer = ganze Saison">
          geöffnet bis (letzter Tag)
          <input type="date" value={form.schluss} onChange={(e) => setForm({ ...form, schluss: e.target.value })} />
        </label>
        <p className="col-span-2 self-end text-xs text-neutral-500">
          Leer lassen = ganze Saison. Vorher/nachher ist der Stand in Woche und Tagesplan zu und fällt aus seiner Tour.
        </p>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Öffnungszeiten</h3>
          <button type="button" className="btn-secondary text-xs" onClick={montagUebertragen}>
            Montag auf Di–Sa übertragen
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Tag</th>
                {HALBTAGE.map((h) => (
                  <th key={h.wert}>{h.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {WOCHENTAGE.map((t) => (
                <tr key={t.nr}>
                  <td className="font-medium">{t.kurz}</td>
                  {HALBTAGE.map((h) => {
                    const z = form.zeiten[schluessel(t.nr, h.wert)];
                    return (
                      <td key={h.wert}>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            title="geöffnet"
                            checked={z.offen}
                            onChange={(e) => zeitSetzen(t.nr, h.wert, { offen: e.target.checked })}
                          />
                          <input
                            type="time"
                            className="w-24"
                            disabled={!z.offen}
                            value={z.von}
                            onChange={(e) => zeitSetzen(t.nr, h.wert, { von: e.target.value })}
                          />
                          <span className="text-neutral-400">–</span>
                          <input
                            type="time"
                            className="w-24"
                            disabled={!z.offen}
                            value={z.bis}
                            onChange={(e) => zeitSetzen(t.nr, h.wert, { bis: e.target.value })}
                          />
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn" disabled={speichert}>
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        {bearbeite !== "neu" && (
          <button type="button" className="btn-danger" onClick={loeschen}>
            Löschen
          </button>
        )}
        {formFehler && <span className="text-sm text-beere-600">{formFehler}</span>}
      </div>
    </form>
  );

  return (
    <div className="flex flex-col gap-6">
      <VertriebTabs />
      <PageHeader
        icon={Store}
        titel="Stände"
        beschreibung="Verkaufsstände mit Öffnungszeiten je Wochentag (Vormittag / Nachmittag) und Tour-Zuordnung."
        aktionen={
          darfPflegen && (
            <div className="flex flex-wrap gap-2">
              <Link href="/vertrieb/import" className="btn-secondary">
                Ständeliste importieren
              </Link>
              <button className="btn" onClick={neu}>
                Neuer Stand
              </button>
            </div>
          )
        }
      />

      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {bearbeite === "neu" && formular}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <input placeholder="Suchen (Nr., Name, Adresse)" value={suche} onChange={(e) => setSuche(e.target.value)} />
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={nurAktive} onChange={(e) => setNurAktive(e.target.checked)} />
          nur aktive
        </label>
        {regionen.length > 0 && (
          <select value={region} onChange={(e) => setRegion(e.target.value)} title="Nach Region filtern">
            <option value="">alle Regionen</option>
            {regionen.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value="-">ohne Region</option>
          </select>
        )}
        <span className="text-neutral-500">
          {sichtbar.length} von {staende.length} Ständen
        </span>
        {darfPflegen && staende.length > 0 && (
          <button className="btn-secondary" disabled={!!abSync && abSync.startsWith("…")} onClick={adressbuchSync} title="Stände mit Firmenhandy und Privatnummern der Verkäufer ins Nextcloud-Adressbuch „Vertrieb“ (nur Vertriebs-/Logistik-Handys)">
            Adressbuch Vertrieb aktualisieren
          </button>
        )}
        {abSync && <span className="text-xs text-neutral-600">{abSync}</span>}
        {darfPflegen && staende.length > 0 && (
          <span className="ml-auto flex items-center gap-1.5">
            Ausladezeit für alle:
            <input type="number" min={0} max={120} value={alleAusladen} onChange={(e) => setAlleAusladen(e.target.value)} className="w-16" />
            min
            <button className="btn-secondary" disabled={speichert} onClick={ausladenFuerAlle}>
              setzen
            </button>
          </span>
        )}
      </div>

      {!loading && staende.length === 0 ? (
        <EmptyState
          icon={Store}
          text="Noch keine Stände angelegt."
          hinweis={darfPflegen ? "Ständeliste aus dem Google-Unternehmensprofil importieren oder Stände einzeln anlegen." : undefined}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Nr.</th>
                <th>Name</th>
                <th>Tour Mo–Sa</th>
                <th>Tour So</th>
                <th title={`Saison ${saison}: geöffnet ab / bis (leer = ganze Saison)`}>geöffnet {saison}</th>
                <th title="Minuten zum Aus- und Einladen an diesem Halt">Ausladen</th>
                <th title={`Hütte ${saison}: Aufbau / Abbau`}>Hütte</th>
                <th>Telefon</th>
                {WOCHENTAGE.map((t) => (
                  <th key={t.nr} className="text-center">
                    {t.kurz}
                  </th>
                ))}
                <th>GPS</th>
                {gIst && <th title="Stimmt das Google-Unternehmensprofil mit den Zeiten hier überein?">Google</th>}
                {darfPflegen && <th></th>}
              </tr>
            </thead>
            <tbody>
              {sichtbar.map((s) => {
                const zs = zeitenJeStand.get(s.id);
                const tourZelle = (ta: "MO_SA" | "SO") => {
                  const t = tourVon(s.id, ta);
                  return t ? (
                    <span>
                      <span title={tourTitel(t.tour, t.fahrerStand)}>Tour {t.tour.nummer}</span>
                      <span className="text-neutral-500"> · {t.pos}.</span>
                      {t.nurWare && <span className="badge-neutral ml-1">nur Ware</span>}
                    </span>
                  ) : (
                    <span className="text-neutral-400">—</span>
                  );
                };
                return (
                  <Fragment key={s.id}>
                    <tr className={s.aktiv ? "" : "opacity-50"}>
                      <td className="font-medium">{s.nummer}</td>
                      <td>
                        <div className="flex items-center gap-2">
                          {(() => {
                            const url = s.bild_pfad ? bildUrls.get(s.bild_pfad) : null;
                            const inhalt = url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={url} alt="" className="h-9 w-12 rounded object-cover" />
                            ) : (
                              <span className="flex h-9 w-12 items-center justify-center rounded border border-dashed border-linie text-neutral-300">
                                <ImageIcon className="h-4 w-4" />
                              </span>
                            );
                            return darfPflegen ? (
                              <button className="shrink-0" onClick={() => setBildFuer(s)} title={url ? "Standbild ändern" : "Standbild aus Google wählen"}>
                                {inhalt}
                              </button>
                            ) : url ? (
                              <span className="shrink-0">{inhalt}</span>
                            ) : null;
                          })()}
                          <div>
                            <Link href={`/vertrieb/stand/${s.id}`} className="hover:underline" title="Aufbau-Hinweise, Vermieter und Miete">
                              {s.name}
                            </Link>
                            {s.region && <span className="ml-1.5 text-xs text-neutral-400">{s.region}</span>}
                            {s.adresse && <div className="text-xs text-neutral-500">{s.adresse}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">{tourZelle("MO_SA")}</td>
                      <td className="whitespace-nowrap">{tourZelle("SO")}</td>
                      <td className="whitespace-nowrap text-xs">{geoeffnetZelle(s.id)}</td>
                      <td className="whitespace-nowrap text-xs tabular-nums">{s.ausladen_min ?? 15} min</td>
                      <td className="whitespace-nowrap text-xs">{huetteZelle(s.id)}</td>
                      <td className="whitespace-nowrap text-xs">
                        {(() => {
                          const h = handys.find((x) => x.stand_id === s.id);
                          return h ? (
                            <a href={telLink(h.nummer)} className="text-emerald-700 hover:underline">
                              {h.nummer}
                            </a>
                          ) : (
                            <span className="text-neutral-400">—</span>
                          );
                        })()}
                      </td>
                      {WOCHENTAGE.map((t) => (
                        <td key={t.nr} className="whitespace-nowrap text-center text-xs leading-tight">
                          {HALBTAGE.map((h) => {
                            const z = zs?.get(schluessel(t.nr, h.wert));
                            return (
                              <div key={h.wert} className={z ? "" : "text-neutral-300"}>
                                {z ? `${zeitKurz(z.von)}–${zeitKurz(z.bis)}` : "zu"}
                              </div>
                            );
                          })}
                        </td>
                      ))}
                      <td>
                        <Link href={`/vertrieb/karte?stand=${s.id}`} title="Auf der Karte zeigen und Position setzen">
                          {s.lat != null ? (
                            <span className="badge-ok">✓ Karte</span>
                          ) : (
                            <span className="badge-warn" title="Koordinaten fehlen - nötig für die GPS-Auswertung">
                              fehlt
                            </span>
                          )}
                        </Link>
                      </td>
                      {gIst && <td className="whitespace-nowrap text-xs">{googleZelle(s)}</td>}
                      {darfPflegen && (
                        <td>
                          <button className="btn-secondary" onClick={() => bearbeiten(s)}>
                            Bearbeiten
                          </button>
                        </td>
                      )}
                    </tr>
                    {bearbeite === s.id && (
                      <tr>
                        <td colSpan={(darfPflegen ? 14 : 13) + (gIst ? 1 : 0)}>{formular}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {bildFuer && (
        <StandBildDialog
          stand={bildFuer}
          aktuellUrl={bildFuer.bild_pfad ? bildUrls.get(bildFuer.bild_pfad) ?? null : null}
          onSchliessen={() => setBildFuer(null)}
          onGeaendert={load}
        />
      )}
    </div>
  );
}
