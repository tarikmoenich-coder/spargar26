"use client";

// Reiter „Vermieter & Miete“ am Stand (Standmieten Paket 2). Nur mit Recht
// vertrieb.mieten; Datenbank prüft dasselbe (vt_mieten_darf).
import { useCallback, useEffect, useMemo, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import VermieterFormular from "@/components/VermieterFormular";
import {
  BAR_RHYTHMEN,
  EINHEITEN,
  VERTRAG_KANAELE,
  VERTRAG_STATUS,
  ZAHLUNGSARTEN,
  ibanAnzeige,
  labelVon,
  mieteKurz,
  telLink,
  vermieterName,
} from "@/lib/standmieten";
import { formatDatumDE, formatEuro } from "@/lib/format";
import { planungsSaison } from "@/lib/vertrieb";
import type { VtStand, VtStandMiete, VtStandMieteRate, VtVermieter } from "@/lib/types";

type MieteForm = {
  betrag: string;
  einheit: string;
  kaution: string;
  zusatzkosten: string;
  zahlungsart: string;
  bar_rhythmus: string;
  verwendungszweck: string;
  gegenleistung_ware: string;
  vertrag_status: string;
  vertrag_am: string;
  vertrag_kanal: string;
  dauervertrag: boolean;
  rechnung_erhalten_am: string;
  notiz: string;
};

const zahl = (x: number | null | undefined) => (x == null ? "" : String(x).replace(".", ","));

function ausMiete(m: VtStandMiete | null): MieteForm {
  return {
    betrag: zahl(m?.betrag),
    einheit: m?.einheit ?? "saison",
    kaution: zahl(m?.kaution),
    zusatzkosten: m?.zusatzkosten ?? "",
    zahlungsart: m?.zahlungsart ?? "",
    bar_rhythmus: m?.bar_rhythmus ?? "",
    verwendungszweck: m?.verwendungszweck ?? "",
    gegenleistung_ware: m?.gegenleistung_ware ?? "",
    vertrag_status: m?.vertrag_status ?? "offen",
    vertrag_am: m?.vertrag_am ?? "",
    vertrag_kanal: m?.vertrag_kanal ?? "",
    dauervertrag: m?.dauervertrag ?? false,
    rechnung_erhalten_am: m?.rechnung_erhalten_am ?? "",
    notiz: m?.notiz ?? "",
  };
}

// "1.234,50" / "1234.5" -> 1234.5; leer -> null; ungültig -> NaN
function betragLesen(t: string): number | null {
  const s = t.trim().replace(/\s|€/g, "");
  if (!s) return null;
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

const heute = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

export default function StandMiete({
  stand,
  darfPflegen,
  userId,
  onStandGeaendert,
}: {
  stand: VtStand;
  darfPflegen: boolean;
  userId: string | null;
  onStandGeaendert: () => void;
}) {
  const [vermieterListe, setVermieterListe] = useState<VtVermieter[]>([]);
  const [mieten, setMieten] = useState<VtStandMiete[]>([]);
  const [raten, setRaten] = useState<VtStandMieteRate[]>([]);
  const [jahr, setJahr] = useState(planungsSaison());
  const [fehler, setFehler] = useState<string | null>(null);
  const [vermieterForm, setVermieterForm] = useState<"neu" | "bearbeiten" | null>(null);
  const [mieteBearbeiten, setMieteBearbeiten] = useState(false);
  const [mf, setMf] = useState<MieteForm>(() => ausMiete(null));
  const [arbeitet, setArbeitet] = useState(false);
  const [neueRate, setNeueRate] = useState({ faellig_am: "", betrag: "" });

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [v, m] = await Promise.all([
      sb.from("vt_vermieter").select("*").order("firma", { nullsFirst: false }).order("ansprechpartner"),
      sb.from("vt_stand_miete").select("*").eq("stand_id", stand.id).order("saison_jahr"),
    ]);
    const ms = (m.data as VtStandMiete[]) ?? [];
    const r = ms.length
      ? await sb.from("vt_stand_miete_rate").select("*").in("miete_id", ms.map((x) => x.id)).order("faellig_am")
      : { data: [], error: null };
    setFehler(v.error?.message ?? m.error?.message ?? r.error?.message ?? null);
    setVermieterListe((v.data as VtVermieter[]) ?? []);
    setMieten(ms);
    setRaten((r.data as VtStandMieteRate[]) ?? []);
  }, [stand.id]);

  useEffect(() => {
    load();
  }, [load]);

  const vermieter = vermieterListe.find((v) => v.id === stand.vermieter_id) ?? null;
  const miete = mieten.find((m) => m.saison_jahr === jahr) ?? null;
  const vorjahr = mieten.find((m) => m.saison_jahr === jahr - 1) ?? null;
  const ratenJahr = raten.filter((r) => r.miete_id === miete?.id);
  const jahre = useMemo(() => {
    const ps = planungsSaison();
    const min = Math.min(ps - 1, ...mieten.map((m) => m.saison_jahr));
    const liste: number[] = [];
    for (let j = ps + 1; j >= min; j--) liste.push(j);
    return liste;
  }, [mieten]);

  async function vermieterSetzen(id: number | null) {
    setFehler(null);
    const { error } = await getSupabaseClient().rpc("vt_stand_vermieter_setzen", { p_stand_id: stand.id, p_vermieter_id: id });
    if (error) return setFehler(error.message);
    onStandGeaendert();
  }

  function mieteOeffnen() {
    setMf(ausMiete(miete));
    setFehler(null);
    setMieteBearbeiten(true);
  }

  async function mieteSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (arbeitet) return;
    setFehler(null);
    const betrag = betragLesen(mf.betrag);
    const kaution = betragLesen(mf.kaution);
    if (Number.isNaN(betrag)) return setFehler("Miete: bitte einen Betrag wie 1.785,00 eintragen.");
    if (Number.isNaN(kaution)) return setFehler("Kaution: bitte einen Betrag wie 500,00 eintragen.");
    const t = (x: string) => x.trim() || null;
    const statusNeu = mf.vertrag_status !== (miete?.vertrag_status ?? "offen");
    const daten = {
      stand_id: stand.id,
      saison_jahr: jahr,
      betrag,
      einheit: betrag == null ? null : mf.einheit || null,
      kaution,
      zusatzkosten: t(mf.zusatzkosten),
      zahlungsart: mf.zahlungsart || null,
      bar_rhythmus: mf.zahlungsart === "bar" ? mf.bar_rhythmus || null : null,
      verwendungszweck: ["ueberweisung", "rechnung", "vorauszahlung"].includes(mf.zahlungsart) ? t(mf.verwendungszweck) : null,
      gegenleistung_ware: mf.zahlungsart === "ware" ? t(mf.gegenleistung_ware) : null,
      vertrag_status: mf.vertrag_status,
      vertrag_am: mf.vertrag_am || (statusNeu && ["zugesagt", "bestaetigt"].includes(mf.vertrag_status) ? heute() : null),
      vertrag_kanal: mf.vertrag_kanal || null,
      dauervertrag: mf.dauervertrag,
      rechnung_erhalten_am: mf.rechnung_erhalten_am || null,
      notiz: t(mf.notiz),
      ...(statusNeu ? { vertrag_von: userId } : {}),
    };
    setArbeitet(true);
    const { error } = await getSupabaseClient().from("vt_stand_miete").upsert(daten, { onConflict: "stand_id,saison_jahr" });
    setArbeitet(false);
    if (error) return setFehler(error.message);
    setMieteBearbeiten(false);
    load();
  }

  async function mieteLoeschen() {
    if (!miete || !window.confirm(`Vereinbarung ${jahr} samt ${ratenJahr.length} Fälligkeiten löschen?`)) return;
    const { error } = await getSupabaseClient().from("vt_stand_miete").delete().eq("id", miete.id);
    if (error) return setFehler(error.message);
    setMieteBearbeiten(false);
    load();
  }

  async function vorjahrUebernehmen() {
    if (arbeitet) return;
    setArbeitet(true);
    setFehler(null);
    const { error } = await getSupabaseClient().rpc("vt_miete_vorjahr_uebernehmen", { p_jahr: jahr, p_stand_id: stand.id });
    setArbeitet(false);
    if (error) return setFehler(error.message);
    load();
  }

  async function rateAnlegen(e: React.FormEvent) {
    e.preventDefault();
    if (!miete || arbeitet) return;
    const betrag = betragLesen(neueRate.betrag);
    if (!neueRate.faellig_am) return setFehler("Fälligkeit: bitte ein Datum wählen.");
    if (Number.isNaN(betrag)) return setFehler("Rate: bitte einen Betrag wie 892,50 eintragen.");
    setArbeitet(true);
    const { error } = await getSupabaseClient().from("vt_stand_miete_rate").insert({ miete_id: miete.id, faellig_am: neueRate.faellig_am, betrag });
    setArbeitet(false);
    if (error) return setFehler(error.message);
    setNeueRate({ faellig_am: "", betrag: "" });
    load();
  }

  async function rateBezahlt(r: VtStandMieteRate, bezahlt: boolean) {
    const { error } = await getSupabaseClient()
      .from("vt_stand_miete_rate")
      .update(bezahlt ? { bezahlt_am: heute(), bezahlt_von: userId } : { bezahlt_am: null, bezahlt_von: null })
      .eq("id", r.id);
    if (error) return setFehler(error.message);
    load();
  }

  async function rateDatum(r: VtStandMieteRate, bezahlt_am: string) {
    if (!bezahlt_am) return;
    const { error } = await getSupabaseClient().from("vt_stand_miete_rate").update({ bezahlt_am }).eq("id", r.id);
    if (error) return setFehler(error.message);
    load();
  }

  async function rateLoeschen(r: VtStandMieteRate) {
    if (!window.confirm(`Fälligkeit ${formatDatumDE(r.faellig_am)} löschen?`)) return;
    const { error } = await getSupabaseClient().from("vt_stand_miete_rate").delete().eq("id", r.id);
    if (error) return setFehler(error.message);
    load();
  }

  const summeRaten = ratenJahr.reduce((s, r) => s + (r.betrag ?? 0), 0);
  const aktiveVermieter = vermieterListe.filter((v) => v.aktiv || v.id === stand.vermieter_id);

  return (
    <div className="flex flex-col gap-4">
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}

      {/* Vermieter */}
      <section className="card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-emerald-900">Vermieter</h2>
          {darfPflegen && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <select value={stand.vermieter_id ?? ""} onChange={(e) => vermieterSetzen(e.target.value ? Number(e.target.value) : null)}>
                <option value="">— keiner zugeordnet —</option>
                {aktiveVermieter.map((v) => (
                  <option key={v.id} value={v.id}>
                    {vermieterName(v)}
                  </option>
                ))}
              </select>
              {vermieter && (
                <button className="btn-secondary" onClick={() => setVermieterForm("bearbeiten")}>
                  Bearbeiten
                </button>
              )}
              <button className="btn-secondary" onClick={() => setVermieterForm("neu")}>
                Neuer Vermieter
              </button>
            </div>
          )}
        </div>
        {vermieterForm && (
          <VermieterFormular
            vermieter={vermieterForm === "bearbeiten" ? vermieter : null}
            onAbbrechen={() => setVermieterForm(null)}
            onGespeichert={async (v) => {
              const neu = vermieterForm === "neu";
              setVermieterForm(null);
              if (neu) await vermieterSetzen(v.id);
              else onStandGeaendert();
              load();
            }}
          />
        )}
        {vermieter ? (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-neutral-500">Name</dt>
            <dd>{vermieterName(vermieter)}</dd>
            <dt className="text-neutral-500">Kontakt</dt>
            <dd className="flex flex-wrap gap-x-4 gap-y-1">
              {[vermieter.telefon, vermieter.mobil].filter(Boolean).map((n) => (
                <a key={n} href={telLink(n!)} className="text-emerald-700 hover:underline">
                  {n}
                </a>
              ))}
              {vermieter.email && (
                <a href={`mailto:${vermieter.email}`} className="text-emerald-700 hover:underline">
                  {vermieter.email}
                </a>
              )}
              {!vermieter.telefon && !vermieter.mobil && !vermieter.email && <span className="text-neutral-400">—</span>}
            </dd>
            {vermieter.anschrift && (
              <>
                <dt className="text-neutral-500">Anschrift</dt>
                <dd className="whitespace-pre-line">{vermieter.anschrift}</dd>
              </>
            )}
            <dt className="text-neutral-500">Bankverbindung</dt>
            <dd className="tabular-nums">
              {vermieter.iban ? (
                <>
                  {ibanAnzeige(vermieter.iban)}
                  {vermieter.bic && <span className="text-neutral-500"> · {vermieter.bic}</span>}
                  {vermieter.kontoinhaber && <span className="text-neutral-500"> · {vermieter.kontoinhaber}</span>}
                </>
              ) : (
                <span className="text-neutral-400">—</span>
              )}
            </dd>
            {vermieter.notiz && (
              <>
                <dt className="text-neutral-500">Notiz</dt>
                <dd className="whitespace-pre-line">{vermieter.notiz}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-sm text-neutral-500">Diesem Stand ist noch kein Vermieter zugeordnet.</p>
        )}
      </section>

      {/* Vereinbarung je Saison */}
      <section className="card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-emerald-900">Miete</h2>
          <label className="flex items-center gap-2 text-sm">
            Saison
            <select
              value={jahr}
              onChange={(e) => {
                setJahr(Number(e.target.value));
                setMieteBearbeiten(false);
              }}
            >
              {jahre.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          </label>
        </div>

        {!miete && !mieteBearbeiten && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-neutral-500">Für {jahr} ist noch keine Miete eingetragen.</span>
            {darfPflegen && vorjahr && (
              <button className="btn" disabled={arbeitet} onClick={vorjahrUebernehmen} title={`Vereinbarung ${jahr - 1} (${mieteKurz(vorjahr) || "ohne Betrag"}) samt Fälligkeiten übernehmen - Daten ein Jahr später, Zahlungen leer`}>
                Wie {jahr - 1} übernehmen
              </button>
            )}
            {darfPflegen && (
              <button className="btn-secondary" onClick={mieteOeffnen}>
                Miete eintragen
              </button>
            )}
          </div>
        )}

        {miete && !mieteBearbeiten && (
          <>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-neutral-500">Miete</dt>
              <dd>
                {mieteKurz(miete) || <span className="text-neutral-400">—</span>}
                {miete.kaution != null && <span className="text-neutral-500"> · Kaution {formatEuro(miete.kaution)} €</span>}
              </dd>
              {miete.zusatzkosten && (
                <>
                  <dt className="text-neutral-500">Zusatzkosten</dt>
                  <dd>{miete.zusatzkosten}</dd>
                </>
              )}
              <dt className="text-neutral-500">Zahlung</dt>
              <dd>
                {labelVon(ZAHLUNGSARTEN, miete.zahlungsart) || <span className="text-neutral-400">—</span>}
                {miete.bar_rhythmus && <span> · {labelVon(BAR_RHYTHMEN, miete.bar_rhythmus)}</span>}
                {miete.verwendungszweck && <span className="text-neutral-500"> · Verwendungszweck „{miete.verwendungszweck}“</span>}
                {miete.gegenleistung_ware && <span className="text-neutral-500"> · {miete.gegenleistung_ware}</span>}
                {miete.zahlungsart === "rechnung" && (
                  <span className={miete.rechnung_erhalten_am ? "text-neutral-500" : "text-amber-700"}>
                    {" "}
                    · {miete.rechnung_erhalten_am ? `Rechnung erhalten ${formatDatumDE(miete.rechnung_erhalten_am)}` : "Rechnung noch nicht da"}
                  </span>
                )}
              </dd>
              <dt className="text-neutral-500">Vereinbarung</dt>
              <dd>
                <span className={miete.vertrag_status === "abgesagt" ? "badge-danger" : miete.vertrag_status === "bestaetigt" ? "badge-ok" : miete.vertrag_status === "zugesagt" ? "badge-info" : "badge-warn"}>
                  {labelVon(VERTRAG_STATUS, miete.vertrag_status)}
                </span>
                {miete.vertrag_am && <span className="text-neutral-500"> am {formatDatumDE(miete.vertrag_am)}</span>}
                {miete.vertrag_kanal && <span className="text-neutral-500"> per {labelVon(VERTRAG_KANAELE, miete.vertrag_kanal)}</span>}
                {miete.dauervertrag && <span className="text-neutral-500"> · läuft weiter (Dauervertrag)</span>}
              </dd>
              {miete.notiz && (
                <>
                  <dt className="text-neutral-500">Notiz</dt>
                  <dd className="whitespace-pre-line">{miete.notiz}</dd>
                </>
              )}
            </dl>
            {darfPflegen && (
              <div>
                <button className="btn-secondary" onClick={mieteOeffnen}>
                  Bearbeiten
                </button>
              </div>
            )}

            {/* Fälligkeiten */}
            <div className="mt-2 flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Fälligkeiten</h3>
              {ratenJahr.length === 0 ? (
                <p className="text-sm text-neutral-500">Keine Fälligkeiten eingetragen.</p>
              ) : (
                <table className="text-sm">
                  <thead>
                    <tr>
                      <th>fällig am</th>
                      <th className="text-right">Betrag</th>
                      <th>bezahlt</th>
                      {darfPflegen && <th></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {ratenJahr.map((r) => {
                      const ueberfaellig = !r.bezahlt_am && r.faellig_am < heute();
                      return (
                        <tr key={r.id}>
                          <td className={ueberfaellig ? "text-beere-600" : ""}>
                            {formatDatumDE(r.faellig_am)}
                            {ueberfaellig && <span className="badge-danger ml-2">überfällig</span>}
                          </td>
                          <td className="text-right tabular-nums">{r.betrag != null ? `${formatEuro(r.betrag)} €` : "—"}</td>
                          <td>
                            <div className="flex items-center gap-2">
                              <input type="checkbox" disabled={!darfPflegen} checked={!!r.bezahlt_am} onChange={(e) => rateBezahlt(r, e.target.checked)} />
                              {r.bezahlt_am &&
                                (darfPflegen ? (
                                  <input type="date" className="w-36" value={r.bezahlt_am} onChange={(e) => rateDatum(r, e.target.value)} />
                                ) : (
                                  formatDatumDE(r.bezahlt_am)
                                ))}
                            </div>
                          </td>
                          {darfPflegen && (
                            <td>
                              <button className="text-xs text-neutral-500 hover:text-beere-600" onClick={() => rateLoeschen(r)}>
                                löschen
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {ratenJahr.length > 1 && (
                      <tr>
                        <td className="text-neutral-500">Summe</td>
                        <td className="text-right font-medium tabular-nums">{formatEuro(summeRaten)} €</td>
                        <td colSpan={darfPflegen ? 2 : 1}></td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
              {darfPflegen && (
                <form onSubmit={rateAnlegen} className="flex flex-wrap items-end gap-2 text-sm">
                  <label className="flex flex-col gap-1">
                    fällig am
                    <input type="date" value={neueRate.faellig_am} onChange={(e) => setNeueRate({ ...neueRate, faellig_am: e.target.value })} />
                  </label>
                  <label className="flex flex-col gap-1">
                    Betrag €
                    <input className="w-28" inputMode="decimal" value={neueRate.betrag} placeholder={miete.betrag != null && ratenJahr.length === 0 ? zahl(miete.betrag) : ""} onChange={(e) => setNeueRate({ ...neueRate, betrag: e.target.value })} />
                  </label>
                  <button type="submit" className="btn-secondary" disabled={arbeitet}>
                    Fälligkeit hinzufügen
                  </button>
                </form>
              )}
            </div>
          </>
        )}

        {mieteBearbeiten && (
          <form onSubmit={mieteSpeichern} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-sm">
                Miete €
                <input inputMode="decimal" value={mf.betrag} onChange={(e) => setMf({ ...mf, betrag: e.target.value })} placeholder="leer = keine Geldmiete" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                je
                <select value={mf.einheit} onChange={(e) => setMf({ ...mf, einheit: e.target.value })}>
                  {EINHEITEN.map((x) => (
                    <option key={x.wert} value={x.wert}>
                      {x.kurz}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Kaution €
                <input inputMode="decimal" value={mf.kaution} onChange={(e) => setMf({ ...mf, kaution: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Zusatzkosten
                <input value={mf.zusatzkosten} maxLength={500} onChange={(e) => setMf({ ...mf, zusatzkosten: e.target.value })} placeholder="z. B. Strom pauschal 50 €" />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Zahlung
                <select value={mf.zahlungsart} onChange={(e) => setMf({ ...mf, zahlungsart: e.target.value })}>
                  <option value="">—</option>
                  {ZAHLUNGSARTEN.map((x) => (
                    <option key={x.wert} value={x.wert}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              {mf.zahlungsart === "bar" && (
                <label className="flex flex-col gap-1 text-sm">
                  bar, wie oft
                  <select value={mf.bar_rhythmus} onChange={(e) => setMf({ ...mf, bar_rhythmus: e.target.value })}>
                    <option value="">—</option>
                    {BAR_RHYTHMEN.map((x) => (
                      <option key={x.wert} value={x.wert}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {["ueberweisung", "rechnung", "vorauszahlung"].includes(mf.zahlungsart) && (
                <label className="col-span-2 flex flex-col gap-1 text-sm">
                  Verwendungszweck
                  <input value={mf.verwendungszweck} maxLength={140} onChange={(e) => setMf({ ...mf, verwendungszweck: e.target.value })} />
                </label>
              )}
              {mf.zahlungsart === "ware" && (
                <label className="col-span-2 flex flex-col gap-1 text-sm">
                  Gegenleistung in Ware
                  <input value={mf.gegenleistung_ware} maxLength={1000} onChange={(e) => setMf({ ...mf, gegenleistung_ware: e.target.value })} placeholder="z. B. 2 kg Spargel je Woche" />
                </label>
              )}
              {mf.zahlungsart === "rechnung" && (
                <label className="flex flex-col gap-1 text-sm">
                  Rechnung erhalten am
                  <input type="date" value={mf.rechnung_erhalten_am} onChange={(e) => setMf({ ...mf, rechnung_erhalten_am: e.target.value })} />
                </label>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-sm">
                Vereinbarung
                <select value={mf.vertrag_status} onChange={(e) => setMf({ ...mf, vertrag_status: e.target.value })}>
                  {VERTRAG_STATUS.map((x) => (
                    <option key={x.wert} value={x.wert}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                am
                <input type="date" value={mf.vertrag_am} onChange={(e) => setMf({ ...mf, vertrag_am: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                per
                <select value={mf.vertrag_kanal} onChange={(e) => setMf({ ...mf, vertrag_kanal: e.target.value })}>
                  <option value="">—</option>
                  {VERTRAG_KANAELE.map((x) => (
                    <option key={x.wert} value={x.wert}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 self-end text-sm" title="Vertrag läuft ohne neue Absprache weiter - bei „Wie Vorjahr übernehmen“ gleich als bestätigt">
                <input type="checkbox" checked={mf.dauervertrag} onChange={(e) => setMf({ ...mf, dauervertrag: e.target.checked })} />
                Dauervertrag
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm">
              Notiz
              <textarea rows={2} maxLength={4000} value={mf.notiz} onChange={(e) => setMf({ ...mf, notiz: e.target.value })} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className="btn" disabled={arbeitet}>
                {arbeitet ? "Speichert…" : "Speichern"}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setMieteBearbeiten(false)}>
                Abbrechen
              </button>
              {miete && (
                <button type="button" className="btn-danger ml-auto" onClick={mieteLoeschen}>
                  Vereinbarung löschen
                </button>
              )}
            </div>
          </form>
        )}

        {mieten.filter((m) => m.saison_jahr !== jahr).length > 0 && (
          <div className="border-t border-linie pt-2 text-xs text-neutral-500">
            Andere Jahre:{" "}
            {mieten
              .filter((m) => m.saison_jahr !== jahr)
              .map((m) => (
                <button key={m.id} className="mr-3 hover:underline" onClick={() => setJahr(m.saison_jahr)}>
                  {m.saison_jahr}: {mieteKurz(m) || "ohne Betrag"} ({labelVon(VERTRAG_STATUS, m.vertrag_status)})
                </button>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
