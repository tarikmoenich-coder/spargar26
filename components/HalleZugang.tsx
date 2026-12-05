"use client";

// Vertrieb → Touren: Link für den Hallen-Bildschirm erzeugen (nur Admin,
// Nutzer 2026-12-05). Der Schlüssel wird hier im Browser zufällig erzeugt,
// die Datenbank speichert nur seinen Hash. Er wird genau einmal angezeigt;
// ein neuer Link macht den alten sofort ungültig.

import { useCallback, useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";

function zufallsSchluessel(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export default function HalleZugang() {
  const [status, setStatus] = useState<{ aktiv: boolean; erstellt_am: string | null } | null | undefined>(undefined);
  const [link, setLink] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState(false);

  const laden = useCallback(async () => {
    const { data, error } = await getSupabaseClient().rpc("vt_halle_status");
    setStatus(error ? null : ((data as { aktiv: boolean; erstellt_am: string | null } | null) ?? { aktiv: false, erstellt_am: null }));
  }, []);
  useEffect(() => {
    laden();
  }, [laden]);

  async function erzeugen() {
    if (status?.aktiv && !confirm("Der bisherige Bildschirm-Link wird sofort ungültig. Neuen Link erzeugen?")) return;
    setFehler(null);
    const k = zufallsSchluessel();
    const { error } = await getSupabaseClient().rpc("vt_halle_schluessel_setzen", { p_schluessel: k });
    if (error) return setFehler(error.message);
    setLink(`${window.location.origin}/halle#k=${k}`);
    setKopiert(false);
    laden();
  }
  async function abschalten() {
    if (!confirm("Bildschirm-Link deaktivieren? Die Tafel in der Halle zeigt dann nichts mehr.")) return;
    const { error } = await getSupabaseClient().rpc("vt_halle_schluessel_setzen", { p_schluessel: null });
    if (error) return setFehler(error.message);
    setLink(null);
    laden();
  }

  // Migration fehlt oder kein Admin
  if (status === undefined || status === null) return null;

  return (
    <div className="card flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Monitor className="h-4 w-4 text-neutral-500" />
        <span className="font-semibold">Hallen-Bildschirm</span>
        <span className="text-neutral-500">
          {status.aktiv
            ? `Link aktiv seit ${status.erstellt_am ? new Date(status.erstellt_am).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "?"}`
            : "kein Link eingerichtet"}
        </span>
        <span className="ml-auto flex gap-2">
          <button className="btn-secondary" onClick={erzeugen}>
            {status.aktiv ? "Neuen Link erzeugen" : "Link erzeugen"}
          </button>
          {status.aktiv && (
            <button className="btn-secondary" onClick={abschalten}>
              Deaktivieren
            </button>
          )}
        </span>
      </div>
      {link && (
        <div className="flex flex-col gap-1 rounded bg-amber-50 p-2">
          <span className="text-xs text-amber-900">
            Nur jetzt sichtbar: Diesen Link am Bildschirm-Rechner öffnen (Vollbild mit F11). Wer ihn hat, sieht die Tourentafel (Vornamen + Initial, Stände, Fahrzeuge), sonst nichts.
          </span>
          <div className="flex gap-2">
            <input readOnly value={link} className="flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <button
              className="btn-secondary"
              onClick={() => navigator.clipboard.writeText(link).then(() => setKopiert(true))}
            >
              {kopiert ? "Kopiert" : "Kopieren"}
            </button>
          </div>
        </div>
      )}
      {fehler && <span className="text-beere-600">{fehler}</span>}
    </div>
  );
}
