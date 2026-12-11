"use client";

// Eigene Vorschläge (Nutzer 2026-12-10): jeder angemeldete Nutzer sieht unter
// /vorschlaege NUR, was er selbst über die Glühbirne eingereicht hat, mit
// Status - und kann offene Vorschläge stornieren. Daten kommen über die
// Funktionen meine_vorschlaege() / vorschlag_stornieren() (ohne Admin-Notiz).

import { useCallback, useEffect, useState } from "react";
import { Lightbulb, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { uebersetzung, type TKey } from "@/lib/i18n";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { ARTEN } from "@/components/VorschlagKnopf";

type Status = "offen" | "in_arbeit" | "erledigt" | "abgelehnt" | "storniert";
type Eigener = {
  id: number;
  erstellt_am: string;
  seite: string;
  seite_titel: string | null;
  art: "fehler" | "aenderung" | "neu";
  text: string;
  screenshot: string | null;
  status: Status;
  erledigt_am: string | null;
  antwort: string | null; // vom Admin (Nutzer 2026-12-11)
  neu: boolean; // erledigt bzw. beantwortet, seit dem letzten Ansehen
};

const STATUS_KLASSE: Record<Status, string> = {
  offen: "badge-warn",
  in_arbeit: "badge-info",
  erledigt: "badge-ok",
  abgelehnt: "badge-neutral",
  storniert: "badge-neutral",
};

export default function EigeneVorschlaege() {
  const { profile } = useProfile();
  const t = uebersetzung(profile?.sprache);
  const [liste, setListe] = useState<Eigener[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bild, setBild] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const { data, error } = await sb.rpc("meine_vorschlaege");
    setFehler(error?.message ?? null);
    const l = (data as Eigener[]) ?? [];
    setListe(l);
    setLaedt(false);
    // Angesehen -> grüner Zähler im Menü verschwindet; die "neu"-Markierung
    // bleibt bis zum nächsten Laden stehen
    if (l.some((v) => v.neu)) {
      await sb.rpc("meine_vorschlaege_gesehen");
      window.dispatchEvent(new Event("vorschlaege-gesehen"));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function stornieren(id: number) {
    if (!confirm(t("vorschlag.stornierenfrage"))) return;
    const { error } = await getSupabaseClient().rpc("vorschlag_stornieren", { p_id: id });
    if (error) return setFehler(error.message);
    load();
  }

  const datum = (iso: string) =>
    new Date(iso).toLocaleString(profile?.sprache === "hr" ? "hr-HR" : "de-DE", { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={Lightbulb} titel={t("vorschlag.meine.titel")} beschreibung={t("vorschlag.meine.beschreibung")} />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {!laedt && liste.length === 0 && <EmptyState icon={Lightbulb} text={t("vorschlag.meine.leer")} />}
      <div className="flex flex-col gap-3">
        {liste.map((v) => {
          const art = ARTEN.find((a) => a.wert === v.art);
          const offen = v.status === "offen" || v.status === "in_arbeit";
          return (
            <div key={v.id} className={`card flex flex-col gap-3 md:flex-row ${v.neu ? "ring-2 ring-emerald-500" : ""}`}>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono font-semibold text-neutral-900">#{v.id}</span>
                  <span className={STATUS_KLASSE[v.status] ?? "badge-neutral"}>{t(`vorschlag.status.${v.status}` as TKey)}</span>
                  {v.neu && <span className="rounded-full bg-emerald-600 px-2 text-xs font-semibold text-white">{t("vorschlag.neu")}</span>}
                  {art && (
                    <span className="text-neutral-700">
                      <art.Icon className="mr-1 inline h-3.5 w-3.5" />
                      {t(`vorschlag.art.${v.art}` as TKey)}
                    </span>
                  )}
                  <span className="text-neutral-500">{datum(v.erstellt_am)}</span>
                  <span className="truncate text-xs text-neutral-500">· {v.seite_titel || v.seite}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm">{v.text}</p>
                {v.antwort && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm">
                    <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-emerald-800">{t("vorschlag.antwort")}</p>
                    <p className="whitespace-pre-wrap text-neutral-900">{v.antwort}</p>
                  </div>
                )}
                {offen && (
                  <div>
                    <button type="button" className="text-sm text-neutral-600 underline hover:text-beere-700" onClick={() => stornieren(v.id)}>
                      {t("vorschlag.stornieren")}
                    </button>
                  </div>
                )}
              </div>
              {v.screenshot && (
                <button className="shrink-0 self-start" onClick={() => setBild(v.screenshot)} title={t("vorschlag.mitfoto")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={v.screenshot} alt="" className="w-full rounded border border-linie md:w-48" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {bild && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4" onClick={() => setBild(null)}>
          <button className="absolute right-4 top-4 rounded-full bg-white p-1" onClick={() => setBild(null)}>
            <X className="h-6 w-6" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={bild} alt="" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </div>
  );
}
