"use client";

// Standbild wählen (Nutzer 2026-12-05): Fotos aus dem Google-Unternehmens-
// profil des Stands anzeigen, eins anklicken = als Standbild übernehmen
// (Kopie im eigenen Speicher). Alternativ eigenes Foto hochladen.
import { useEffect, useState } from "react";
import { ImagePlus, Loader2, Trash2, X } from "lucide-react";
import { apiFetch } from "@/lib/apiFetch";
import { getSupabaseClient } from "@/lib/supabase/client";
import { eigenesStandbild, standbildEntfernen } from "@/lib/standbild";

type Foto = { name: string; kategorie: string | null; vorschau: string; erstellt: string | null; breite: number | null; hoehe: number | null };

export default function StandBildDialog({
  stand,
  aktuellUrl,
  onSchliessen,
  onGeaendert,
}: {
  stand: { id: number; nummer: number; name: string; google_id?: string | null; bild_pfad?: string | null; bild_google_name?: string | null };
  aktuellUrl: string | null;
  onSchliessen: () => void;
  onGeaendert: () => void;
}) {
  const [fotos, setFotos] = useState<Foto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [arbeite, setArbeite] = useState<string | null>(null);

  useEffect(() => {
    if (!stand.google_id) {
      setFotos([]);
      return;
    }
    apiFetch(`/api/google/fotos?stand=${stand.id}`)
      .then(async (r) => {
        const j = (await r.json()) as { fotos?: Foto[]; error?: string };
        if (!r.ok) throw new Error(j.error ?? `Fehler ${r.status}`);
        setFotos(j.fotos ?? []);
      })
      .catch((e) => {
        setFehler((e as Error).message);
        setFotos([]);
      });
  }, [stand.id, stand.google_id]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !arbeite && onSchliessen();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [arbeite, onSchliessen]);

  async function uebernehmen(f: Foto) {
    setArbeite(f.name);
    setFehler(null);
    try {
      const r = await apiFetch("/api/google/fotos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stand_id: stand.id, media_name: f.name }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Fehler ${r.status}`);
      onGeaendert();
      onSchliessen();
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setArbeite(null);
    }
  }

  async function hochladen(datei: File | undefined) {
    if (!datei) return;
    setArbeite("upload");
    setFehler(null);
    try {
      await eigenesStandbild(getSupabaseClient(), stand, datei);
      onGeaendert();
      onSchliessen();
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setArbeite(null);
    }
  }

  async function entfernen() {
    if (!confirm(`Standbild von ${stand.name} entfernen?`)) return;
    setArbeite("weg");
    try {
      await standbildEntfernen(getSupabaseClient(), stand);
      onGeaendert();
      onSchliessen();
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setArbeite(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-16" onClick={() => !arbeite && onSchliessen()}>
      <div className="card w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="text-lg font-semibold">
              Standbild · {stand.nummer} {stand.name}
            </div>
            <div className="text-xs text-neutral-500">
              Foto anklicken = als Standbild übernehmen. Die App speichert eine Kopie - das Bild bleibt, auch wenn es bei Google geändert wird.
            </div>
          </div>
          <button className="text-neutral-400 hover:text-neutral-700" onClick={onSchliessen} disabled={!!arbeite} aria-label="Schließen">
            <X className="h-5 w-5" />
          </button>
        </div>

        {aktuellUrl && (
          <div className="mb-3 flex items-center gap-3 rounded border border-linie p-2 text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={aktuellUrl} alt="" className="h-16 w-24 rounded object-cover" />
            <span className="flex-1 text-neutral-600">Aktuelles Standbild</span>
            <button className="btn-secondary flex items-center gap-1" onClick={entfernen} disabled={!!arbeite}>
              <Trash2 className="h-4 w-4" /> Entfernen
            </button>
          </div>
        )}

        {fehler && <p className="mb-2 text-sm text-beere-600">{fehler}</p>}

        {!stand.google_id ? (
          <p className="text-sm text-neutral-600">Dieser Stand ist noch keinem Google-Standort zugeordnet (Vertrieb → Google). Du kannst aber ein eigenes Foto hochladen.</p>
        ) : fotos === null ? (
          <p className="flex items-center gap-2 text-sm text-neutral-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Fotos werden bei Google geholt …
          </p>
        ) : fotos.length === 0 && !fehler ? (
          <p className="text-sm text-neutral-600">Bei Google sind für diesen Stand keine Fotos hinterlegt.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {fotos.map((f) => {
              const aktuell = stand.bild_google_name === f.name;
              return (
                <button
                  key={f.name}
                  onClick={() => uebernehmen(f)}
                  disabled={!!arbeite}
                  className={`group relative overflow-hidden rounded border text-left ${aktuell ? "border-emerald-600 ring-2 ring-emerald-600" : "border-linie hover:border-emerald-500"}`}
                  title={f.breite && f.hoehe ? `${f.breite} × ${f.hoehe} px` : undefined}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.vorschau} alt="" referrerPolicy="no-referrer" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                  <span className="absolute bottom-0 left-0 right-0 flex justify-between bg-black/50 px-1.5 py-0.5 text-[11px] text-white">
                    <span>{f.kategorie ?? "Foto"}</span>
                    <span>{f.erstellt ? new Date(f.erstellt).toLocaleDateString("de-DE") : ""}</span>
                  </span>
                  {aktuell && <span className="absolute left-1 top-1 rounded bg-emerald-600 px-1 text-[11px] text-white">aktuell</span>}
                  {arbeite === f.name && (
                    <span className="absolute inset-0 flex items-center justify-center bg-white/70">
                      <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex items-center justify-between border-t border-linie pt-3">
          <label className={`btn-secondary flex cursor-pointer items-center gap-1 ${arbeite ? "pointer-events-none opacity-50" : ""}`}>
            <ImagePlus className="h-4 w-4" /> Eigenes Foto hochladen
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => hochladen(e.target.files?.[0])} />
          </label>
          {arbeite === "upload" && <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />}
        </div>
      </div>
    </div>
  );
}
