"use client";

// Vertrieb → Google (Nutzer 2026-12-04): Was muss im Google-Unternehmensprofil
// jedes Stands stehen - Öffnungszeiten, besondere Öffnungszeiten (Feiertage,
// geschlossene Tage), geöffnet / vorübergehend geschlossen nach Eröffnung und
// Schluss aus der Verkäuferplanung. Die App ist die einzige Quelle.
// Bis die Google-Schnittstelle freigeschaltet ist: von Hand übertragen und hier
// als übertragen markieren; die Seite zeigt, was sich seitdem geändert hat.
// Rechenlogik: lib/googleAbgleich.ts.

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Copy, Store } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import type { VtFeiertag, VtGoogleAbgleich, VtStand, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";
import { planungsSaison } from "@/lib/vertrieb";
import { datumKurz, wochentagVon } from "@/lib/tagesplan";
import { sucheNormal } from "@/lib/suche";
import {
  abgleichUnterschiede,
  googleSollBerechnen,
  periodenText,
  sollAlsText,
  STATUS_TEXT,
  WOCHENTAG_LANG,
  type AbgleichZustand,
  type GoogleSollInfo,
} from "@/lib/googleAbgleich";

const RASTER =
  "flex flex-wrap items-center gap-x-4 gap-y-1 md:grid md:grid-cols-[1.25rem_minmax(10rem,1fr)_9rem_11rem_6rem_10rem] md:gap-x-3";

function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}
function zeitpunktDE(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

type Zeile = {
  s: VtStand;
  info: GoogleSollInfo;
  abgleich: VtGoogleAbgleich | null;
  zustand: AbgleichZustand;
  unterschiede: string[];
};

export default function VertriebGooglePage() {
  const { profile } = useProfile();
  const darfSchreiben = darf(profile, "vertrieb.planung:S");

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

  const heute = heuteIso();

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const jahr = Number(heuteIso().slice(0, 4));
    const [s, z, ss, f, a, g] = await Promise.all([
      sb.from("vt_stand").select("*").eq("aktiv", true).order("nummer"),
      sb.from("vt_stand_zeit").select("*"),
      sb.from("vt_stand_saison").select("*").in("saison_jahr", [...new Set([jahr, planungsSaison()])]),
      sb.from("vt_feiertag").select("*").gte("datum", heuteIso()),
      sb.from("vt_tag_aenderung").select("*").gte("datum", heuteIso()).or("geschlossen.eq.true,employee_id.is.null"),
      sb.from("vt_google_abgleich").select("*"),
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
    setLoading(false);
  }, []);
  useEffect(() => {
    load();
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
      return { s, info, abgleich, zustand, unterschiede };
    });
  }, [staende, zeiten, standSaison, feiertage, aenderungen, abgleiche, heute]);

  const anzahl = useMemo(
    () => ({
      alle: zeilen.length,
      offen: zeilen.filter((z) => z.zustand !== "aktuell").length,
      ohneId: zeilen.filter((z) => !z.s.google_id).length,
      wechselBald: zeilen.filter((z) => z.info.naechsterWechsel && z.info.naechsterWechsel.datum <= plus7(heute)).length,
    }),
    [zeilen, heute]
  );

  const sichtbar = useMemo(() => {
    const q = sucheNormal(suche);
    return zeilen
      .filter((z) => !q || sucheNormal(`${z.s.nummer} ${z.s.name} ${z.s.adresse ?? ""}`).includes(q))
      .filter((z) => (filter === "offen" ? z.zustand !== "aktuell" : filter === "ohneId" ? !z.s.google_id : true));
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

      <div className="rounded-lg border border-linie bg-white px-4 py-3 text-sm text-neutral-700">
        <span className="font-medium text-neutral-900">Google-Schnittstelle noch nicht freigeschaltet.</span> Bis dahin: Änderungen von Hand ins
        Unternehmensprofil übertragen und den Stand hier als übertragen markieren. Mit der Freigabe sendet die App dasselbe automatisch.
      </div>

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
            ["offen", `Zu übertragen ${anzahl.offen}`],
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
                    {z.zustand === "aktuell" ? (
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
                      {z.zustand === "geaendert" && (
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
                      <section className="flex flex-col gap-2">
                        <h3 className="font-semibold text-neutral-900">Übertragen</h3>
                        <p className="text-neutral-600">
                          Im Unternehmensprofil „{z.s.name}“ Status, Öffnungszeiten und besondere Öffnungszeiten wie links eintragen, dann hier markieren.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button className="btn-secondary" onClick={() => textKopieren(z)}>
                            <Copy className="h-4 w-4" /> Als Text kopieren
                          </button>
                          {darfSchreiben && (
                            <button
                              className="btn"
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
                      {darfSchreiben && (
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
                          <p className="text-xs text-neutral-500">Steht bei Google unter Profil → ⋮ → Profileinstellungen. Wird für das automatische Senden gebraucht.</p>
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
