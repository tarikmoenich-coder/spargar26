// Anzeige der Leistungshistorie (lib/leistung.ts):
// - LeistungSchild: kompakt für die Personalplanung (Ampel + jüngste Saison,
//   Klick klappt alle Saisons auf)
// - LeistungTabelle: alle Saisons mit allen Kennzahlen (Stammkarte)
// Nur für Recht personal.leistung:L einbinden.

"use client";

import { useState } from "react";
import { gesamtTon, LEISTUNG, schlechter, signaleSaison, type LeistungSaison, type Signal, type Ton } from "@/lib/leistung";

const PUNKT: Record<Ton, string> = {
  gruen: "bg-emerald-600",
  gelb: "bg-amber-500",
  rot: "bg-beere-600",
  grau: "bg-neutral-300",
};
const TEXT: Record<Ton, string> = {
  gruen: "text-emerald-800",
  gelb: "text-amber-800",
  rot: "text-beere-700 font-semibold",
  grau: "text-neutral-500",
};
const TON_WORT: Record<Ton, string> = { gruen: "gut", gelb: "auffällig", rot: "schwach", grau: "ohne Bewertung" };

const heuteIso = () => new Date().toISOString().slice(0, 10);

function Punkt({ ton }: { ton: Ton }) {
  return <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${PUNKT[ton]}`} aria-hidden />;
}

function SignalText({ s }: { s: Signal }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap ${TEXT[s.ton]}`} title={s.detail}>
      <Punkt ton={s.ton} />
      {s.titel} {s.wert}
    </span>
  );
}

export function LeistungSchild({ saisons }: { saisons: LeistungSaison[] | undefined }) {
  const [offen, setOffen] = useState(false);
  if (!saisons || saisons.length === 0) return <span className="text-neutral-400" title="Keine Leistungsdaten (Leistung wird erst seit 2026 erfasst)">—</span>;
  const heute = heuteIso();
  const jeSaison = saisons.map((s) => ({ s, sig: signaleSaison(s, heute) }));
  const ton = jeSaison.reduce<Ton>((t, x) => schlechter(t, gesamtTon(x.sig)), "grau");
  const juengste = jeSaison[0];
  const auffaellig = juengste.sig.filter((x) => x.ton === "rot" || x.ton === "gelb");
  const kurz = (auffaellig.length ? auffaellig : juengste.sig.filter((x) => x.ton !== "grau")).slice(0, 2);
  return (
    <div className="min-w-[9rem] text-xs">
      <button
        type="button"
        onClick={() => setOffen(!offen)}
        aria-expanded={offen}
        className="flex items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-neutral-100"
        title={`${TON_WORT[ton]} – Klicken: alle Saisons anzeigen`}
      >
        <Punkt ton={ton} />
        <span className="font-medium text-neutral-700">{juengste.s.saison_jahr}</span>
        {kurz.length ? (
          <span className="flex flex-wrap gap-x-2">
            {kurz.map((s) => (
              <span key={s.art} className={TEXT[s.ton]}>
                {s.titel} {s.wert}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-neutral-500">zu wenig Daten</span>
        )}
        {saisons.length > 1 && <span className="text-neutral-400">+{saisons.length - 1}</span>}
      </button>
      {offen && (
        <ul className="mt-1 space-y-1 border-l-2 border-linie pl-2">
          {jeSaison.map(({ s, sig }) => (
            <li key={s.saison_jahr}>
              <span className="font-medium text-neutral-700">{s.saison_jahr}</span>
              <span className="ml-1 inline-flex flex-wrap gap-x-2">
                {sig.length ? sig.map((x) => <SignalText key={x.art} s={x} />) : <span className="text-neutral-400">keine Daten</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LeistungTabelle({ saisons, fehler }: { saisons: LeistungSaison[]; fehler?: string | null }) {
  if (fehler) return <p className="text-[10.5pt] text-beere-700">Leistungshistorie konnte nicht geladen werden: {fehler}</p>;
  if (saisons.length === 0) return <p className="text-[10.5pt] text-neutral-400">Keine Leistungsdaten (werden erst seit 2026 erfasst).</p>;
  const heute = heuteIso();
  const spalten: { art: Signal["art"]; titel: string }[] = [
    { art: "spargel", titel: "Spargel" },
    { art: "erdbeeren", titel: "Erdbeeren" },
    { art: "zuckermais", titel: "Zuckermais" },
    { art: "nacharbeit", titel: "Mais-Nacharbeit" },
    { art: "aufenthalt", titel: "Aufenthalt" },
    { art: "null", titel: "0-Std.-Tage" },
  ];
  return (
    <>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th>Saison</th>
              {spalten.map((c) => (
                <th key={c.art}>{c.titel}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {saisons.map((s) => {
              const sig = signaleSaison(s, heute);
              return (
                <tr key={s.saison_jahr}>
                  <td className="font-medium">{s.saison_jahr}</td>
                  {spalten.map((c) => {
                    const x = sig.find((y) => y.art === c.art);
                    return (
                      <td key={c.art} title={x?.detail}>
                        {x ? (
                          <span className={`inline-flex items-center gap-1 whitespace-nowrap ${TEXT[x.ton]}`}>
                            <Punkt ton={x.ton} />
                            {x.wert}
                          </span>
                        ) : (
                          <span className="text-neutral-300">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[9pt] text-neutral-500">
        Leistung = Menge je Stunde im Vergleich zum Schnitt aller am selben Tag (Spargel/Erdbeeren: auf demselben Feld; Erdbeeren wie die Prämie mit Sut). Grün ab {LEISTUNG.gruen} %, rot unter {LEISTUNG.rot} %, bewertet ab {LEISTUNG.minTage} Tagen. Aufenthalt rot unter {LEISTUNG.aufenthaltMin} Tagen; 0-Std.-Tage zählen nur, wenn die Mehrheit gearbeitet hat (gelb ab {LEISTUNG.nullGelb} %, rot ab {LEISTUNG.nullRot} %). Nur Hinweis – entschieden wird von Hand.
      </p>
    </>
  );
}
