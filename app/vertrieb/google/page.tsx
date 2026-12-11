"use client";

// Vertrieb → Google (Nutzer 2026-12-04): Was muss im Google-Unternehmensprofil
// jedes Stands stehen - Öffnungszeiten, besondere Öffnungszeiten (Feiertage,
// geschlossene Tage), geöffnet / vorübergehend geschlossen nach Eröffnung und
// Schluss aus der Verkäuferplanung. Die App ist die einzige Quelle.
// Seit der API-Freigabe (2026-12-04): ein Admin verbindet die App einmal mit
// Google; dann liest die Seite den echten Stand bei Google, schlägt die
// Zuordnung Stand <-> Google-Standort vor und sendet (erst Probelauf, dann echt).
// Ohne Verbindung bleibt der Weg von Hand (übertragen + markieren).
// Rechenlogik: lib/googleAbgleich.ts, Server: lib/googleServer.ts + app/api/google/*.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Clock, Copy, Link2, RefreshCw, Send, Store, Unlink } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf, istAdmin } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtFeiertag, VtGoogleAbgleich, VtStand, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";
import { ladeAlleMitFehler } from "@/lib/ladeAlle";
import { planungsSaison } from "@/lib/vertrieb";
import { datumKurz, wochentagVon } from "@/lib/tagesplan";
import { sucheNormal } from "@/lib/suche";
import {
  abgleichUnterschiede,
  googleSollBerechnen,
  OHNE_EROEFFNUNG,
  periodenText,
  sollAlsText,
  standortVorschlag,
  STATUS_TEXT,
  WOCHENTAG_LANG,
  type AbgleichZustand,
  type GoogleSoll,
  type GoogleSollInfo,
  type GoogleStandortKurz,
} from "@/lib/googleAbgleich";

const RASTER =
  "flex flex-wrap items-center gap-x-4 gap-y-1 md:grid md:grid-cols-[1.25rem_minmax(10rem,1fr)_9rem_11rem_6rem_10rem] md:gap-x-3";

function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}
function zeitpunktDE(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

type GStandort = GoogleStandortKurz & { ist: GoogleSoll; statusRoh: string | null };
type Zugang = { konto: string | null; verbunden_am: string };
type Lauf = {
  zeit: string;
  probelauf: boolean;
  ausgeloest: "zeitplan" | "hand";
  geprueft: number;
  abweichend: number;
  gesendet: number;
  fehler: number;
  gestoppt: string | null;
  details: { stand: string; meldung: string; ok: boolean }[];
};
type Auto = { aktiv: boolean; max_aenderungen: number; letzter_lauf_am: string | null; letzter_lauf: Lauf | null };

async function api<T>(pfad: string, body?: object, method = "POST"): Promise<T> {
  const { data } = await getSupabaseClient().auth.getSession();
  const res = await fetch(pfad, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { error?: string }).error ?? `Fehler ${res.status}`);
  return j as T;
}

type Zeile = {
  s: VtStand;
  info: GoogleSollInfo;
  abgleich: VtGoogleAbgleich | null;
  zustand: AbgleichZustand;
  unterschiede: string[];
  // nur wenn der Google-Stand geladen ist und der Stand zugeordnet ist
  google: GStandort | null;
  googleUnterschiede: string[] | null;
};

export default function VertriebGooglePage() {
  const { profile } = useProfile();
  const darfSchreiben = darf(profile, "vertrieb.planung:S");
  const admin = istAdmin(profile);

  const [staende, setStaende] = useState<VtStand[]>([]);
  const [zeiten, setZeiten] = useState<VtStandZeit[]>([]);
  const [standSaison, setStandSaison] = useState<VtStandSaison[]>([]);
  const [feiertage, setFeiertage] = useState<VtFeiertag[]>([]);
  const [aenderungen, setAenderungen] = useState<VtTagAenderung[]>([]);
  const [abgleiche, setAbgleiche] = useState<VtGoogleAbgleich[]>([]);
  const [ohneMigration, setOhneMigration] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const [suche, setSuche] = useState("");
  const [filter, setFilter] = useState<"alle" | "offen" | "ohneId">("alle");
  const [offen, setOffen] = useState<number | null>(null);
  const [idEntwurf, setIdEntwurf] = useState("");
  const [speichert, setSpeichert] = useState(false);

  const [zugang, setZugang] = useState<Zugang | null>(null);
  const [auto, setAuto] = useState<Auto | null>(null);
  const [ohneAutoTabelle, setOhneAutoTabelle] = useState(false);
  const [ohneZugangTabelle, setOhneZugangTabelle] = useState(false);
  const [gStandorte, setGStandorte] = useState<GStandort[] | null>(null);
  const [gLaedt, setGLaedt] = useState(false);
  const [sendet, setSendet] = useState(false);
  const [ergebnis, setErgebnis] = useState<Map<number, { ok: boolean; meldung: string; probelauf: boolean }>>(new Map());

  const heute = heuteIso();

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const jahr = Number(heuteIso().slice(0, 4));
    const [s, z, ss, f, a, g, gz, ga] = await Promise.all([
      sb.from("vt_stand").select("*").eq("aktiv", true).order("nummer"),
      // seitenweise (1000-Zeilen-Grenze), sonst fehlen Wochentage einzelner Stände
      ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").order("id").range(von, bis)),
      sb.from("vt_stand_saison").select("*").in("saison_jahr", [...new Set([jahr, planungsSaison()])]),
      sb.from("vt_feiertag").select("*").gte("datum", heuteIso()),
      ladeAlleMitFehler<VtTagAenderung>((von, bis) =>
        sb.from("vt_tag_aenderung").select("*").gte("datum", heuteIso()).or("geschlossen.eq.true,employee_id.is.null").order("id").range(von, bis)
      ),
      sb.from("vt_google_abgleich").select("*"),
      sb.from("google_zugang").select("konto, verbunden_am").maybeSingle(),
      sb.from("google_auto").select("aktiv, max_aenderungen, letzter_lauf_am, letzter_lauf").maybeSingle(),
    ]);
    const err = s.error ?? z.error ?? ss.error ?? f.error ?? a.error;
    setFehler(err ? err.message : null);
    setStaende((s.data as VtStand[]) ?? []);
    setZeiten((z.data as VtStandZeit[]) ?? []);
    setStandSaison((ss.data as VtStandSaison[]) ?? []);
    setFeiertage((f.data as VtFeiertag[]) ?? []);
    setAenderungen((a.data as VtTagAenderung[]) ?? []);
    setOhneMigration(!!g.error);
    setAbgleiche(g.error ? [] : ((g.data as VtGoogleAbgleich[]) ?? []));
    setOhneZugangTabelle(!!gz.error);
    setZugang(gz.error ? null : ((gz.data as Zugang | null) ?? null));
    setOhneAutoTabelle(!!ga.error);
    setAuto(ga.error ? null : ((ga.data as Auto | null) ?? null));
    setLoading(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // Verbunden: Stand bei Google gleich beim Öffnen lesen (Nutzer 2026-12-04,
  // 2-3 Anfragen bei Google - Kontingent 300 je Minute).
  const autoGeladen = useRef(false);
  useEffect(() => {
    if (!zugang || autoGeladen.current) return;
    autoGeladen.current = true;
    googleLaden(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zugang]);

  // Rückkehr von der Google-Anmeldung: verschlüsselter Zugang im #-Teil
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const blob = h.get("google_zugang");
    const gf = h.get("google_fehler");
    if (!blob && !gf) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (gf) {
      setFehler(
        gf === "access_denied"
          ? "Google-Anmeldung abgebrochen."
          : gf === "bereich_fehlt"
            ? "Bei der Anmeldung wurde der Zugriff auf das Unternehmensprofil nicht erlaubt - bitte neu verbinden und den Haken setzen."
            : `Google-Anmeldung fehlgeschlagen (${gf}).`
      );
      return;
    }
    api<{ konto: string | null }>("/api/google/zugang", { blob })
      .then((r) => {
        setMeldung(`Mit Google verbunden${r.konto ? ` (${r.konto})` : ""}.`);
        load();
      })
      .catch((e) => setFehler((e as Error).message));
  }, [load]);

  const zeilen: Zeile[] = useMemo(() => {
    const abgleichVon = new Map(abgleiche.map((x) => [x.stand_id, x]));
    return staende.map((s) => {
      const info = googleSollBerechnen({
        heute,
        zeiten: zeiten.filter((z) => z.stand_id === s.id),
        standSaison: standSaison.filter((x) => x.stand_id === s.id),
        feiertage,
        aenderungen: aenderungen.filter((x) => x.stand_id === s.id),
      });
      const abgleich = abgleichVon.get(s.id) ?? null;
      const unterschiede = abgleichUnterschiede(info.soll, abgleich?.soll ?? null, heute);
      const zustand: AbgleichZustand = !abgleich ? "nie" : unterschiede.length ? "geaendert" : "aktuell";
      const google = (s.google_id && gStandorte?.find((g) => g.id === s.google_id)) || null;
      const googleUnterschiede = google ? abgleichUnterschiede(info.soll, google.ist, heute, "bei Google") : null;
      return { s, info, abgleich, zustand, unterschiede, google, googleUnterschiede };
    });
  }, [staende, zeiten, standSaison, feiertage, aenderungen, abgleiche, heute, gStandorte]);

  // Mit geladenem Google-Stand zählt der echte Vergleich, sonst der letzte Übertrag
  const zuTun = (z: Zeile) => (z.googleUnterschiede ? z.googleUnterschiede.length > 0 : z.zustand !== "aktuell");

  const anzahl = useMemo(
    () => ({
      alle: zeilen.length,
      offen: zeilen.filter(zuTun).length,
      ohneId: zeilen.filter((z) => !z.s.google_id).length,
      wechselBald: zeilen.filter((z) => z.info.naechsterWechsel && z.info.naechsterWechsel.datum <= plus7(heute)).length,
    }),
    [zeilen, heute]
  );

  const sichtbar = useMemo(() => {
    const q = sucheNormal(suche);
    return zeilen
      .filter((z) => !q || sucheNormal(`${z.s.nummer} ${z.s.name} ${z.s.adresse ?? ""}`).includes(q))
      .filter((z) => (filter === "offen" ? zuTun(z) : filter === "ohneId" ? !z.s.google_id : true));
  }, [zeilen, suche, filter]);

  function aufklappen(id: number) {
    if (offen === id) {
      setOffen(null);
      return;
    }
    setOffen(id);
    setIdEntwurf(staende.find((s) => s.id === id)?.google_id ?? "");
    setMeldung(null);
  }

  async function alsUebertragen(z: Zeile) {
    if (!profile) return;
    setSpeichert(true);
    const { error } = await getSupabaseClient()
      .from("vt_google_abgleich")
      .upsert(
        { stand_id: z.s.id, soll: z.info.soll, art: "manuell", uebertragen_am: new Date().toISOString(), uebertragen_von: profile.id },
        { onConflict: "stand_id" }
      );
    setSpeichert(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    setMeldung(`${z.s.nummer} ${z.s.name}: als übertragen markiert.`);
    await load();
  }

  async function googleIdSpeichern(s: VtStand) {
    const id = idEntwurf.replace(/\s+/g, "");
    if (id && !/^[0-9]{5,30}$/.test(id)) {
      setFehler("Die Unternehmensprofil-ID besteht nur aus Ziffern (Google → Profil → ⋮ → Profileinstellungen).");
      return;
    }
    setSpeichert(true);
    const { error } = await getSupabaseClient().from("vt_stand").update({ google_id: id || null }).eq("id", s.id);
    setSpeichert(false);
    if (error) {
      setFehler(error.code === "23505" ? "Diese Google-ID ist schon einem anderen Stand zugeordnet." : error.message);
      return;
    }
    setFehler(null);
    setMeldung(`${s.nummer} ${s.name}: Google-ID ${id ? "gespeichert" : "entfernt"}.`);
    await load();
  }

  async function verbinden() {
    try {
      const { url } = await api<{ url: string }>("/api/google/verbinden");
      window.location.href = url;
    } catch (e) {
      setFehler((e as Error).message);
    }
  }
  async function trennen() {
    if (!confirm("Verbindung zu Google trennen? Senden geht dann erst nach erneutem Verbinden.")) return;
    try {
      await api("/api/google/zugang", undefined, "DELETE");
      setGStandorte(null);
      setMeldung("Verbindung zu Google getrennt.");
      await load();
    } catch (e) {
      setFehler((e as Error).message);
    }
  }
  async function googleLaden(still = false) {
    setGLaedt(true);
    setFehler(null);
    try {
      const r = await api<{ standorte: GStandort[] }>("/api/google/standorte");
      setGStandorte(r.standorte);
      if (!still) setMeldung(`${r.standorte.length} Google-Standorte gelesen.`);
    } catch (e) {
      setFehler((e as Error).message);
    }
    setGLaedt(false);
  }
  async function senden(ids: number[], probelauf: boolean) {
    if (!ids.length) return;
    if (!probelauf && !confirm(`${ids.length} Stand/Stände jetzt bei Google ändern?`)) return;
    setSendet(true);
    setFehler(null);
    try {
      const r = await api<{ ergebnisse: { stand_id: number; ok: boolean; meldung: string }[] }>("/api/google/senden", { stand_ids: ids, probelauf });
      setErgebnis((alt) => {
        const m = new Map(alt);
        for (const e of r.ergebnisse) m.set(e.stand_id, { ...e, probelauf });
        return m;
      });
      const fehlgeschlagen = r.ergebnisse.filter((e) => !e.ok).length;
      setMeldung(
        `${probelauf ? "Probelauf" : "Senden"}: ${r.ergebnisse.length - fehlgeschlagen} in Ordnung${fehlgeschlagen ? `, ${fehlgeschlagen} mit Fehler (Details beim Stand)` : ""}.`
      );
      if (!probelauf) {
        await load();
        await googleLaden();
      }
    } catch (e) {
      setFehler((e as Error).message);
    }
    setSendet(false);
  }
  async function zuordnen(s: VtStand, googleId: string) {
    setSpeichert(true);
    const { error } = await getSupabaseClient().from("vt_stand").update({ google_id: googleId || null }).eq("id", s.id);
    setSpeichert(false);
    if (error) return setFehler(error.code === "23505" ? "Dieser Google-Standort ist schon einem anderen Stand zugeordnet." : error.message);
    setFehler(null);
    setMeldung(`${s.nummer} ${s.name}: ${googleId ? "zugeordnet" : "Zuordnung entfernt"}.`);
    await load();
  }

  const vergeben = useMemo(() => new Set(staende.map((s) => s.google_id).filter(Boolean)), [staende]);
  const sendbar = zeilen.filter((z) => z.s.google_id && z.googleUnterschiede && z.googleUnterschiede.length > 0).map((z) => z.s.id);

  async function textKopieren(z: Zeile) {
    try {
      await navigator.clipboard.writeText(sollAlsText(`${z.s.nummer} ${z.s.name}`, z.info.soll));
      setMeldung("Text kopiert.");
    } catch {
      setFehler("Kopieren nicht möglich - bitte den Text markieren und kopieren.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <VertriebTabs />
      <PageHeader
        icon={Store}
        titel="Google-Abgleich"
        beschreibung="Was im Google-Unternehmensprofil jedes Stands stehen muss. Die App ist die einzige Quelle: Öffnungszeiten aus den Ständen, geschlossene Tage und Feiertage aus der Woche, geöffnet oder geschlossen aus Eröffnung und Schluss."
      />

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-linie bg-white px-4 py-3 text-sm text-neutral-700">
        {ohneZugangTabelle ? (
          <span>
            Für die Google-Verbindung fehlt noch die Datenbank-Erweiterung (migration_2026-12-04b_google_zugang.sql). Bis dahin: von Hand übertragen
            und hier markieren.
          </span>
        ) : zugang ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="font-medium text-neutral-900">Mit Google verbunden</span>
              {zugang.konto ? ` · ${zugang.konto}` : ""} · seit {zeitpunktDE(zugang.verbunden_am)}
              {gStandorte && <span className="text-neutral-500"> · {gStandorte.length} Google-Standorte gelesen</span>}
            </span>
            <button className="btn-secondary" disabled={gLaedt} onClick={() => googleLaden()}>
              <RefreshCw className={`h-4 w-4 ${gLaedt ? "animate-spin" : ""}`} /> {gStandorte ? "Neu laden" : "Stand bei Google laden"}
            </button>
            {admin && (
              <button className="btn-secondary" onClick={trennen}>
                <Unlink className="h-4 w-4" /> Trennen
              </button>
            )}
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1">
              <span className="font-medium text-neutral-900">Noch nicht mit Google verbunden.</span>{" "}
              {admin
                ? "Einmal mit dem Google-Konto anmelden, das Inhaber der Unternehmensprofile ist."
                : "Ein Admin muss die App einmal mit Google verbinden. Bis dahin: von Hand übertragen und hier markieren."}
            </span>
            {admin && (
              <button className="btn" onClick={verbinden}>
                <Link2 className="h-4 w-4" /> Mit Google verbinden
              </button>
            )}
          </>
        )}
      </div>
      {zugang && !ohneAutoTabelle && (
        <AutomatikKasten
          auto={auto}
          admin={admin}
          onFehler={setFehler}
          onMeldung={setMeldung}
          onGeaendert={load}
        />
      )}
      {gStandorte && darfSchreiben && sendbar.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-700">{sendbar.length} zugeordnete Stände weichen bei Google ab.</span>
          <button className="btn-secondary" disabled={sendet} onClick={() => senden(sendbar, true)}>
            Probelauf für alle
          </button>
          <button className="btn" disabled={sendet} onClick={() => senden(sendbar, false)}>
            <Send className="h-4 w-4" /> Alle an Google senden
          </button>
        </div>
      )}

      {ohneMigration && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Die Datenbank-Erweiterung für den Google-Abgleich ist noch nicht eingespielt (migration_2026-12-04_vertrieb_google_abgleich.sql). Das Soll wird
          angezeigt, markieren und Google-IDs speichern geht erst danach.
        </div>
      )}
      {fehler && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">{fehler}</div>}
      {meldung && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">{meldung}</div>}

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["alle", `Alle ${anzahl.alle}`],
            ["offen", `${gStandorte ? "Abweichend" : "Zu übertragen"} ${anzahl.offen}`],
            ["ohneId", `Ohne Google-ID ${anzahl.ohneId}`],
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
      {anzahl.wechselBald > 0 && (
        <p className="text-sm text-amber-800">
          {anzahl.wechselBald} Stand/Stände wechseln in den nächsten 7 Tagen zwischen geöffnet und geschlossen - am Tag selbst bei Google umstellen.
        </p>
      )}

      {loading ? (
        <p className="text-sm text-neutral-500">Lädt…</p>
      ) : sichtbar.length === 0 ? (
        <p className="text-sm text-neutral-500">Keine Stände in dieser Auswahl.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className={`${RASTER} hidden px-3 text-xs font-medium uppercase tracking-wide text-neutral-500 md:grid`}>
            <span />
            <span>Stand</span>
            <span>Bei Google jetzt</span>
            <span>Nächster Wechsel</span>
            <span>Sondertage</span>
            <span>Abgleich</span>
          </div>
          {sichtbar.map((z) => {
            const auf = offen === z.s.id;
            return (
              <div key={z.s.id} className={`rounded-lg border border-linie bg-white ${auf ? "mb-3 shadow-card-hover" : ""}`}>
                <button onClick={() => aufklappen(z.s.id)} className={`${RASTER} w-full px-3 py-2.5 text-left text-sm hover:bg-sand/60`}>
                  <ChevronRight className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform ${auf ? "rotate-90" : ""}`} />
                  <span className="min-w-0 font-medium text-neutral-900">
                    <span className="tabular-nums text-neutral-500">{z.s.nummer}</span> {z.s.name}
                    {!z.s.google_id && <span className="ml-2 text-xs font-normal text-neutral-400">ohne Google-ID</span>}
                  </span>
                  <span className="text-neutral-700">
                    {z.info.soll.status === "OPEN" ? "geöffnet" : "geschlossen"}
                    {!z.info.naechsterWechsel && <span className="block text-xs text-neutral-500">{z.info.statusGrund}</span>}
                  </span>
                  <span className={z.info.naechsterWechsel && z.info.naechsterWechsel.datum <= plus7(heute) ? "text-amber-800" : "text-neutral-700"}>
                    {z.info.naechsterWechsel?.text ?? <span className="text-neutral-400 max-md:hidden">–</span>}
                  </span>
                  <span className="text-neutral-700 max-md:hidden">{z.info.soll.sondertage.length || <span className="text-neutral-400">–</span>}</span>
                  <span>
                    {z.googleUnterschiede ? (
                      z.googleUnterschiede.length === 0 ? (
                        <span className="text-neutral-600">bei Google gleich</span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                          {z.googleUnterschiede.length} Abweichung{z.googleUnterschiede.length === 1 ? "" : "en"}
                        </span>
                      )
                    ) : z.zustand === "aktuell" ? (
                      <span className="text-neutral-600">übertragen {zeitpunktDE(z.abgleich!.uebertragen_am)}</span>
                    ) : z.zustand === "geaendert" ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                        {z.unterschiede.length} Änderung{z.unterschiede.length === 1 ? "" : "en"}
                      </span>
                    ) : (
                      <span className="text-neutral-400">noch nie übertragen</span>
                    )}
                  </span>
                </button>

                {auf && (
                  <div className="grid gap-5 border-t border-linie px-4 py-4 text-sm md:grid-cols-2">
                    <div className="flex flex-col gap-4">
                      <section>
                        <h3 className="mb-1 font-semibold text-neutral-900">Status</h3>
                        <p className="text-neutral-900">
                          {STATUS_TEXT[z.info.soll.status]} <span className="text-neutral-500">· {z.info.statusGrund}</span>
                        </p>
                        {z.info.statusGrund === OHNE_EROEFFNUNG && (
                          <p className="text-neutral-600">
                            Ohne eingetragene Eröffnung bleibt der Stand bei Google geschlossen – unabhängig von den Öffnungszeiten. Sobald beim Stand
                            die Eröffnung für die nächste Saison eingetragen ist, steht er ab diesem Tag bei Google auf „Geöffnet“.
                          </p>
                        )}
                        {z.info.naechsterWechsel && (
                          <p className="text-neutral-600">
                            Am {datumKurz(z.info.naechsterWechsel.datum)}
                            {z.info.naechsterWechsel.datum.slice(0, 4)} auf „{STATUS_TEXT[z.info.naechsterWechsel.status]}“ umstellen.
                          </p>
                        )}
                      </section>
                      <section>
                        <h3 className="mb-1.5 font-semibold text-neutral-900">Öffnungszeiten</h3>
                        <div className="grid grid-cols-[7rem_1fr] gap-y-1">
                          {[1, 2, 3, 4, 5, 6, 7].map((t) => {
                            const p = z.info.soll.woche[String(t)] ?? [];
                            return (
                              <Fragment key={t}>
                                <span className="text-neutral-600">{WOCHENTAG_LANG[t]}</span>
                                <span className={`tabular-nums ${p.length ? "text-neutral-900" : "text-neutral-400"}`}>{periodenText(p)}</span>
                              </Fragment>
                            );
                          })}
                        </div>
                      </section>
                      <section>
                        <h3 className="mb-1.5 font-semibold text-neutral-900">Besondere Öffnungszeiten</h3>
                        {z.info.soll.sondertage.length === 0 ? (
                          <p className="text-neutral-500">Keine.</p>
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {z.info.soll.sondertage.map((d) => (
                              <li key={d.datum} className="flex flex-wrap gap-x-3">
                                <span className="w-24 tabular-nums text-neutral-600">
                                  {WOCHENTAG_LANG[wochentagVon(d.datum)].slice(0, 2)} {datumKurz(d.datum)}
                                </span>
                                <span className="tabular-nums text-neutral-900">{periodenText(d.perioden)}</span>
                                <span className="text-xs text-neutral-500">{d.grund}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    </div>

                    <div className="flex flex-col gap-4">
                      {z.googleUnterschiede && z.googleUnterschiede.length > 0 && (
                        <section className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                          <h3 className="mb-1 font-semibold text-amber-900">Bei Google steht etwas anderes</h3>
                          <ul className="list-disc pl-5 text-amber-900">
                            {z.googleUnterschiede.map((u) => (
                              <li key={u}>{u}</li>
                            ))}
                          </ul>
                        </section>
                      )}
                      {z.googleUnterschiede && z.googleUnterschiede.length === 0 && (
                        <p className="text-neutral-600">Bei Google steht genau das, was die App vorgibt.</p>
                      )}
                      {!z.googleUnterschiede && z.zustand === "geaendert" && (
                        <section className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                          <h3 className="mb-1 font-semibold text-amber-900">Seit dem letzten Übertragen geändert</h3>
                          <ul className="list-disc pl-5 text-amber-900">
                            {z.unterschiede.map((u) => (
                              <li key={u}>{u}</li>
                            ))}
                          </ul>
                        </section>
                      )}
                      {z.info.hinweise.length > 0 && (
                        <section>
                          <h3 className="mb-1 font-semibold text-neutral-900">Hinweise</h3>
                          <ul className="list-disc pl-5 text-neutral-700">
                            {z.info.hinweise.map((h) => (
                              <li key={h}>{h}</li>
                            ))}
                          </ul>
                        </section>
                      )}
                      {zugang && darfSchreiben && (
                        <section className="flex flex-col gap-2">
                          <h3 className="font-semibold text-neutral-900">An Google senden</h3>
                          {!z.s.google_id ? (
                            <p className="text-neutral-600">Erst unten den Google-Standort zuordnen.</p>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              <button className="btn-secondary" disabled={sendet} onClick={() => senden([z.s.id], true)}>
                                Probelauf
                              </button>
                              <button className="btn" disabled={sendet} onClick={() => senden([z.s.id], false)}>
                                <Send className="h-4 w-4" /> An Google senden
                              </button>
                            </div>
                          )}
                          {ergebnis.get(z.s.id) && (
                            <p className={`text-xs ${ergebnis.get(z.s.id)!.ok ? "text-emerald-800" : "text-red-700"}`}>{ergebnis.get(z.s.id)!.meldung}</p>
                          )}
                        </section>
                      )}
                      <section className="flex flex-col gap-2">
                        <h3 className="font-semibold text-neutral-900">{zugang ? "Von Hand" : "Übertragen"}</h3>
                        <p className="text-neutral-600">
                          {zugang
                            ? "Nur falls nötig: Text kopieren oder einen von Hand übertragenen Stand markieren."
                            : `Im Unternehmensprofil „${z.s.name}“ Status, Öffnungszeiten und besondere Öffnungszeiten wie links eintragen, dann hier markieren.`}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button className="btn-secondary" onClick={() => textKopieren(z)}>
                            <Copy className="h-4 w-4" /> Als Text kopieren
                          </button>
                          {darfSchreiben && (
                            <button
                              className={zugang ? "btn-secondary" : "btn"}
                              disabled={speichert || ohneMigration || z.zustand === "aktuell"}
                              onClick={() => alsUebertragen(z)}
                            >
                              <Check className="h-4 w-4" /> Als übertragen markieren
                            </button>
                          )}
                        </div>
                        {z.abgleich && (
                          <p className="text-xs text-neutral-500">Zuletzt übertragen am {zeitpunktDE(z.abgleich.uebertragen_am)}.</p>
                        )}
                      </section>
                      {darfSchreiben && gStandorte && (
                        <ZuordnungWahl
                          key={`${z.s.id}-${z.s.google_id ?? ""}`}
                          stand={z.s}
                          standorte={gStandorte}
                          vergeben={vergeben}
                          speichert={speichert}
                          onSpeichern={(id) => zuordnen(z.s, id)}
                        />
                      )}
                      {darfSchreiben && !gStandorte && (
                        <section className="flex flex-col gap-1.5">
                          <label htmlFor={`gid-${z.s.id}`} className="font-semibold text-neutral-900">
                            Google-Unternehmensprofil-ID
                          </label>
                          <div className="flex gap-2">
                            <input
                              id={`gid-${z.s.id}`}
                              value={idEntwurf}
                              onChange={(e) => setIdEntwurf(e.target.value)}
                              inputMode="numeric"
                              placeholder="z. B. 12345678901234567890"
                              className="min-w-0 flex-1 rounded-lg border border-linie px-3 py-1.5 tabular-nums"
                            />
                            <button
                              className="btn-secondary"
                              disabled={speichert || ohneMigration || idEntwurf.replace(/\s+/g, "") === (z.s.google_id ?? "")}
                              onClick={() => googleIdSpeichern(z.s)}
                            >
                              Speichern
                            </button>
                          </div>
                          <p className="text-xs text-neutral-500">
                            {zugang
                              ? "Einfacher: oben „Stand bei Google laden“ - dann gibt es hier eine Auswahl mit Vorschlag."
                              : "Steht bei Google unter Profil → ⋮ → Profileinstellungen. Wird für das automatische Senden gebraucht."}
                          </p>
                        </section>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function plus7(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}

// Zuordnung Stand <-> Google-Standort aus der gelesenen Liste, mit Vorschlag
function ZuordnungWahl({
  stand,
  standorte,
  vergeben,
  speichert,
  onSpeichern,
}: {
  stand: VtStand;
  standorte: GStandort[];
  vergeben: Set<string | null | undefined>;
  speichert: boolean;
  onSpeichern: (id: string) => void;
}) {
  const vorschlag = useMemo(
    () => (stand.google_id ? null : standortVorschlag(stand, standorte.filter((g) => !vergeben.has(g.id)))),
    [stand, standorte, vergeben]
  );
  const [wahl, setWahl] = useState(stand.google_id ?? vorschlag?.id ?? "");
  const aktuell = standorte.find((g) => g.id === stand.google_id);
  return (
    <section className="flex flex-col gap-1.5">
      <label htmlFor={`gw-${stand.id}`} className="font-semibold text-neutral-900">
        Google-Standort
      </label>
      {stand.google_id && !aktuell && (
        <p className="text-xs text-red-700">Die gespeicherte Google-ID {stand.google_id} gibt es in eurem Google-Konto nicht - bitte neu zuordnen.</p>
      )}
      {vorschlag && <p className="text-xs text-neutral-600">Vorschlag nach Name/Adresse - bitte prüfen.</p>}
      <div className="flex gap-2">
        <select id={`gw-${stand.id}`} value={wahl} onChange={(e) => setWahl(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-linie px-3 py-1.5">
          <option value="">– nicht zugeordnet –</option>
          {standorte.map((g) => (
            <option key={g.id} value={g.id} disabled={g.id !== stand.google_id && vergeben.has(g.id)}>
              {g.titel}
              {g.adresse ? ` – ${g.adresse}` : ""}
              {g.id !== stand.google_id && vergeben.has(g.id) ? " (schon vergeben)" : ""}
            </option>
          ))}
        </select>
        <button className="btn-secondary" disabled={speichert || wahl === (stand.google_id ?? "")} onClick={() => onSpeichern(wahl)}>
          Speichern
        </button>
      </div>
    </section>
  );
}

function zeitDE(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Täglicher automatischer Abgleich: Status, letzter Lauf, an/aus + Probelauf (Admin)
function AutomatikKasten({
  auto,
  admin,
  onFehler,
  onMeldung,
  onGeaendert,
}: {
  auto: Auto | null;
  admin: boolean;
  onFehler: (t: string | null) => void;
  onMeldung: (t: string | null) => void;
  onGeaendert: () => Promise<void>;
}) {
  const [max, setMax] = useState(String(auto?.max_aenderungen ?? 20));
  const [laeuft, setLaeuft] = useState(false);
  const [details, setDetails] = useState(false);
  const aktiv = !!auto?.aktiv;
  const l = auto?.letzter_lauf ?? null;

  async function einstellen(neuAktiv: boolean) {
    const m = Number(max);
    if (!Number.isInteger(m) || m < 1 || m > 200) return onFehler("Obergrenze: eine ganze Zahl von 1 bis 200.");
    if (neuAktiv && !confirm(`Täglichen Abgleich einschalten? Die App sendet dann jeden Morgen alle Abweichungen an Google (höchstens ${m} Stände pro Lauf).`)) return;
    setLaeuft(true);
    try {
      await api("/api/google/automatik", { aktion: "einstellen", aktiv: neuAktiv, max: m });
      onMeldung(neuAktiv ? "Täglicher Abgleich eingeschaltet." : "Täglicher Abgleich ausgeschaltet.");
      await onGeaendert();
    } catch (e) {
      onFehler((e as Error).message);
    }
    setLaeuft(false);
  }
  async function probelauf() {
    setLaeuft(true);
    onFehler(null);
    try {
      const r = await api<Lauf | { uebersprungen: string }>("/api/google/automatik", { aktion: "probelauf" });
      if ("uebersprungen" in r) onMeldung(`Probelauf übersprungen: ${r.uebersprungen}`);
      else onMeldung(`Probelauf: ${r.abweichend} Stände weichen ab${r.gestoppt ? " - gestoppt, siehe unten" : `, ${r.gesendet} hätte Google angenommen, ${r.fehler} Fehler`}.`);
      setDetails(true);
      await onGeaendert();
    } catch (e) {
      onFehler((e as Error).message);
    }
    setLaeuft(false);
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-linie bg-white px-4 py-3 text-sm text-neutral-700">
      <div className="flex flex-wrap items-center gap-3">
        <Clock className="h-4 w-4 text-neutral-400" />
        <span className="min-w-0 flex-1">
          <span className="font-medium text-neutral-900">Täglicher Abgleich {aktiv ? "an" : "aus"}</span>
          {aktiv ? ` · jeden Morgen zwischen 5 und 7 Uhr, höchstens ${auto?.max_aenderungen} Stände pro Lauf` : " · bis dahin über die Knöpfe senden"}
        </span>
        {admin && (
          <>
            <label className="flex items-center gap-1.5 text-xs text-neutral-600">
              Obergrenze
              <input value={max} onChange={(e) => setMax(e.target.value)} inputMode="numeric" className="w-14 rounded-lg border border-linie px-2 py-1 text-sm tabular-nums" />
            </label>
            <button className="btn-secondary" disabled={laeuft} onClick={probelauf}>
              Probelauf jetzt
            </button>
            <button className={aktiv ? "btn-secondary" : "btn"} disabled={laeuft} onClick={() => einstellen(!aktiv)}>
              {aktiv ? "Ausschalten" : "Einschalten"}
            </button>
          </>
        )}
      </div>
      {l && (
        <div className="flex flex-col gap-1">
          <button className="text-left" onClick={() => setDetails((x) => !x)}>
            <span className={l.gestoppt || l.fehler ? "text-amber-800" : "text-neutral-600"}>
              Letzter Lauf {zeitDE(l.zeit)}
              {l.probelauf ? " (Probelauf)" : ""}:{" "}
              {l.gestoppt
                ? `gestoppt - ${l.gestoppt}`
                : `${l.geprueft} geprüft, ${l.abweichend} abweichend, ${l.gesendet} ${l.probelauf ? "geprüft ok" : "gesendet"}${l.fehler ? `, ${l.fehler} Fehler` : ""}`}
            </span>
            {l.details.length > 0 && <span className="ml-2 text-xs text-emerald-800 underline">{details ? "weniger" : "Details"}</span>}
          </button>
          {details && l.details.length > 0 && (
            <ul className="flex flex-col gap-0.5 pl-1 text-xs">
              {l.details.map((d, i) => (
                <li key={i} className={d.ok ? "text-neutral-600" : "text-red-700"}>
                  <span className="font-medium">{d.stand}:</span> {d.meldung}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
