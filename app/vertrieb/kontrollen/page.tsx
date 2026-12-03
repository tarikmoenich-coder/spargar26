"use client";

// Vertrieb → Kontrollen (Paket 7, docs/vertrieb-anregungen-plan.md).
// Grundgerüst (Nutzer 2026-12-03): Rolle "Kontrolleur" (mehrere Personen),
// Kontrollplan wie bei der Unterkunft - offene Mängel ziehen die nächste
// Kontrolle vor (lib/unterkunft.ts naechsteKontrolle), Kontrolle am Handy
// nach Prüfliste, Mangel nur mit Notiz + Foto. Die Prüfliste selbst ist eine
// versionierte Vorlage und wird zum Schluss gemeinsam ausgearbeitet.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, ClipboardCheck, Navigation, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf, istAdmin } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtKontrollAntwort, VtKontrolle, VtKontrolleVorlage, VtKontrollWert, VtStand, VtStandMangel, VtStandSaison } from "@/lib/types";
import { planungsSaison } from "@/lib/vertrieb";
import { sucheNormal } from "@/lib/suche";
import { bildVerkleinern, naechsteKontrolle, KONTROLL_AMPEL_FARBE, type KontrollAmpel } from "@/lib/unterkunft";

const BUCKET = "vertrieb-fotos";
// Standard-Takt, solange am Stand nichts anderes eingestellt ist
const KONTROLL_TAGE_STANDARD = 14;
const AMPEL_TEXT: Record<KontrollAmpel, string> = {
  keine: "noch nie kontrolliert",
  gruen: "aktuell",
  gelb: "bald fällig",
  rot: "fällig",
};
const WERT_TEXT: Record<VtKontrollWert, string> = { ok: "in Ordnung", mangel: "Mangel", na: "trifft nicht zu" };

function datumDE(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}
function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

type Entwurf = Record<string, { wert: VtKontrollWert | null; notiz: string; datei: File | null; vorschau: string | null }>;

export default function VertriebKontrollenPage() {
  const { profile } = useProfile();
  const darfKontrolle = darf(profile, "vertrieb.kontrolle:S");
  const darfPlanung = darf(profile, "vertrieb.planung:S");
  const darfMangel = darfKontrolle || darfPlanung;

  const [ansicht, setAnsicht] = useState<"plan" | "maengel" | "verlauf" | "liste">("plan");
  const [staende, setStaende] = useState<VtStand[]>([]);
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  const [vorlagen, setVorlagen] = useState<VtKontrolleVorlage[]>([]);
  const [kontrollen, setKontrollen] = useState<VtKontrolle[]>([]);
  const [maengel, setMaengel] = useState<VtStandMangel[]>([]);
  const [namen, setNamen] = useState<Map<string, string>>(new Map());
  const [fotoUrls, setFotoUrls] = useState<Map<string, string>>(new Map());
  const [grossFoto, setGrossFoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [nurFaellig, setNurFaellig] = useState(false);

  // laufende Kontrolle
  const [kontrollStand, setKontrollStand] = useState<number | null>(null);
  const [entwurf, setEntwurf] = useState<Entwurf>({});
  const [gesamtNotiz, setGesamtNotiz] = useState("");
  const [behoben, setBehoben] = useState<Set<number>>(new Set());
  const [speichert, setSpeichert] = useState(false);
  const fotoInput = useRef<HTMLInputElement>(null);
  const fotoFuer = useRef<string | null>(null);

  const [detail, setDetail] = useState<VtKontrolle | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const saison = planungsSaison();
    const [s, ss, v, k, m] = await Promise.all([
      sb.from("vt_stand").select("*").order("nummer"),
      sb.from("vt_stand_saison").select("*").in("saison_jahr", [saison - 1, saison]),
      sb.from("vt_kontrolle_vorlage").select("*").order("version", { ascending: false }),
      sb.from("vt_kontrolle").select("*").order("kontrolliert_am", { ascending: false }).limit(1000),
      sb.from("vt_stand_mangel").select("*").order("gemeldet_am", { ascending: false }).limit(1000),
    ]);
    const err = s.error ?? v.error ?? k.error ?? m.error;
    setFehler(err ? err.message : null);
    setStaende((s.data as VtStand[]) ?? []);
    setStandSaison(ss.error ? [] : ((ss.data as VtStandSaison[]) ?? []));
    setVorlagen((v.data as VtKontrolleVorlage[]) ?? []);
    const kl = (k.data as VtKontrolle[]) ?? [];
    const ml = (m.data as VtStandMangel[]) ?? [];
    setKontrollen(kl);
    setMaengel(ml);
    const ids = [...new Set([...kl.map((x) => x.kontrolleur_id), ...ml.flatMap((x) => [x.gemeldet_von, x.erledigt_von])].filter((x): x is string => !!x))];
    if (ids.length) {
      const { data } = await sb.from("profile_namen").select("id, full_name").in("id", ids);
      setNamen(new Map(((data as { id: string; full_name: string | null }[] | null) ?? []).map((x) => [x.id, x.full_name ?? "?"])));
    }
    setLoading(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const standById = useMemo(() => new Map(staende.map((s) => [s.id, s])), [staende]);
  const vorlage = useMemo(() => vorlagen.find((v) => v.aktiv) ?? null, [vorlagen]);
  const punktText = useCallback(
    (vorlageId: number | null, punktId: string | null) => {
      const v = vorlagen.find((x) => x.id === vorlageId) ?? vorlage;
      return v?.punkte.find((p) => p.id === punktId)?.text ?? punktId ?? "";
    },
    [vorlagen, vorlage]
  );
  const offeneMaengel = useMemo(() => maengel.filter((m) => m.status === "offen"), [maengel]);

  // --- Kontrollplan --------------------------------------------------------------------
  const plan = useMemo(() => {
    const heute = heuteIso();
    const q = sucheNormal(suche);
    return staende
      .filter((s) => s.aktiv)
      .filter((s) => !q || sucheNormal(`${s.nummer} ${s.name} ${s.adresse ?? ""}`).includes(q))
      .map((s) => {
        const tage = s.kontroll_tage ?? KONTROLL_TAGE_STANDARD;
        const letzte = kontrollen.find((k) => k.stand_id === s.id) ?? null;
        const offen = offeneMaengel.filter((m) => m.stand_id === s.id);
        const ss = standSaison.filter((x) => x.stand_id === s.id && x.saison_jahr === Number(heute.slice(0, 4)))[0];
        const zu = !!ss && ((!!ss.eroeffnung && heute < ss.eroeffnung) || (!!ss.schluss && heute > ss.schluss));
        const n = naechsteKontrolle({
          letzteKontrolleAm: letzte?.kontrolliert_am ?? null,
          schwellen: { gruen: Math.max(1, tage - 3), gelb: tage },
          offeneMaengel: offen,
          inNutzung: !zu,
        });
        // noch nie kontrolliert = sofort fällig
        const frist = n.frist ?? (zu ? null : heute);
        return { s, tage, letzte, offen, zu, ampel: n.ampel, frist };
      })
      .filter((x) => !nurFaellig || (x.frist !== null && x.frist <= heute))
      .sort((a, b) => (a.frist ?? "9999").localeCompare(b.frist ?? "9999") || b.offen.length - a.offen.length || a.s.nummer - b.s.nummer);
  }, [staende, kontrollen, offeneMaengel, standSaison, suche, nurFaellig]);

  async function taktSetzen(s: VtStand, wert: string) {
    const n = wert === "" ? null : Math.min(365, Math.max(1, Math.round(Number(wert))));
    const { error } = await getSupabaseClient().from("vt_stand").update({ kontroll_tage: n }).eq("id", s.id);
    if (error) setFehler(error.message);
    load();
  }

  // --- Fotos signieren ------------------------------------------------------------------
  useEffect(() => {
    const pfade = [
      ...maengel.map((m) => m.foto_pfad),
      ...(detail ? Object.values(detail.antworten).map((a) => a.foto_pfad) : []),
    ].filter((x): x is string => !!x && !fotoUrls.has(x));
    if (!pfade.length) return;
    getSupabaseClient()
      .storage.from(BUCKET)
      .createSignedUrls([...new Set(pfade)].slice(0, 200), 3600)
      .then(({ data }) => {
        if (!Array.isArray(data)) return;
        setFotoUrls((alt) => {
          const n = new Map(alt);
          for (const d of data) if (d.path && d.signedUrl) n.set(d.path, d.signedUrl);
          return n;
        });
      });
  }, [maengel, detail, fotoUrls]);

  // --- Kontrolle durchführen -------------------------------------------------------------
  function kontrolleStarten(standId: number) {
    if (!vorlage) return setFehler("Es ist keine Prüfliste aktiv.");
    const e: Entwurf = {};
    for (const p of vorlage.punkte) e[p.id] = { wert: null, notiz: "", datei: null, vorschau: null };
    setEntwurf(e);
    setGesamtNotiz("");
    setBehoben(new Set());
    setMeldung(null);
    setFehler(null);
    setKontrollStand(standId);
    window.scrollTo({ top: 0 });
  }
  function setzePunkt(id: string, patch: Partial<Entwurf[string]>) {
    setEntwurf((alt) => ({ ...alt, [id]: { ...alt[id], ...patch } }));
  }
  const fehlend = vorlage ? vorlage.punkte.filter((p) => {
    const a = entwurf[p.id];
    return !a?.wert || (a.wert === "mangel" && (!a.notiz.trim() || !a.datei));
  }) : [];

  async function kontrolleSpeichern() {
    if (!vorlage || kontrollStand === null) return;
    if (fehlend.length) return setFehler(`Noch offen: ${fehlend.map((p) => p.text).join(" · ")} (bei Mangel: Notiz und Foto)`);
    setSpeichert(true);
    setFehler(null);
    const sb = getSupabaseClient();
    const hochgeladen: string[] = [];
    try {
      // Standort als Nachweis (freiwillig, ohne Wartezeit-Abbruch)
      const pos = await new Promise<GeolocationPosition | null>((resolve) => {
        if (!navigator.geolocation) return resolve(null);
        navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { timeout: 5000, maximumAge: 60000 });
      });
      const antworten: Record<string, VtKontrollAntwort> = {};
      for (const p of vorlage.punkte) {
        const a = entwurf[p.id];
        let foto_pfad: string | null = null;
        if (a.datei) {
          const bild = await bildVerkleinern(a.datei);
          foto_pfad = `kontrollen/${kontrollStand}/${Date.now()}-${p.id.replace(/[^a-z0-9_-]/gi, "")}.jpg`;
          const up = await sb.storage.from(BUCKET).upload(foto_pfad, bild.blob, { contentType: "image/jpeg" });
          if (up.error) throw new Error(`Foto nicht gespeichert: ${up.error.message}`);
          hochgeladen.push(foto_pfad);
        }
        antworten[p.id] = { wert: a.wert!, notiz: a.notiz.trim() || null, foto_pfad };
      }
      const neueMaengel = vorlage.punkte.filter((p) => entwurf[p.id].wert === "mangel");
      const nochOffen = offeneMaengel.filter((m) => m.stand_id === kontrollStand && !behoben.has(m.id));
      const { data, error } = await sb
        .from("vt_kontrolle")
        .insert({
          stand_id: kontrollStand,
          vorlage_id: vorlage.id,
          kontrolleur_id: profile?.id,
          antworten,
          alles_ok: neueMaengel.length === 0 && nochOffen.length === 0,
          notiz: gesamtNotiz.trim() || null,
          lat: pos?.coords.latitude ?? null,
          lng: pos?.coords.longitude ?? null,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      const kontrolleId = (data as { id: number }).id;
      if (neueMaengel.length) {
        const r = await sb.from("vt_stand_mangel").insert(
          neueMaengel.map((p) => ({
            stand_id: kontrollStand,
            kontrolle_id: kontrolleId,
            punkt_id: p.id,
            beschreibung: antworten[p.id].notiz ?? p.text,
            foto_pfad: antworten[p.id].foto_pfad,
          }))
        );
        if (r.error) throw new Error(`Kontrolle gespeichert, Mängel nicht: ${r.error.message}`);
      }
      if (behoben.size) {
        const r = await sb
          .from("vt_stand_mangel")
          .update({ status: "erledigt", erledigt_am: new Date().toISOString(), erledigt_von: profile?.id ?? null, erledigt_notiz: "bei der Kontrolle behoben" })
          .in("id", [...behoben]);
        if (r.error) throw new Error(`Kontrolle gespeichert, behobene Mängel nicht: ${r.error.message}`);
      }
      const s = standById.get(kontrollStand);
      setMeldung(`Kontrolle ${s?.name ?? ""} gespeichert${neueMaengel.length ? ` - ${neueMaengel.length} Mangel/Mängel gemeldet` : " - alles in Ordnung"}.`);
      setKontrollStand(null);
    } catch (err) {
      // hochgeladene Fotos einer gescheiterten Kontrolle wieder entfernen, falls die Kontrolle fehlt
      if (hochgeladen.length && !(err instanceof Error && err.message.startsWith("Kontrolle gespeichert"))) await sb.storage.from(BUCKET).remove(hochgeladen);
      setFehler(err instanceof Error ? err.message : "Fehler beim Speichern");
    }
    setSpeichert(false);
    load();
  }

  async function mangelErledigt(m: VtStandMangel) {
    const notiz = prompt("Wie wurde der Mangel behoben? (kurz)", "");
    if (notiz === null) return;
    const { error } = await getSupabaseClient()
      .from("vt_stand_mangel")
      .update({ status: "erledigt", erledigt_am: new Date().toISOString(), erledigt_von: profile?.id ?? null, erledigt_notiz: notiz.trim() || null })
      .eq("id", m.id);
    if (error) setFehler(error.message);
    load();
  }

  // --- Darstellung -------------------------------------------------------------------
  const ampelPunkt = (a: KontrollAmpel) => (
    <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: KONTROLL_AMPEL_FARBE[a] }} title={AMPEL_TEXT[a]} />
  );
  const fotoKlein = (pfad: string | null) => {
    const url = pfad ? fotoUrls.get(pfad) : undefined;
    return url ? (
      <button onClick={() => setGrossFoto(url)} className="shrink-0" title="Foto groß">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Foto" className="h-12 w-12 rounded object-cover" />
      </button>
    ) : null;
  };
  const navLink = (s: VtStand | undefined) =>
    s && s.lat != null && s.lng != null ? (
      <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-emerald-700 underline">
        <Navigation className="h-3.5 w-3.5" /> Navigation
      </a>
    ) : null;

  // Laufende Kontrolle als eigene Ansicht (Handy)
  if (kontrollStand !== null && vorlage) {
    const s = standById.get(kontrollStand);
    const offenHier = offeneMaengel.filter((m) => m.stand_id === kontrollStand);
    const bereiche = [...new Set(vorlage.punkte.map((p) => p.bereich))];
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold">Kontrolle {s ? `${s.nummer} ${s.name}` : ""}</h1>
            {s?.adresse && <div className="text-sm text-neutral-500">{s.adresse}</div>}
            {navLink(s)}
          </div>
          <button className="btn-secondary" onClick={() => confirm("Kontrolle abbrechen? Eingaben gehen verloren.") && setKontrollStand(null)}>
            Abbrechen
          </button>
        </div>
        {vorlage.entwurf && <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">Prüfliste „{vorlage.titel}“ - noch ein Entwurf.</p>}
        {fehler && <p className="text-sm text-beere-600">{fehler}</p>}

        {offenHier.length > 0 && (
          <section className="rounded border border-amber-300 bg-amber-50 p-2">
            <h2 className="mb-1 text-sm font-semibold text-amber-900">Offene Mängel an diesem Stand - behoben?</h2>
            <ul className="flex flex-col gap-1.5">
              {offenHier.map((m) => (
                <li key={m.id} className="flex items-center gap-2 text-sm">
                  {fotoKlein(m.foto_pfad)}
                  <span className="min-w-0 flex-1">
                    {m.beschreibung}
                    <span className="block text-xs text-neutral-500">
                      seit {datumDE(m.gemeldet_am)}
                      {m.punkt_id ? ` · ${punktText(null, m.punkt_id)}` : ""}
                    </span>
                  </span>
                  <label className="flex shrink-0 items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      checked={behoben.has(m.id)}
                      onChange={(e) =>
                        setBehoben((alt) => {
                          const n = new Set(alt);
                          if (e.target.checked) n.add(m.id);
                          else n.delete(m.id);
                          return n;
                        })
                      }
                    />
                    behoben
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}

        {bereiche.map((b) => (
          <section key={b} className="rounded border border-linie bg-white p-2">
            <h2 className="mb-1 text-sm font-semibold text-emerald-900">{b}</h2>
            <ul className="flex flex-col divide-y divide-linie">
              {vorlage.punkte
                .filter((p) => p.bereich === b)
                .map((p) => {
                  const a = entwurf[p.id];
                  return (
                    <li key={p.id} className="flex flex-col gap-1.5 py-2">
                      <div className="text-sm">{p.text}</div>
                      {p.hinweis && <div className="text-xs text-neutral-500">{p.hinweis}</div>}
                      <div className="grid grid-cols-3 gap-1.5">
                        {(["ok", "mangel", "na"] as VtKontrollWert[]).map((w) => (
                          <button
                            key={w}
                            onClick={() => setzePunkt(p.id, { wert: w })}
                            className={`rounded border px-2 py-2 text-sm ${
                              a?.wert === w
                                ? w === "ok"
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : w === "mangel"
                                    ? "border-beere-600 bg-beere-600 text-white"
                                    : "border-neutral-500 bg-neutral-500 text-white"
                                : "border-linie bg-white"
                            }`}
                          >
                            {w === "ok" ? "OK" : w === "mangel" ? "Mangel" : "n. z."}
                          </button>
                        ))}
                      </div>
                      {a?.wert === "mangel" && (
                        <div className="flex flex-col gap-1.5 rounded bg-beere-50 p-2">
                          <textarea
                            rows={2}
                            placeholder="Was ist der Mangel? (Pflicht)"
                            value={a.notiz}
                            onChange={(e) => setzePunkt(p.id, { notiz: e.target.value })}
                          />
                          <div className="flex items-center gap-2">
                            <button
                              className={a.datei ? "btn-secondary" : "btn"}
                              onClick={() => {
                                fotoFuer.current = p.id;
                                if (fotoInput.current) {
                                  fotoInput.current.value = "";
                                  fotoInput.current.click();
                                }
                              }}
                            >
                              <Camera className="h-4 w-4" /> {a.datei ? "Foto ersetzen" : "Foto (Pflicht)"}
                            </button>
                            {a.vorschau && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img src={a.vorschau} alt="Vorschau" className="h-12 w-12 rounded object-cover" />
                            )}
                          </div>
                        </div>
                      )}
                      {a?.wert && a.wert !== "mangel" && (
                        <input placeholder="Notiz (freiwillig)" value={a.notiz} onChange={(e) => setzePunkt(p.id, { notiz: e.target.value })} className="text-sm" />
                      )}
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
        <textarea rows={2} placeholder="Gesamteindruck / Notiz (freiwillig)" value={gesamtNotiz} onChange={(e) => setGesamtNotiz(e.target.value)} />
        <button className="btn py-3 text-base" disabled={speichert} onClick={kontrolleSpeichern}>
          <ClipboardCheck className="h-5 w-5" />
          {speichert ? "Wird gespeichert …" : fehlend.length ? `Kontrolle abschließen (${fehlend.length} offen)` : "Kontrolle abschließen"}
        </button>
        <input
          ref={fotoInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(ev) => {
            const datei = ev.target.files?.[0];
            const id = fotoFuer.current;
            if (datei && id) setzePunkt(id, { datei, vorschau: URL.createObjectURL(datei) });
          }}
        />
      </div>
    );
  }

  const offenListe = maengel.filter((m) => m.status === "offen");
  const erledigtListe = maengel.filter((m) => m.status === "erledigt").slice(0, 30);

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={ClipboardCheck}
        titel="Standkontrollen"
        beschreibung={`Kontrollplan: fällige Stände oben. Offene Mängel ziehen die nächste Kontrolle vor (wie bei den Unterkünften). Standard-Takt ${KONTROLL_TAGE_STANDARD} Tage, je Stand einstellbar.`}
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {meldung && <p className="text-sm text-emerald-700">{meldung}</p>}
      {!loading && !vorlage && <p className="text-sm text-amber-700">Es ist keine Prüfliste aktiv - Kontrollen sind erst danach möglich.</p>}

      <div className="flex flex-wrap gap-1 text-sm">
        {(
          [
            ["plan", "Kontrollplan"],
            ["maengel", `Mängel (${offenListe.length} offen)`],
            ["verlauf", "Verlauf"],
            ["liste", "Prüfliste"],
          ] as const
        ).map(([k, t]) => (
          <button key={k} onClick={() => setAnsicht(k)} className={`rounded border px-3 py-1.5 ${ansicht === k ? "border-emerald-600 bg-emerald-50 font-medium" : "border-linie bg-white"}`}>
            {t}
          </button>
        ))}
      </div>

      {ansicht === "plan" && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <input placeholder="Stand suchen …" value={suche} onChange={(e) => setSuche(e.target.value)} className="w-48" />
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={nurFaellig} onChange={(e) => setNurFaellig(e.target.checked)} />
              nur fällige
            </label>
            <span className="text-neutral-500">
              {plan.filter((x) => x.frist !== null && x.frist <= heuteIso()).length} fällig · {offenListe.length} offene Mängel
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            {plan.map(({ s, tage, letzte, offen, zu, ampel, frist }) => {
              const faellig = frist !== null && frist <= heuteIso();
              return (
                <li key={s.id} className={`flex flex-wrap items-center gap-2 rounded border p-2 ${faellig ? "border-beere-300 bg-beere-50/40" : "border-linie bg-white"}`}>
                  {ampelPunkt(zu ? "keine" : ampel)}
                  <div className="min-w-[12rem] flex-1">
                    <div className="font-medium">
                      {s.nummer} {s.name}
                      {zu && <span className="ml-2 text-xs font-normal text-neutral-500">(außerhalb der Saison)</span>}
                    </div>
                    <div className="text-xs text-neutral-600">
                      {letzte ? `zuletzt ${datumDE(letzte.kontrolliert_am)} (${namen.get(letzte.kontrolleur_id ?? "") ?? "?"})` : "noch nie kontrolliert"}
                      {frist && ` · ${faellig ? "fällig seit" : "spätestens"} ${datumDE(frist)}`}
                      {offen.length > 0 && <span className="font-semibold text-beere-700"> · {offen.length} offene{offen.length === 1 ? "r" : ""} Mangel{offen.length === 1 ? "" : "/Mängel"}</span>}
                    </div>
                  </div>
                  <span className="flex items-center gap-1 text-xs text-neutral-500" title="Kontrolle alle … Tage (leer = Standard)">
                    alle
                    {darfPlanung ? (
                      <input
                        type="number"
                        min={1}
                        max={365}
                        defaultValue={s.kontroll_tage ?? ""}
                        placeholder={String(KONTROLL_TAGE_STANDARD)}
                        onBlur={(e) => e.target.value !== String(s.kontroll_tage ?? "") && taktSetzen(s, e.target.value)}
                        className="w-14 py-0.5 text-xs"
                      />
                    ) : (
                      <b>{tage}</b>
                    )}
                    Tage
                  </span>
                  {navLink(s)}
                  {darfKontrolle && vorlage && (
                    <button className={faellig ? "btn" : "btn-secondary"} onClick={() => kontrolleStarten(s.id)}>
                      Kontrolle starten
                    </button>
                  )}
                </li>
              );
            })}
            {!loading && plan.length === 0 && <li className="text-sm text-neutral-500">Kein Stand passt.</li>}
          </ul>
        </>
      )}

      {ansicht === "maengel" && (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-2">
            {offenListe.map((m) => {
              const s = standById.get(m.stand_id);
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-2 rounded border border-beere-200 bg-white p-2 text-sm">
                  {fotoKlein(m.foto_pfad)}
                  <div className="min-w-[12rem] flex-1">
                    <div className="font-medium">{s ? `${s.nummer} ${s.name}` : `Stand #${m.stand_id}`}</div>
                    <div>{m.beschreibung}</div>
                    <div className="text-xs text-neutral-500">
                      {m.punkt_id ? `${punktText(null, m.punkt_id)} · ` : ""}gemeldet {datumDE(m.gemeldet_am)} ({namen.get(m.gemeldet_von ?? "") ?? "?"})
                    </div>
                  </div>
                  {darfMangel && (
                    <button className="btn-secondary" onClick={() => mangelErledigt(m)}>
                      erledigt
                    </button>
                  )}
                </li>
              );
            })}
            {offenListe.length === 0 && <li className="text-sm text-neutral-500">Keine offenen Mängel.</li>}
          </ul>
          {erledigtListe.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-neutral-600">Zuletzt erledigt ({erledigtListe.length})</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {erledigtListe.map((m) => (
                  <li key={m.id} className="text-neutral-600">
                    {standById.get(m.stand_id)?.name ?? "?"}: {m.beschreibung} - erledigt {m.erledigt_am ? datumDE(m.erledigt_am) : ""} ({namen.get(m.erledigt_von ?? "") ?? "?"})
                    {m.erledigt_notiz ? `: ${m.erledigt_notiz}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {ansicht === "verlauf" && (
        <table className="text-sm">
          <thead>
            <tr>
              <th>Datum</th>
              <th>Stand</th>
              <th>Kontrolleur</th>
              <th>Ergebnis</th>
            </tr>
          </thead>
          <tbody>
            {kontrollen.slice(0, 100).map((k) => {
              const anzahl = Object.values(k.antworten).filter((a) => a.wert === "mangel").length;
              return (
                <tr key={k.id} className="cursor-pointer hover:bg-emerald-50" onClick={() => setDetail(k)}>
                  <td className="whitespace-nowrap">{new Date(k.kontrolliert_am).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{standById.get(k.stand_id)?.name ?? "?"}</td>
                  <td>{namen.get(k.kontrolleur_id ?? "") ?? "?"}</td>
                  <td className={anzahl ? "text-beere-700" : "text-emerald-700"}>{anzahl ? `${anzahl} Mangel/Mängel` : "in Ordnung"}</td>
                </tr>
              );
            })}
            {kontrollen.length === 0 && (
              <tr>
                <td colSpan={4} className="text-neutral-500">
                  Noch keine Kontrollen.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      {ansicht === "liste" && vorlage && (
        <section className="rounded border border-linie bg-white p-3 text-sm">
          <h2 className="font-semibold">
            Prüfliste Version {vorlage.version}: {vorlage.titel}
          </h2>
          {vorlage.entwurf && <p className="mb-2 text-xs text-amber-700">Entwurf - wird gemeinsam ausgearbeitet{istAdmin(profile) ? "" : " (ändern kann nur der Administrator)"}.</p>}
          {[...new Set(vorlage.punkte.map((p) => p.bereich))].map((b) => (
            <Fragment key={b}>
              <h3 className="mt-2 font-medium text-emerald-900">{b}</h3>
              <ul className="ml-5 list-disc">
                {vorlage.punkte
                  .filter((p) => p.bereich === b)
                  .map((p) => (
                    <li key={p.id}>{p.text}</li>
                  ))}
              </ul>
            </Fragment>
          ))}
        </section>
      )}

      {detail && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={() => setDetail(null)}>
          <div className="w-full max-w-xl rounded-lg bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-start gap-2">
              <div className="flex-1">
                <h2 className="font-semibold">Kontrolle {standById.get(detail.stand_id)?.name ?? ""}</h2>
                <div className="text-xs text-neutral-500">
                  {new Date(detail.kontrolliert_am).toLocaleString("de-DE")} · {namen.get(detail.kontrolleur_id ?? "") ?? "?"}
                  {detail.lat != null && " · mit Standort"}
                </div>
              </div>
              <button onClick={() => setDetail(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul className="flex flex-col gap-1.5 text-sm">
              {Object.entries(detail.antworten).map(([id, a]) => (
                <li key={id} className="flex items-start gap-2">
                  <span className={`w-28 shrink-0 ${a.wert === "mangel" ? "font-semibold text-beere-700" : a.wert === "ok" ? "text-emerald-700" : "text-neutral-500"}`}>{WERT_TEXT[a.wert]}</span>
                  <span className="flex-1">
                    {punktText(detail.vorlage_id, id)}
                    {a.notiz && <span className="block text-xs text-neutral-600">{a.notiz}</span>}
                  </span>
                  {fotoKlein(a.foto_pfad ?? null)}
                </li>
              ))}
            </ul>
            {detail.notiz && <p className="mt-2 text-sm text-neutral-700">{detail.notiz}</p>}
          </div>
        </div>
      )}
      {grossFoto && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4" onClick={() => setGrossFoto(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={grossFoto} alt="Foto" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </div>
  );
}
