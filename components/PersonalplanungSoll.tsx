"use client";

// Personalplanung → Soll & Übersicht (Nutzer-Vorgabe 2026-11-21).
// Soll je Herkunft = was von den Vermittlern kommen soll. Gespeichert in
// unterkunft_herkunft_plan.soll_anzahl - dieselbe Zahl nutzt die
// Herkunfts-Bettenplanung (es gibt bewusst nur EIN Soll). Daneben das Ist:
// zugesagte Personen (Namen + Platzhalter, ohne Reserve), die
// Führerschein-Quote (pro 5 Personen einer mit B) und Platzhalter zum
// Planen, solange die Vermittler nur Zahlen schicken.
// Seit 2026-12-14 (Nutzer-Vorgabe) zusätzlich EIN Soll je Einsatzbereich
// und Saison über alle Herkünfte (einsatzbereich_soll), eingetragen neben
// den Saisonzeiträumen. Unabhängig vom Soll je Herkunft.
import { useState } from "react";
import { Download } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { formatDatumDE } from "@/lib/format";
import { dbFehlerText } from "@/lib/dbFehler";
import { zusagenExportieren, zusagenFuerHerkunft } from "@/lib/zusagenExport";
import {
  bereichFarbe,
  fuehrerscheinZiel,
  hatFuehrerscheinB,
  istZugesagt,
  vollHinweis,
} from "@/lib/personalplanung";
import type {
  Einsatzbereich,
  EinsatzbereichSoll,
  EinsatzbereichZeitraum,
  Herkunft,
  PersonalKandidat,
  UnterkunftHerkunftPlan,
} from "@/lib/types";

interface Props {
  saisonJahr: number;
  herkuenfte: Herkunft[];
  einsatzbereiche: Einsatzbereich[];
  // Alle aktiven (nicht stornierten, nicht abgelehnten) Kandidaten DIESES
  // Saisonjahres.
  kandidaten: PersonalKandidat[];
  // Zusätzlich die Abgelehnten - nur für das Excel an den Vermittler.
  abgelehnte: PersonalKandidat[];
  // "Neu" (noch nie hier) - gleiche Regel wie das Etikett in der Namensliste,
  // für den Zusatz "(neu)" im Vermittler-Export.
  istNeu: (k: PersonalKandidat) => boolean;
  sollPlan: UnterkunftHerkunftPlan[];
  sollBereich: EinsatzbereichSoll[];
  zeitraeume: EinsatzbereichZeitraum[];
  canEdit: boolean;
  // Geschäftsbereich neuer Platzhalter (Stufe 2)
  bereich: string;
  onGeaendert: () => void;
}

interface Zeile {
  herkunft: string;
  soll: number;
  zugesagt: number;
  namen: number;
  platzhalter: number;
  reserve: number;
  fsB: number;
  fsBPlatzhalter: number;
  ohneDatum: number;
}

export default function PersonalplanungSoll({
  saisonJahr,
  herkuenfte,
  einsatzbereiche,
  kandidaten,
  abgelehnte,
  istNeu,
  sollPlan,
  sollBereich,
  zeitraeume,
  canEdit,
  bereich,
  onGeaendert,
}: Props) {
  const exportListe = [...kandidaten, ...abgelehnte];
  const exportAnzahl = (h: string) => {
    const x = zusagenFuerHerkunft(exportListe, h, saisonJahr);
    return x.benannt.length + x.reserve.length + x.abgelehnt.length;
  };
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  // herkunft -> eingegebene Anzahl neuer Platzhalter (leer = Vorschlag)
  const [anzahlNeu, setAnzahlNeu] = useState<Record<string, string>>({});

  const sollVon = (h: string) =>
    sollPlan.find((p) => p.saison_jahr === saisonJahr && p.herkunft === h)
      ?.soll_anzahl ?? 0;
  // Soll eines Einsatzbereichs in dieser Saison (null = kein Soll gesetzt).
  const bereichSoll = (b: string) =>
    sollBereich.find((s) => s.saison_jahr === saisonJahr && s.einsatzbereich === b)
      ?.soll_anzahl ?? null;

  const zeilen: Zeile[] = herkuenfte.map((h) => {
    const liste = kandidaten.filter((k) => k.herkunft === h.wert);
    const zu = liste.filter(istZugesagt);
    return {
      herkunft: h.wert,
      soll: sollVon(h.wert),
      zugesagt: zu.length,
      namen: zu.filter((k) => !k.platzhalter).length,
      platzhalter: zu.filter((k) => k.platzhalter).length,
      reserve: liste.filter((k) => k.reserve).length,
      fsB: zu.filter(hatFuehrerscheinB).length,
      fsBPlatzhalter: zu.filter((k) => k.platzhalter && hatFuehrerscheinB(k))
        .length,
      ohneDatum: zu.filter((k) => !k.geplante_ankunft).length,
    };
  });
  const ohneHerkunft = kandidaten.filter((k) => !k.herkunft && istZugesagt(k));

  const summe = zeilen.reduce(
    (s, z) => ({
      soll: s.soll + z.soll,
      zugesagt: s.zugesagt + z.zugesagt,
      namen: s.namen + z.namen,
      platzhalter: s.platzhalter + z.platzhalter,
      reserve: s.reserve + z.reserve,
      fsB: s.fsB + z.fsB,
      fsZiel: s.fsZiel + fuehrerscheinZiel(z.soll > 0 ? z.soll : z.zugesagt),
      ohneDatum: s.ohneDatum + z.ohneDatum,
    }),
    {
      soll: 0,
      zugesagt: 0,
      namen: 0,
      platzhalter: 0,
      reserve: 0,
      fsB: 0,
      fsZiel: 0,
      ohneDatum: 0,
    }
  );

  async function sollSpeichern(herkunft: string, wert: string) {
    const neu = Math.max(0, Math.round(Number(wert) || 0));
    if (neu === sollVon(herkunft)) return;
    setFehler(null);
    // Upsert setzt nur die übergebenen Spalten - ein vorhandener
    // Anreise-Hinweis der Bettenplanung bleibt erhalten.
    const { error } = await getSupabaseClient()
      .from("unterkunft_herkunft_plan")
      .upsert(
        { saison_jahr: saisonJahr, herkunft, soll_anzahl: neu },
        { onConflict: "saison_jahr,herkunft" }
      );
    if (error) {
      setFehler(dbFehlerText(error));
      return;
    }
    onGeaendert();
  }

  // Soll eines Einsatzbereichs: Zahl (auch 0) speichern, leeres Feld
  // entfernt das Soll.
  async function bereichSollSpeichern(b: string, wert: string) {
    const alt = bereichSoll(b);
    const leer = wert.trim() === "";
    const neu = Math.max(0, Math.round(Number(wert) || 0));
    if (leer ? alt === null : alt === neu) return;
    setFehler(null);
    const supabase = getSupabaseClient();
    const { error } = leer
      ? await supabase
          .from("einsatzbereich_soll")
          .delete()
          .eq("saison_jahr", saisonJahr)
          .eq("einsatzbereich", b)
      : await supabase
          .from("einsatzbereich_soll")
          .upsert(
            { saison_jahr: saisonJahr, einsatzbereich: b, soll_anzahl: neu },
            { onConflict: "saison_jahr,einsatzbereich" }
          );
    if (error) {
      setFehler(dbFehlerText(error));
      return;
    }
    onGeaendert();
  }

  async function platzhalterAnlegen(
    herkunft: string,
    anzahl: number,
    einsatzbereich: string | null = null
  ) {
    if (anzahl <= 0) return;
    if (anzahl > 200) {
      setFehler("Bitte höchstens 200 Platzhalter auf einmal anlegen.");
      return;
    }
    const voll = vollHinweis({
      kandidaten,
      sollBereich,
      sollHerkunft: sollVon(herkunft),
      saisonJahr,
      herkunft,
      einsatzbereich,
      anzahl,
    });
    if (voll && !window.confirm(voll)) return;
    setLaeuft(true);
    setFehler(null);
    const zeilenNeu = Array.from({ length: anzahl }, () => ({
      platzhalter: true,
      bereich,
      herkunft,
      einsatzbereich,
      saison_jahr: saisonJahr,
      status: "geplant",
    }));
    const { error } = await getSupabaseClient()
      .from("personal_kandidaten")
      .insert(zeilenNeu);
    setLaeuft(false);
    if (error) {
      setFehler(dbFehlerText(error));
      return;
    }
    setAnzahlNeu((prev) => {
      const rest = { ...prev };
      delete rest[herkunft];
      return rest;
    });
    onGeaendert();
  }

  // Saisonzeitraum eines Bereichs speichern: beide Daten gesetzt -> anlegen/
  // ändern, beide leer -> entfernen.
  const zeitraumVon = (bereich: string) =>
    zeitraeume.find(
      (z) => z.einsatzbereich === bereich && z.saison_jahr === saisonJahr
    ) ?? null;
  const [zeitraumEntwurf, setZeitraumEntwurf] = useState<
    Record<string, { von: string; bis: string }>
  >({});
  const entwurfVon = (bereich: string) =>
    zeitraumEntwurf[`${saisonJahr}|${bereich}`] ?? {
      von: zeitraumVon(bereich)?.von ?? "",
      bis: zeitraumVon(bereich)?.bis ?? "",
    };

  async function zeitraumSpeichern(bereich: string, von: string, bis: string) {
    setFehler(null);
    const alt = zeitraumVon(bereich);
    if ((alt?.von ?? "") === von && (alt?.bis ?? "") === bis) return;
    const supabase = getSupabaseClient();
    if (!von && !bis) {
      if (!alt) return;
      const { error } = await supabase
        .from("einsatzbereich_zeitraum")
        .delete()
        .eq("einsatzbereich", bereich)
        .eq("saison_jahr", saisonJahr);
      if (error) setFehler(dbFehlerText(error));
      else onGeaendert();
      return;
    }
    if (!von || !bis) return; // erst speichern, wenn beide Daten da sind
    if (bis < von) {
      setFehler(`${bereich}: das Ende liegt vor dem Beginn.`);
      return;
    }
    const { error } = await supabase
      .from("einsatzbereich_zeitraum")
      .upsert(
        { einsatzbereich: bereich, saison_jahr: saisonJahr, von, bis },
        { onConflict: "einsatzbereich,saison_jahr" }
      );
    if (error) setFehler(dbFehlerText(error));
    else onGeaendert();
  }

  // Ist je Einsatzbereich (zugesagt inkl. Platzhalter, ohne Reserve; über
  // alle Herkünfte). b = null -> ohne Einsatzbereich.
  const zugesagteAlle = kandidaten.filter(istZugesagt);
  const istBereich = (b: string | null) =>
    zugesagteAlle.filter((k) => (b === null ? !k.einsatzbereich : k.einsatzbereich === b))
      .length;
  const sollGesetzt = einsatzbereiche
    .map((b) => bereichSoll(b.wert))
    .filter((x): x is number => x !== null);
  const sollSumme = sollGesetzt.length ? sollGesetzt.reduce((a, x) => a + x, 0) : null;
  // Farbe nur bei Abweichung (ruhige Liste): fehlt noch -> bernstein,
  // zu viele -> beere.
  const abweichung = (ist: number, soll: number | null) =>
    soll === null || ist === soll
      ? ""
      : ist < soll
        ? "text-amber-700"
        : "text-beere-600";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-emerald-800">
          Soll je Herkunft – Saison {saisonJahr}
        </h2>
        <p className="text-sm text-neutral-500">
          Soll = wie viele Personen du von der Herkunft bzw. dem Vermittler
          haben möchtest. Dieselbe Zahl gilt in der Herkunfts-Bettenplanung
          der Unterkünfte. Zugesagt = Namen + Platzhalter, ohne Reserve.
          Führerschein-Ziel: pro 5 Personen eine mit Klasse B (aufgerundet,
          bezogen auf das Soll; BE/C/CE zählen mit).
        </p>
        {fehler && (
          <p className="text-sm font-medium text-beere-600">⚠ {fehler}</p>
        )}
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Herkunft</th>
                <th>Soll</th>
                <th>Zugesagt</th>
                <th>davon Namen</th>
                <th>davon Platzhalter</th>
                <th>Differenz</th>
                <th>Reserve</th>
                <th>Führerschein B</th>
                <th>ohne Anreisedatum</th>
                <th title="Excel-Liste der zugesagten Personen mit Namen zum Verschicken an den Vermittler (ohne Personalnummer, Lohn, Notizen)">Liste für Vermittler</th>
                {canEdit && <th>Platzhalter anlegen</th>}
              </tr>
            </thead>
            <tbody>
              {zeilen.map((z) => {
                const diff = z.zugesagt - z.soll;
                const ziel = fuehrerscheinZiel(z.soll > 0 ? z.soll : z.zugesagt);
                const vorschlag = Math.max(0, z.soll - z.zugesagt);
                const eingabe = anzahlNeu[z.herkunft];
                const anzahl =
                  eingabe === undefined
                    ? vorschlag
                    : Math.max(0, Math.round(Number(eingabe) || 0));
                const leer = z.soll === 0 && z.zugesagt === 0 && z.reserve === 0;
                return (
                  <tr key={z.herkunft} className={leer ? "text-neutral-400" : ""}>
                    <td className="font-medium">{z.herkunft}</td>
                    <td>
                      {canEdit ? (
                        <input
                          key={`${saisonJahr}-${z.herkunft}-${z.soll}`}
                          type="number"
                          min={0}
                          className="w-20"
                          defaultValue={z.soll || ""}
                          placeholder="0"
                          onBlur={(e) => sollSpeichern(z.herkunft, e.target.value)}
                        />
                      ) : (
                        z.soll
                      )}
                    </td>
                    <td className="font-medium">{z.zugesagt}</td>
                    <td>{z.namen}</td>
                    <td>{z.platzhalter}</td>
                    <td
                      className={
                        z.soll === 0 && z.zugesagt === 0
                          ? ""
                          : diff === 0
                            ? "text-emerald-700"
                            : diff < 0
                              ? "font-medium text-amber-700"
                              : "font-medium text-beere-600"
                      }
                      title={
                        diff < 0
                          ? "Es fehlen noch Personen zum Soll"
                          : diff > 0
                            ? "Mehr zugesagt als Soll - ggf. Personen als Reserve markieren"
                            : undefined
                      }
                    >
                      {z.soll === 0 && z.zugesagt === 0
                        ? "—"
                        : diff === 0
                          ? "✓ 0"
                          : diff > 0
                            ? `+${diff}`
                            : diff}
                    </td>
                    <td>{z.reserve || "—"}</td>
                    <td
                      className={
                        ziel === 0
                          ? ""
                          : z.fsB >= ziel
                            ? "text-emerald-700"
                            : "font-medium text-amber-700"
                      }
                      title={
                        z.fsBPlatzhalter > 0
                          ? `davon ${z.fsBPlatzhalter} als Platzhalter mit Führerschein geplant`
                          : undefined
                      }
                    >
                      {ziel === 0
                        ? "—"
                        : `${z.fsB >= ziel ? "✓" : "⚠"} ${z.fsB} / ${ziel}`}
                      {z.fsBPlatzhalter > 0 && (
                        <span className="text-xs text-neutral-500">
                          {" "}
                          ({z.fsBPlatzhalter} geplant)
                        </span>
                      )}
                    </td>
                    <td className={z.ohneDatum > 0 ? "text-amber-700" : ""}>
                      {z.ohneDatum || "—"}
                    </td>
                    <td>
                      {exportAnzahl(z.herkunft) > 0 ? (
                        <button
                          type="button"
                          className="btn-secondary inline-flex items-center gap-1 text-xs"
                          onClick={() => zusagenExportieren(exportListe, z.herkunft, saisonJahr, einsatzbereiche.map((b) => b.wert), istNeu)}
                          title={`Excel für ${z.herkunft}: ${z.namen} zugesagt, dazu Reserve und nicht Berücksichtigte (ohne Grund)${z.platzhalter ? ` – ${z.platzhalter} Plätze ohne Namen im Kopf vermerkt` : ""}`}
                        >
                          <Download className="h-3.5 w-3.5" /> Excel
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    {canEdit && (
                      <td>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            className="w-16"
                            value={eingabe ?? (vorschlag || "")}
                            placeholder="0"
                            onChange={(e) =>
                              setAnzahlNeu((prev) => ({
                                ...prev,
                                [z.herkunft]: e.target.value,
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="btn-secondary text-xs"
                            disabled={laeuft || anzahl <= 0}
                            onClick={() => platzhalterAnlegen(z.herkunft, anzahl)}
                            title={
                              vorschlag > 0
                                ? `Vorschlag: ${vorschlag} = bis zum Soll auffüllen`
                                : undefined
                            }
                          >
                            anlegen
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              <tr className="border-t-2 border-linie font-semibold">
                <td>Summe</td>
                <td>{summe.soll}</td>
                <td>{summe.zugesagt}</td>
                <td>{summe.namen}</td>
                <td>{summe.platzhalter}</td>
                <td>
                  {summe.zugesagt - summe.soll > 0 ? "+" : ""}
                  {summe.zugesagt - summe.soll}
                </td>
                <td>{summe.reserve || "—"}</td>
                <td>
                  {summe.fsB} / {summe.fsZiel}
                </td>
                <td>{summe.ohneDatum || "—"}</td>
                <td></td>
                {canEdit && <td></td>}
              </tr>
            </tbody>
          </table>
        </div>
        {ohneHerkunft.length > 0 && (
          <p className="text-sm text-amber-700">
            ⚠ {ohneHerkunft.length} zugesagte Person(en) ohne Herkunft – zählen
            in keinem Soll.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-emerald-800">
          Saisonzeiträume &amp; Soll der Einsatzbereiche – {saisonJahr}
        </h2>
        <p className="text-sm text-neutral-500">
          Von–Bis je Einsatzbereich (z.B. Spargel, Erdbeeren, Zuckermais). Erscheint im
          Anreise-Zeitstrahl als Balken über den Säulen. Leer lassen, wenn ein
          Einsatzbereich keinen festen Zeitraum hat; beide Felder leeren entfernt ihn.
          Soll = wie viele Personen du für den Einsatzbereich insgesamt brauchst
          (über alle Herkünfte); Ist = zugesagt inkl. Platzhalter, ohne Reserve.
          Soll-Feld leeren = kein Soll. Den Einsatzbereich einer Person setzt du in
          der Namensliste.
        </p>
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Einsatzbereich</th>
                <th>von</th>
                <th>bis</th>
                <th>Wochen</th>
                <th>Soll</th>
                <th>Ist</th>
              </tr>
            </thead>
            <tbody>
              {einsatzbereiche.map((b) => {
                const e = entwurfVon(b.wert);
                const gespeichert = zeitraumVon(b.wert);
                const soll = bereichSoll(b.wert);
                const ist = istBereich(b.wert);
                const wochen = gespeichert
                  ? Math.round(
                      (new Date(gespeichert.bis).getTime() -
                        new Date(gespeichert.von).getTime()) /
                        (7 * 86400000)
                    )
                  : null;
                const setze = (feld: "von" | "bis", wert: string) =>
                  setZeitraumEntwurf((prev) => ({
                    ...prev,
                    [`${saisonJahr}|${b.wert}`]: { ...e, [feld]: wert },
                  }));
                return (
                  <tr key={b.wert}>
                    <td>
                      <span className="flex items-center gap-2">
                        <span
                          className="inline-block h-3 w-3 rounded-sm"
                          style={{ background: bereichFarbe(einsatzbereiche, b.wert) }}
                        />
                        {b.wert}
                      </span>
                    </td>
                    {(["von", "bis"] as const).map((feld) => (
                      <td key={feld}>
                        {canEdit ? (
                          <input
                            type="date"
                            min={`${saisonJahr}-01-01`}
                            max={`${saisonJahr}-12-31`}
                            value={e[feld]}
                            onChange={(ev) => setze(feld, ev.target.value)}
                            onBlur={(ev) =>
                              zeitraumSpeichern(
                                b.wert,
                                feld === "von" ? ev.target.value : e.von,
                                feld === "bis" ? ev.target.value : e.bis
                              )
                            }
                          />
                        ) : (
                          formatDatumDE(gespeichert?.[feld] ?? null)
                        )}
                      </td>
                    ))}
                    <td className="text-neutral-500">
                      {wochen !== null ? `${wochen} Wo.` : "—"}
                    </td>
                    <td>
                      {canEdit ? (
                        <input
                          key={`${saisonJahr}-${b.wert}-${soll ?? ""}`}
                          type="number"
                          min={0}
                          className="w-20"
                          aria-label={`Soll ${b.wert}`}
                          defaultValue={soll ?? ""}
                          placeholder="–"
                          onBlur={(ev) => bereichSollSpeichern(b.wert, ev.target.value)}
                        />
                      ) : (
                        soll ?? "—"
                      )}
                    </td>
                    <td
                      className={`tabular-nums ${abweichung(ist, soll)}`}
                      title={
                        soll === null
                          ? undefined
                          : ist < soll
                            ? `Es fehlen noch ${soll - ist}`
                            : ist > soll
                              ? `${ist - soll} mehr als Soll`
                              : "Soll erreicht"
                      }
                    >
                      {ist || "—"}
                    </td>
                  </tr>
                );
              })}
              {istBereich(null) > 0 && (
                <tr className="text-neutral-500">
                  <td>ohne Einsatzbereich</td>
                  <td colSpan={4}></td>
                  <td className="tabular-nums">{istBereich(null)}</td>
                </tr>
              )}
              <tr className="border-t-2 border-linie font-semibold">
                <td>Summe</td>
                <td colSpan={3}></td>
                <td className="tabular-nums">{sollSumme ?? "—"}</td>
                <td className="tabular-nums">{zugesagteAlle.length}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
}
