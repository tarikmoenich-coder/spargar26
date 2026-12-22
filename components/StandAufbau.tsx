"use client";

// Reiter „Aufbau“ am Stand (Standmieten Paket 2): Kontakt vor Ort und wem wann
// vor dem Hüttenaufbau Bescheid gegeben wird. Lesen: Hütten-Team, Planung,
// Mietrecht. Speichern: Vertriebsplanung (schreiben) oder Mietrecht (schreiben)
// über vt_stand_aufbau_speichern().
import { useState } from "react";
import { MessageCircle, Phone } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { KANAELE, labelVon, telLink, whatsappLink } from "@/lib/standmieten";
import { WOCHENTAGE } from "@/lib/vertrieb";
import type { VtKanal, VtStand } from "@/lib/types";

interface Form {
  vor_ort_name: string;
  vor_ort_funktion: string;
  vor_ort_telefon: string;
  aufbau_vorlauf_tage: string;
  aufbau_kanal: VtKanal | "";
  aufbau_an: "vermieter" | "vor_ort" | "";
  aufbau_gesperrt: number[];
  aufbau_vorbereitung: string[];
  lage: string;
  aufbau_hinweis: string;
}

function ausStand(s: VtStand): Form {
  return {
    vor_ort_name: s.vor_ort_name ?? "",
    vor_ort_funktion: s.vor_ort_funktion ?? "",
    vor_ort_telefon: s.vor_ort_telefon ?? "",
    aufbau_vorlauf_tage: s.aufbau_vorlauf_tage != null ? String(s.aufbau_vorlauf_tage) : "",
    aufbau_kanal: s.aufbau_kanal ?? "",
    aufbau_an: s.aufbau_an ?? "",
    aufbau_gesperrt: s.aufbau_gesperrt ?? [],
    aufbau_vorbereitung: s.aufbau_vorbereitung ?? [],
    lage: s.lage ?? "",
    aufbau_hinweis: s.aufbau_hinweis ?? "",
  };
}

// „2 Tage vorher per Telefon an den Kontakt vor Ort“
export function bescheidText(s: VtStand): string | null {
  if (s.aufbau_vorlauf_tage == null && !s.aufbau_kanal && !s.aufbau_an) return null;
  const teile: string[] = [];
  if (s.aufbau_vorlauf_tage != null)
    teile.push(s.aufbau_vorlauf_tage === 0 ? "am selben Tag" : `${s.aufbau_vorlauf_tage} ${s.aufbau_vorlauf_tage === 1 ? "Tag" : "Tage"} vorher`);
  if (s.aufbau_kanal) teile.push(`per ${labelVon(KANAELE, s.aufbau_kanal)}`);
  if (s.aufbau_an) teile.push(s.aufbau_an === "vermieter" ? "an den Vermieter" : "an den Kontakt vor Ort");
  return teile.join(" ");
}

export default function StandAufbau({
  stand,
  darfPflegen,
  vermieterKontakt,
  onGespeichert,
}: {
  stand: VtStand;
  darfPflegen: boolean;
  // Name + Telefon des Vermieters (mit Mietrecht direkt, sonst über vt_aufbau_vermieter_kontakte)
  vermieterKontakt: { name: string; telefon: string | null } | null;
  onGespeichert: () => void;
}) {
  const [bearbeiten, setBearbeiten] = useState(false);
  const [f, setF] = useState<Form>(() => ausStand(stand));
  const [neuerPunkt, setNeuerPunkt] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    if (speichert) return;
    setFehler(null);
    const tage = f.aufbau_vorlauf_tage.trim();
    if (tage && !(/^\d+$/.test(tage) && Number(tage) <= 60)) return setFehler("Vorlauf: 0 bis 60 Tage.");
    const punkte = [...f.aufbau_vorbereitung, ...(neuerPunkt.trim() ? [neuerPunkt.trim()] : [])];
    setSpeichert(true);
    const { error } = await getSupabaseClient().rpc("vt_stand_aufbau_speichern", {
      p_stand_id: stand.id,
      p_daten: { ...f, aufbau_vorlauf_tage: tage, aufbau_vorbereitung: punkte },
    });
    setSpeichert(false);
    if (error) return setFehler(error.message);
    setNeuerPunkt("");
    setBearbeiten(false);
    onGespeichert();
  }

  if (!bearbeiten) {
    const bescheid = bescheidText(stand);
    const wa = stand.vor_ort_telefon ? whatsappLink(stand.vor_ort_telefon) : null;
    const gesperrt = (stand.aufbau_gesperrt ?? []).map((t) => WOCHENTAGE.find((w) => w.nr === t)?.kurz).filter(Boolean);
    const leer =
      !bescheid && !stand.vor_ort_name && !stand.vor_ort_telefon && !gesperrt.length && !(stand.aufbau_vorbereitung ?? []).length && !stand.lage && !stand.aufbau_hinweis;
    return (
      <div className="card flex flex-col gap-4">
        {leer ? (
          <p className="text-sm text-neutral-500">Noch keine Aufbau-Hinweise eingetragen.</p>
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[12rem_1fr]">
            <dt className="text-neutral-500">Kontakt vor Ort</dt>
            <dd>
              {stand.vor_ort_name || stand.vor_ort_telefon ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    {stand.vor_ort_name}
                    {stand.vor_ort_funktion && <span className="text-neutral-500"> · {stand.vor_ort_funktion}</span>}
                  </span>
                  {stand.vor_ort_telefon && (
                    <a href={telLink(stand.vor_ort_telefon)} className="inline-flex items-center gap-1 text-emerald-700 hover:underline">
                      <Phone className="h-3.5 w-3.5" />
                      {stand.vor_ort_telefon}
                    </a>
                  )}
                  {wa && (
                    <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-700 hover:underline">
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </a>
                  )}
                </div>
              ) : (
                <span className="text-neutral-400">—</span>
              )}
            </dd>
            <dt className="text-neutral-500">Vor dem Aufbau Bescheid geben</dt>
            <dd>
              {bescheid ?? <span className="text-neutral-400">—</span>}
              {stand.aufbau_an === "vermieter" && vermieterKontakt && (
                <span className="text-neutral-500">
                  {" "}
                  ({vermieterKontakt.name}
                  {vermieterKontakt.telefon && (
                    <>
                      ,{" "}
                      <a href={telLink(vermieterKontakt.telefon)} className="text-emerald-700 hover:underline">
                        {vermieterKontakt.telefon}
                      </a>
                    </>
                  )}
                  )
                </span>
              )}
            </dd>
            <dt className="text-neutral-500">Kein Aufbau an</dt>
            <dd>{gesperrt.length ? gesperrt.join(", ") : <span className="text-neutral-400">—</span>}</dd>
            <dt className="text-neutral-500">Vorher erledigen</dt>
            <dd>
              {(stand.aufbau_vorbereitung ?? []).length ? (
                <ul className="list-inside list-disc">
                  {stand.aufbau_vorbereitung!.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : (
                <span className="text-neutral-400">—</span>
              )}
            </dd>
            <dt className="text-neutral-500">Lage / Platz</dt>
            <dd className="whitespace-pre-line">{stand.lage || <span className="text-neutral-400">—</span>}</dd>
            <dt className="text-neutral-500">Sonstiges</dt>
            <dd className="whitespace-pre-line">{stand.aufbau_hinweis || <span className="text-neutral-400">—</span>}</dd>
          </dl>
        )}
        {darfPflegen && (
          <div>
            <button
              className="btn-secondary"
              onClick={() => {
                setF(ausStand(stand));
                setBearbeiten(true);
              }}
            >
              Bearbeiten
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={speichern} className="card flex flex-col gap-4">
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold">Kontakt vor Ort</legend>
        <label className="flex flex-col gap-1 text-sm">
          Name
          <input value={f.vor_ort_name} onChange={(e) => setF({ ...f, vor_ort_name: e.target.value })} placeholder="z. B. Herr Becker" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Funktion
          <input value={f.vor_ort_funktion} onChange={(e) => setF({ ...f, vor_ort_funktion: e.target.value })} placeholder="z. B. Marktleiter" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Telefon
          <input type="tel" value={f.vor_ort_telefon} onChange={(e) => setF({ ...f, vor_ort_telefon: e.target.value })} />
        </label>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold">Vor dem Aufbau Bescheid geben</legend>
        <label className="flex flex-col gap-1 text-sm">
          Wie viele Tage vorher
          <input type="number" min={0} max={60} value={f.aufbau_vorlauf_tage} onChange={(e) => setF({ ...f, aufbau_vorlauf_tage: e.target.value })} placeholder="leer = nicht nötig" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Wie
          <select value={f.aufbau_kanal} onChange={(e) => setF({ ...f, aufbau_kanal: e.target.value as Form["aufbau_kanal"] })}>
            <option value="">—</option>
            {KANAELE.map((k) => (
              <option key={k.wert} value={k.wert}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          An wen
          <select value={f.aufbau_an} onChange={(e) => setF({ ...f, aufbau_an: e.target.value as Form["aufbau_an"] })}>
            <option value="">—</option>
            <option value="vermieter">Vermieter</option>
            <option value="vor_ort">Kontakt vor Ort</option>
          </select>
        </label>
      </fieldset>

      <div className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Kein Aufbau an diesen Tagen</span>
        <div className="flex flex-wrap gap-3">
          {WOCHENTAGE.map((w) => (
            <label key={w.nr} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={f.aufbau_gesperrt.includes(w.nr)}
                onChange={(e) =>
                  setF({
                    ...f,
                    aufbau_gesperrt: e.target.checked ? [...f.aufbau_gesperrt, w.nr].sort() : f.aufbau_gesperrt.filter((x) => x !== w.nr),
                  })
                }
              />
              {w.kurz}
            </label>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Vorher erledigen</span>
        {f.aufbau_vorbereitung.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              className="flex-1"
              value={p}
              maxLength={200}
              onChange={(e) => setF({ ...f, aufbau_vorbereitung: f.aufbau_vorbereitung.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            <button type="button" className="btn-secondary text-xs" onClick={() => setF({ ...f, aufbau_vorbereitung: f.aufbau_vorbereitung.filter((_, j) => j !== i) })}>
              entfernen
            </button>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <input
            className="flex-1"
            value={neuerPunkt}
            maxLength={200}
            placeholder="z. B. Schlüssel für den Stromkasten beim Marktleiter holen"
            onChange={(e) => setNeuerPunkt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (neuerPunkt.trim()) {
                  setF({ ...f, aufbau_vorbereitung: [...f.aufbau_vorbereitung, neuerPunkt.trim()] });
                  setNeuerPunkt("");
                }
              }
            }}
          />
          <button
            type="button"
            className="btn-secondary text-xs"
            disabled={!neuerPunkt.trim()}
            onClick={() => {
              setF({ ...f, aufbau_vorbereitung: [...f.aufbau_vorbereitung, neuerPunkt.trim()] });
              setNeuerPunkt("");
            }}
          >
            hinzufügen
          </button>
        </div>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Lage / Platz</span>
        <textarea rows={2} maxLength={1000} value={f.lage} onChange={(e) => setF({ ...f, lage: e.target.value })} placeholder="z. B. linke Parkplatzecke an der Einfahrt, nicht vor dem Getränkemarkt" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Sonstiges zum Aufbau</span>
        <textarea rows={2} maxLength={2000} value={f.aufbau_hinweis} onChange={(e) => setF({ ...f, aufbau_hinweis: e.target.value })} />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn" disabled={speichert}>
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => setBearbeiten(false)}>
          Abbrechen
        </button>
        {fehler && <span className="text-sm text-beere-600">{fehler}</span>}
      </div>
    </form>
  );
}
