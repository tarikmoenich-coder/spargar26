"use client";

// Liste der gerade angemeldeten Personen an den Spinnen (offene Schichten)
// im Erntewirtschaft-Überblick. Schichten enden seit 2026-12-19 automatisch
// nach 60 min ohne Scan und ohne Bewegung (migration_2026-12-19_ernte_
// schicht_inaktiv.sql); "Beenden" ist der Handgriff für Sonderfälle.

import { useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";

export interface OffeneSchicht {
  id: number;
  maschine_id: number;
  maschine_nummer: string;
  maschine_bezeichnung: string | null;
  employee_id: string | null;
  name: string | null;
  vorname: string | null;
  personal_nr: string | null;
  tag_uid: string;
  beginn: string;
  quelle: string;
  letzte_aktivitaet: string | null;
}

function zeitDE(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const heute = new Date();
  const uhrzeit = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === heute.toDateString()) return uhrzeit;
  return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhrzeit}`;
}

function vorMinuten(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
}

function BeendenKnopf({ schicht, onBeendet }: { schicht: OffeneSchicht; onBeendet: () => void }) {
  const [frage, setFrage] = useState(false);
  const [arbeitet, setArbeitet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function beenden() {
    setArbeitet(true);
    setFehler(null);
    const { error } = await getSupabaseClient().rpc("ernte_schicht_beenden", {
      p_schicht_id: schicht.id,
    });
    setArbeitet(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    setFrage(false);
    onBeendet();
  }

  if (!frage) {
    return (
      <button type="button" className="text-xs text-neutral-600 underline" onClick={() => setFrage(true)}>
        Beenden
      </button>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2 text-xs">
        <button type="button" className="text-beere-700 underline" disabled={arbeitet} onClick={beenden}>
          {arbeitet ? "…" : "Schicht beenden"}
        </button>
        <button type="button" className="text-neutral-500 underline" onClick={() => setFrage(false)}>
          Abbrechen
        </button>
      </div>
      {fehler && <span className="text-xs text-beere-700">{fehler}</span>}
    </div>
  );
}

export default function ErnteAngemeldet({
  schichten,
  inaktivMin,
  darfBeenden,
  onGeaendert,
}: {
  schichten: OffeneSchicht[];
  inaktivMin: number;
  darfBeenden: boolean;
  onGeaendert: () => void;
}) {
  if (schichten.length === 0) {
    return <p className="text-sm text-neutral-500">Gerade ist niemand an einer Spinne angemeldet.</p>;
  }
  const sortiert = [...schichten].sort((a, b) =>
    a.maschine_nummer.localeCompare(b.maschine_nummer, "de", { numeric: true })
  );
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            <th>Maschine</th>
            <th>Person</th>
            <th>Seit</th>
            <th>Letzte Aktivität</th>
            {darfBeenden && <th />}
          </tr>
        </thead>
        <tbody>
          {sortiert.map((s) => {
            const ruhe = vorMinuten(s.letzte_aktivitaet);
            // Fällt gleich unter die Inaktivitätsgrenze -> leise Vorwarnung
            const baldWeg = ruhe !== null && ruhe >= inaktivMin * 0.75;
            return (
              <tr key={s.id}>
                <td>{s.maschine_bezeichnung || s.maschine_nummer}</td>
                <td>
                  {s.name ? `${s.name}, ${s.vorname ?? ""}` : <span className="text-neutral-500">{s.tag_uid}</span>}
                </td>
                <td className="whitespace-nowrap">
                  {zeitDE(s.beginn)}
                  {s.quelle === "fortsetzung" && <span className="text-neutral-500"> (nach Pause)</span>}
                </td>
                <td className={`whitespace-nowrap ${baldWeg ? "text-beere-700" : ""}`}>
                  {zeitDE(s.letzte_aktivitaet)}
                  {ruhe !== null && ruhe >= 5 && <span className="text-neutral-500"> · vor {ruhe} min</span>}
                </td>
                {darfBeenden && (
                  <td className="text-right">
                    <BeendenKnopf schicht={s} onBeendet={onGeaendert} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
