"use client";

// Startseiten-Kachel "Hütten" (Nutzer 2026-12-03): für Logistik und Vertrieb
// die Woche Mo-So, je Tag welche Stände vormittags / nachmittags zum Auf- oder
// Abbau geplant sind - nur der Name, mit Umschalter auf die Nachbarwochen.
// Lädt selbst (eigene Woche), Texte in der Sprache des Nutzers (lib/i18n).

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight, Tent } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { uebersetzung, type TKey } from "@/lib/i18n";
import { datumKurz, kalenderwoche, montagVon } from "@/lib/tagesplan";
import { datumPlusTageIso } from "@/lib/datum";
import type { VtHalbtag, VtHuetteArt } from "@/lib/types";
import { KarteRahmen, KleinKachel, SYMBOL_FARBE } from "@/components/Uebersicht";

type Zeile = {
  id: number;
  stand_id: number;
  art: VtHuetteArt;
  datum: string;
  halbtag: VtHalbtag | null;
  tour: number | null;
  reihenfolge: number;
  erledigt_am: string | null;
};
const WT: TKey[] = ["huetten.mo", "huetten.di", "huetten.mi", "huetten.do", "huetten.fr", "huetten.sa", "huetten.so"];
const HT: { wert: VtHalbtag; key: TKey }[] = [
  { wert: "VM", key: "zeit.vormittag" },
  { wert: "NM", key: "zeit.nachmittag" },
];

function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE");
}

export default function HuettenWocheKachel({ groesse }: { groesse: "G" | "M" | "K" }) {
  const { profile } = useProfile();
  const t = uebersetzung(profile?.sprache);
  const heute = heuteIso();
  const [montag, setMontag] = useState(() => montagVon(heute));
  const [zeilen, setZeilen] = useState<Zeile[]>([]);
  const [namen, setNamen] = useState<Map<number, string>>(new Map());
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aus = false;
    const sb = getSupabaseClient();
    const von = groesse === "K" ? heute : montag;
    const bis = groesse === "K" ? heute : datumPlusTageIso(montag, 6);
    setLaedt(true);
    sb.from("vt_huette_einsatz")
      .select("id, stand_id, art, datum, halbtag, tour, reihenfolge, erledigt_am")
      .gte("datum", von)
      .lte("datum", bis)
      .order("tour")
      .order("reihenfolge")
      .order("id")
      .then(async ({ data, error }) => {
        if (aus) return;
        const z = (data as Zeile[] | null) ?? [];
        const fehlend = [...new Set(z.map((x) => x.stand_id))].filter((id) => !namen.has(id));
        let neueNamen = namen;
        if (fehlend.length) {
          const s = await sb.from("vt_stand").select("id, name").in("id", fehlend);
          neueNamen = new Map(namen);
          for (const x of (s.data as { id: number; name: string }[] | null) ?? []) neueNamen.set(x.id, x.name);
        }
        if (aus) return;
        setNamen(neueNamen);
        setZeilen(z);
        setFehler(error ? error.message : null);
        setLaedt(false);
      });
    return () => {
      aus = true;
    };
    // namen absichtlich nicht als Abhängigkeit (Zwischenspeicher)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [montag, groesse, heute]);

  if (groesse === "K") {
    const offen = zeilen.filter((z) => z.datum === heute && !z.erledigt_am).length;
    return (
      <KleinKachel
        icon={Tent}
        farbe="gruen"
        titel={t("huetten.titel")}
        zahl={zeilen.length ? `${zeilen.length - offen} / ${zeilen.length}` : "–"}
        ton={offen ? "gelb" : "gruen"}
        unter={t("huetten.heute")}
        href="/vertrieb/huetten"
        laedt={laedt}
        fehler={fehler}
      />
    );
  }

  const tage = Array.from({ length: 7 }, (_, i) => datumPlusTageIso(montag, i));
  const liste = (datum: string, ht: VtHalbtag) => zeilen.filter((z) => z.datum === datum && (z.halbtag ?? "VM") === ht);
  // Zwei LKWs in der Woche: farbige Nummer vor dem Namen (1 blau, 2 lila)
  const mehrereLkw = zeilen.some((z) => (z.tour ?? 1) > 1);
  const name = (z: Zeile) => (
    <li
      key={z.id}
      className={`flex items-start gap-1 leading-tight ${z.erledigt_am ? "text-neutral-400" : z.art === "aufbau" ? "text-emerald-800" : "text-orange-800"}`}
      title={`${t(z.art === "aufbau" ? "huetten.aufbau" : "huetten.abbau")}${z.erledigt_am ? " ✓" : ""}`}
    >
      <span className="shrink-0 font-bold">{z.erledigt_am ? <Check className="mt-px h-3 w-3" /> : z.art === "aufbau" ? "↑" : "↓"}</span>
      {mehrereLkw && (
        <span className={`mt-px shrink-0 rounded px-1 text-[10px] font-bold leading-tight text-white ${(z.tour ?? 1) === 2 ? "bg-violet-600" : "bg-sky-600"}`}>{z.tour ?? 1}</span>
      )}
      <span className="min-w-0 break-words">{namen.get(z.stand_id) ?? `#${z.stand_id}`}</span>
    </li>
  );
  // Groß und breit: 7 Spalten; sonst (mittel / Handy) Tage untereinander
  const breit = groesse === "G";

  return (
    <KarteRahmen className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-2">
        <span className={`rounded-lg p-2 ${SYMBOL_FARBE.gruen}`}>
          <Tent className="h-4 w-4" />
        </span>
        <Link href="/vertrieb/huetten" className="font-semibold text-neutral-900 hover:underline" title={t("huetten.zurseite")}>
          {t("huetten.titel")}
        </Link>
        <span className="ml-auto flex items-center gap-1 text-sm">
          <button type="button" className="rounded border border-linie p-1 hover:bg-emerald-50" onClick={() => setMontag(datumPlusTageIso(montag, -7))} aria-label="Woche zurück">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" className="min-w-[6.5rem] px-1 text-center font-medium tabular-nums" onClick={() => setMontag(montagVon(heute))} title={t("huetten.heute")}>
            {t("huetten.kw", { kw: kalenderwoche(montag) })}
          </button>
          <button type="button" className="rounded border border-linie p-1 hover:bg-emerald-50" onClick={() => setMontag(datumPlusTageIso(montag, 7))} aria-label="Woche vor">
            <ChevronRight className="h-4 w-4" />
          </button>
        </span>
      </div>
      {fehler ? (
        <p className="mt-2 text-sm text-beere-700" title={fehler}>
          Konnte nicht geladen werden.
        </p>
      ) : (
        <div className={`mt-3 min-h-0 flex-1 overflow-y-auto text-xs ${laedt ? "opacity-50" : ""} ${breit ? "grid grid-cols-1 gap-1.5 sm:grid-cols-7" : "flex flex-col gap-1"}`}>
          {tage.map((d, i) => {
            const istHeute = d === heute;
            const leer = !HT.some((h) => liste(d, h.wert).length);
            return (
              <div
                key={d}
                className={`min-w-0 rounded-lg border p-1.5 ${istHeute ? "border-emerald-500 bg-emerald-50/50" : "border-linie"} ${breit ? "flex flex-col gap-1 max-sm:flex-row" : "flex gap-2"}`}
              >
                <div className={`shrink-0 font-semibold ${istHeute ? "text-emerald-800" : "text-neutral-700"} ${breit ? "sm:text-center max-sm:w-16" : "w-16"}`}>
                  {t(WT[i])} <span className="font-normal text-neutral-500">{datumKurz(d)}</span>
                </div>
                {leer ? (
                  <div className="text-neutral-300">{t("huetten.leer")}</div>
                ) : (
                  <div className={`flex min-w-0 flex-1 gap-1 ${breit ? "flex-col max-sm:flex-row" : ""}`}>
                    {HT.map((h) => (
                      <div key={h.wert} className="min-w-0 flex-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">{t(h.key)}</div>
                        <ul className="flex flex-col gap-0.5">{liste(d, h.wert).map(name)}</ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </KarteRahmen>
  );
}
