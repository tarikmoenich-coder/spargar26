// 7-Tage-Wetter wie in Wetter-Apps: Piktogramm je Tag, Min/Max, Regen,
// Sonne, Wind mit Böen und Richtung, Taupunkt.
// Liste (mittlere Kachel), Spalten mit Temperaturkurve (große Kachel) und
// das Symbol allein (kleine Kachel, /wetter). Daten: tageswerte() aus
// lib/wetter.ts (DWD MOSMIX am Hauptort).

"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudMoon,
  CloudMoonRain,
  CloudRain,
  CloudRainWind,
  CloudSnow,
  CloudSun,
  CloudSunRain,
  Cloudy,
  Droplets,
  Moon,
  Sun,
  Wind,
  WindArrowDown,
  type LucideIcon,
} from "lucide-react";
import {
  WETTER_ART_TEXT,
  boeenStufe,
  fmtGrad,
  fmtMm,
  fmtSonne,
  fmtWindVoll,
  himmelsrichtung,
  istNacht,
  ortsStunde,
  stundenArt,
  stundenVonTag,
  wetterArt,
  type WetterArt,
  type WetterStunde,
  type WetterTag,
} from "@/lib/wetter";

const SYMBOL: Record<WetterArt, { Icon: LucideIcon; farbe: string }> = {
  sonne: { Icon: Sun, farbe: "text-amber-500" },
  heiter: { Icon: CloudSun, farbe: "text-amber-500" },
  wolkig: { Icon: Cloud, farbe: "text-neutral-400" },
  bedeckt: { Icon: Cloudy, farbe: "text-neutral-500" },
  schauer: { Icon: CloudSunRain, farbe: "text-sky-600" },
  niesel: { Icon: CloudDrizzle, farbe: "text-sky-600" },
  regen: { Icon: CloudRain, farbe: "text-sky-700" },
  starkregen: { Icon: CloudRainWind, farbe: "text-blue-800" },
  schnee: { Icon: CloudSnow, farbe: "text-sky-400" },
  nebel: { Icon: CloudFog, farbe: "text-neutral-400" },
  schneeregen: { Icon: CloudSnow, farbe: "text-sky-600" },
  glatteis: { Icon: CloudHail, farbe: "text-indigo-600" },
  gewitter: { Icon: CloudLightning, farbe: "text-violet-600" },
};

const BOEEN_FARBE = { ruhig: "", gelb: "font-medium text-amber-700", rot: "font-semibold text-beere-700" } as const;

export function wetterIcon(t: WetterTag): LucideIcon {
  return SYMBOL[wetterArt(t)].Icon;
}

export function WetterSymbol({ tag, className = "h-6 w-6" }: { tag: WetterTag; className?: string }) {
  const art = wetterArt(tag);
  const { Icon, farbe } = SYMBOL[art];
  return <Icon className={`${className} ${farbe} shrink-0`} aria-label={WETTER_ART_TEXT[art]} />;
}

// Heute (falls noch genug Stunden übrig) plus die folgenden Tage, max. 7.
export function wocheTage(tage: WetterTag[], heute: string): WetterTag[] {
  return tage.filter((t) => t.datum > heute || (t.datum === heute && t.stunden >= 4)).slice(0, 7);
}

const WOCHENTAG = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function tagName(datum: string, heute: string): string {
  if (datum === heute) return "Heute";
  return WOCHENTAG[new Date(`${datum}T12:00:00Z`).getUTCDay()];
}
const datumKurz = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.`;
const grad = (v: number | null) => (v === null ? "–" : `${Math.round(v)}°`);
const sonneKurz = (h: number) => h.toLocaleString("de-DE", { maximumFractionDigits: h < 10 ? 1 : 0 });
const windKurz = (ms: number | null) => (ms === null ? "–" : String(Math.round(ms * 3.6)));

function tooltip(t: WetterTag): string {
  return [
    `${WETTER_ART_TEXT[wetterArt(t)]}`,
    `${fmtGrad(t.tmin)} bis ${fmtGrad(t.tmax)}`,
    `Regen ${t.regen > 0.05 ? fmtMm(t.regen) : "keiner"}${t.regen_wahrsch_max !== null ? ` (Wahrscheinlichkeit bis ${t.regen_wahrsch_max} %)` : ""}`,
    `Sonne ${fmtSonne(t.sonne_h)}`,
    t.wind_max !== null ? `Wind ${fmtWindVoll(t)} (Stundenmittel bzw. stärkste Böe)` : "",
    t.ww?.hagel ? "Hagel möglich" : "",
    t.ww && t.ww.nebel_h > 0 ? `Nebel ${t.ww.nebel_h} Std. tagsüber` : "",
    t.td_min !== null ? `Taupunkt ${fmtGrad(t.td_min)} bis ${fmtGrad(t.td_max)}` : "",
    t.t5min !== null ? `Boden (5 cm) min ${fmtGrad(t.t5min)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// Regen-Angabe wie in Wetter-Apps: Wahrscheinlichkeit, nur wenn nennenswert
function regenKurz(t: WetterTag): string {
  if (t.regen < 0.1 && (t.regen_wahrsch_max ?? 0) < 30) return "";
  return t.regen_wahrsch_max !== null ? `${t.regen_wahrsch_max} %` : fmtMm(t.regen);
}

function Kopf({ icon: Icon, titel, ort }: { icon: LucideIcon; titel: string; ort: string | null }) {
  return (
    <div className="flex items-center gap-2">
      <span className="rounded-lg bg-sky-50 p-2 text-sky-700">
        <Icon className="h-4 w-4" />
      </span>
      <h2 className="font-semibold text-neutral-900">{titel}</h2>
      {ort && <span className="truncate text-xs text-neutral-500">{ort}</span>}
      <Link href="/wetter" className="ml-auto inline-flex shrink-0 items-center gap-1 text-sm font-medium text-emerald-700 hover:underline">
        Details <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </div>
  );
}

type Props = { tage: WetterTag[]; heute: string; ort: string | null; laedt?: boolean; fehler?: string | null };

function Rahmen({ children, ort, leer, laedt, fehler }: { children: React.ReactNode; ort: string | null; leer: boolean; laedt?: boolean; fehler?: string | null }) {
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-linie bg-white p-5 shadow-card">
      <Kopf icon={CloudSun} titel="7-Tage-Wetter" ort={ort} />
      {fehler ? (
        <p className="mt-2 text-sm text-beere-700" title={fehler}>
          Konnte nicht geladen werden.
        </p>
      ) : laedt ? (
        <p className="mt-2 text-sm text-neutral-400">Lädt …</p>
      ) : leer ? (
        <p className="mt-2 text-sm text-neutral-500">Noch keine Vorhersage.</p>
      ) : (
        children
      )}
    </div>
  );
}

// Mittlere Kachel: eine Zeile je Tag, Temperaturspanne als Balken über die
// Spanne der ganzen Woche (wie iOS/Android-Wetter).
export function WetterWocheListe({ tage, heute, ort, laedt, fehler }: Props) {
  const woche = wocheTage(tage, heute);
  const mins = woche.map((t) => t.tmin).filter((x): x is number => x !== null);
  const maxs = woche.map((t) => t.tmax).filter((x): x is number => x !== null);
  const lo = mins.length ? Math.min(...mins) : 0;
  const hi = maxs.length ? Math.max(...maxs) : 1;
  const span = Math.max(1, hi - lo);
  return (
    <Rahmen ort={ort} leer={woche.length === 0} laedt={laedt} fehler={fehler}>
      <ul className="mt-1 flex min-h-0 flex-1 flex-col justify-between divide-y divide-linie text-sm">
        {woche.map((t) => {
          const von = t.tmin === null ? 0 : ((t.tmin - lo) / span) * 100;
          const bis = t.tmax === null ? 100 : ((t.tmax - lo) / span) * 100;
          return (
            <li key={t.datum} className="py-px" title={tooltip(t)}>
              <div className="flex items-center gap-2 leading-5">
              <span className={`w-11 shrink-0 ${t.datum === heute ? "font-semibold" : "font-medium"}`}>{tagName(t.datum, heute)}</span>
              <WetterSymbol tag={t} className="h-4 w-4" />
              <span className="w-10 shrink-0 text-xs font-medium tabular-nums text-sky-700">{regenKurz(t)}</span>
              <span className="w-8 shrink-0 text-right tabular-nums text-neutral-500">{grad(t.tmin)}</span>
              <span className="relative h-1.5 min-w-[40px] flex-1 rounded-full bg-neutral-100">
                <span
                  className="absolute inset-y-0 rounded-full bg-gradient-to-r from-sky-400 to-amber-400"
                  style={{ left: `${von}%`, width: `${Math.max(4, bis - von)}%` }}
                />
              </span>
              <span className="w-8 shrink-0 text-right font-medium tabular-nums">{grad(t.tmax)}</span>
              </div>
              <div className="flex items-center gap-2.5 overflow-hidden pl-[4.5rem] text-[11px] leading-[14px] tabular-nums text-neutral-500">
                <span className="flex items-center gap-0.5"><Sun className="h-3 w-3 text-amber-500" />{fmtSonne(t.sonne_h)}</span>
                <span className={`flex items-center gap-0.5 whitespace-nowrap ${BOEEN_FARBE[boeenStufe(t.boeen_max)]}`}><Wind className="h-3 w-3 text-neutral-400" />{fmtWindVoll(t)}</span>
                <span className="flex items-center gap-0.5 whitespace-nowrap"><Droplets className="h-3 w-3 text-indigo-500" />Td {grad(t.td_min)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </Rahmen>
  );
}

// Große Kachel: 7 Spalten mit Symbol, Kurven für Höchst-/Tiefstwert und
// Taupunkt (gestrichelt), Regenbalken und Zeilen für Sonne/Wind/Böen/Taupunkt.
// Klick auf einen Tag klappt dessen Stundenansicht auf (gleiche Fläche).
// Linien als SVG (gestreckt), Punkte/Zahlen als HTML, damit nichts verzerrt.
type GrafikProps = Props & { stunden?: WetterStunde[]; lat?: number | null; lng?: number | null };

export function WetterWocheGrafik({ tage, stunden = [], lat = null, lng = null, heute, ort, laedt, fehler }: GrafikProps) {
  const [offen, setOffen] = useState<string | null>(null);
  const woche = wocheTage(tage, heute);
  const n = woche.length;
  const tagStunden = offen ? stundenVonTag(stunden, offen) : [];
  const offenerTag = woche.find((t) => t.datum === offen);
  return (
    <Rahmen ort={ort} leer={n === 0} laedt={laedt} fehler={fehler}>
      <div className="mt-3 flex min-h-0 flex-1 flex-col pl-4">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {woche.map((t) => (
            <button
              type="button"
              key={t.datum}
              onClick={() => setOffen(offen === t.datum ? null : t.datum)}
              aria-expanded={offen === t.datum}
              className={`flex flex-col items-center gap-1 rounded-lg py-0.5 text-center transition hover:bg-sky-50 ${offen === t.datum ? "bg-sky-50 ring-1 ring-sky-200" : ""}`}
              title={`${tooltip(t)}\n\nKlicken: Stunden anzeigen`}
            >
              <span className="whitespace-nowrap text-sm">
                <span className={t.datum === heute ? "font-semibold" : "font-medium"}>{tagName(t.datum, heute)}</span>{" "}
                <span className="hidden text-[11px] text-neutral-500 sm:inline">{datumKurz(t.datum)}</span>
              </span>
              <WetterSymbol tag={t} className="h-7 w-7" />
            </button>
          ))}
        </div>
        {offenerTag && tagStunden.length > 0 ? (
          <StundenAnsicht stunden={tagStunden} lat={lat} lng={lng} titel={`${tagName(offenerTag.datum, heute)} ${datumKurz(offenerTag.datum)}`} onZu={() => setOffen(null)} />
        ) : (
          <WochenKurve woche={woche} />
        )}
      </div>
    </Rahmen>
  );
}

const FARBE_MAX = "#f59e0b";
const FARBE_MIN = "#38bdf8";
const FARBE_TD = "#6366f1";

function Legende({ td, children }: { td: boolean; children?: React.ReactNode }) {
  return (
    <p className="-ml-4 mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-neutral-500">
      {children}
      {td && (
        <span className="flex items-center gap-1">
          <svg width="14" height="4" aria-hidden>
            <line x1="0" y1="2" x2="14" y2="2" stroke={FARBE_TD} strokeWidth="2" strokeDasharray="3 2" />
          </svg>
          Taupunkt
        </span>
      )}
    </p>
  );
}

// Werte-Zeile unter der Grafik (Symbol links im Rand)
function WertZeile({ Icon, farbe, titel, werte }: { Icon: LucideIcon; farbe: string; titel: string; werte: { key: string; x: number; text: string; klasse?: string }[] }) {
  return (
    <div className="relative h-4 text-[11px] leading-4 tabular-nums text-neutral-600" title={titel}>
      <Icon className={`absolute -left-4 top-0.5 h-3 w-3 ${farbe}`} />
      {werte.map((w) => (
        <span key={w.key} className={`absolute -translate-x-1/2 whitespace-nowrap ${w.klasse ?? ""}`} style={{ left: `${w.x}%` }}>
          {w.text}
        </span>
      ))}
    </div>
  );
}

function WochenKurve({ woche }: { woche: WetterTag[] }) {
  const n = woche.length;
  const werte = woche.flatMap((t) => [t.tmin, t.tmax, t.td_min]).filter((x): x is number => x !== null);
  const lo = werte.length ? Math.min(...werte) : 0;
  const hi = werte.length ? Math.max(...werte) : 1;
  const span = Math.max(1, hi - lo);
  // y in % der Kurvenfläche, oben Platz für Zahlen über Max, unten unter Min
  const y = (v: number) => 24 + (1 - (v - lo) / span) * 52;
  const x = (i: number) => ((i + 0.5) / Math.max(1, n)) * 100;
  const linie = (feld: "tmin" | "tmax" | "td_min") =>
    woche
      .map((t, i) => (t[feld] === null ? null : `${x(i)},${y(t[feld] as number)}`))
      .filter(Boolean)
      .join(" ");
  const regenMax = Math.max(5, ...woche.map((t) => t.regen));
  const hatTd = woche.some((t) => t.td_min !== null);
  return (
    <>
      <div className="relative mt-1 min-h-[76px] flex-1" aria-label="Temperaturverlauf: Höchst-, Tiefstwert und Taupunkt je Tag" role="img">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          {hatTd && <polyline points={linie("td_min")} fill="none" stroke={FARBE_TD} strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
          <polyline points={linie("tmax")} fill="none" stroke={FARBE_MAX} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          <polyline points={linie("tmin")} fill="none" stroke={FARBE_MIN} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
        {woche.map((t, i) => (
          <div key={t.datum}>
            {t.tmax !== null && (
              <>
                <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500 ring-2 ring-white" style={{ left: `${x(i)}%`, top: `${y(t.tmax)}%` }} />
                <span className="absolute -translate-x-1/2 -translate-y-[130%] text-sm font-semibold tabular-nums text-neutral-900" style={{ left: `${x(i)}%`, top: `${y(t.tmax)}%` }}>
                  {grad(t.tmax)}
                </span>
              </>
            )}
            {t.tmin !== null && (
              <>
                <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-400 ring-2 ring-white" style={{ left: `${x(i)}%`, top: `${y(t.tmin)}%` }} />
                <span className="absolute -translate-x-1/2 translate-y-[30%] text-xs tabular-nums text-neutral-500" style={{ left: `${x(i)}%`, top: `${y(t.tmin)}%` }}>
                  {grad(t.tmin)}
                </span>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="mt-1 grid border-t border-linie pt-0.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {woche.map((t) => (
          <div key={t.datum} className="flex flex-col items-center" title={tooltip(t)}>
            <div className="flex h-4 w-full items-end justify-center">
              {t.regen >= 0.1 && <span className="w-3 rounded-t bg-sky-400" style={{ height: `${Math.max(12, (t.regen / regenMax) * 100)}%` }} />}
            </div>
            <span className="whitespace-nowrap text-[11px] tabular-nums text-sky-800">
              {t.regen >= 0.1 ? `${t.regen.toLocaleString("de-DE", { maximumFractionDigits: t.regen < 10 ? 1 : 0 })} l` : "–"}
              {t.regen_wahrsch_max !== null && <span className="hidden text-neutral-500 sm:inline"> · {t.regen_wahrsch_max} %</span>}
            </span>
          </div>
        ))}
      </div>
      <WertZeile Icon={Sun} farbe="text-amber-500" titel="Sonnenstunden" werte={woche.map((t, i) => ({ key: t.datum, x: x(i), text: `${sonneKurz(t.sonne_h)} h` }))} />
      <WertZeile
        Icon={Wind}
        farbe="text-neutral-400"
        titel="Wind: vorherrschende Richtung und höchstes Stundenmittel in km/h"
        werte={woche.map((t, i) => ({ key: t.datum, x: x(i), text: `${himmelsrichtung(t.wind_richtung)} ${windKurz(t.wind_max)}`.trim() }))}
      />
      <WertZeile
        Icon={WindArrowDown}
        farbe="text-neutral-500"
        titel="Böen: stärkste Böe in km/h"
        werte={woche.map((t, i) => ({ key: t.datum, x: x(i), text: windKurz(t.boeen_max), klasse: BOEEN_FARBE[boeenStufe(t.boeen_max)] }))}
      />
      <WertZeile Icon={Droplets} farbe="text-indigo-500" titel="Taupunkt, Tiefstwert" werte={woche.map((t, i) => ({ key: t.datum, x: x(i), text: grad(t.td_min) }))} />
      <Legende td={hatTd}>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 bg-amber-500" /> Höchstwert
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 bg-sky-400" /> Tiefstwert
        </span>
        <span>Regen l/m² · Wahrsch.</span>
        <span className="flex items-center gap-1"><Sun className="h-3 w-3 text-amber-500" />Sonne h</span>
        <span className="flex items-center gap-1"><Wind className="h-3 w-3 text-neutral-400" />Wind km/h</span>
        <span className="flex items-center gap-1"><WindArrowDown className="h-3 w-3 text-neutral-500" />Böen km/h</span>
        <span className="hidden items-center gap-1 sm:flex">· Tag anklicken: Stunden</span>
      </Legende>
    </>
  );
}

const STUNDE_NACHT: Partial<Record<WetterArt, LucideIcon>> = { sonne: Moon, heiter: CloudMoon, schauer: CloudMoonRain };

function StundenSymbol({ s, nacht, className }: { s: WetterStunde; nacht: boolean; className: string }) {
  const art = stundenArt(s);
  const Icon = (nacht && STUNDE_NACHT[art]) || SYMBOL[art].Icon;
  const farbe = nacht && STUNDE_NACHT[art] ? "text-indigo-400" : SYMBOL[art].farbe;
  return <Icon className={`${className} ${farbe}`} aria-label={WETTER_ART_TEXT[art]} />;
}

const stundeBeginn = (zeit: string) => Number(ortsStunde(new Date(new Date(zeit).getTime() - 3600e3).toISOString()).slice(0, 2));

// Stundenansicht eines Tages: Temperatur + Taupunkt (gestrichelt) je Stunde,
// Symbol/Wind/Böen alle 3 Stunden, Regen je Stunde als Balken.
function StundenAnsicht({ stunden, lat, lng, titel, onZu }: { stunden: WetterStunde[]; lat: number | null; lng: number | null; titel: string; onZu: () => void }) {
  const m = stunden.length;
  // 5 % Rand links/rechts, damit die Beschriftung der ersten/letzten Stunde nicht übersteht
  const x = (i: number) => 5 + ((i + 0.5) / Math.max(1, m)) * 90;
  const temps = stunden.flatMap((s) => [s.t2m, s.td]).filter((v): v is number => v !== null).map(Number);
  const lo = temps.length ? Math.min(...temps) : 0;
  const hi = temps.length ? Math.max(...temps) : 1;
  const span = Math.max(1, hi - lo);
  const y = (v: number) => 22 + (1 - (v - lo) / span) * 60;
  const linie = (feld: "t2m" | "td") =>
    stunden
      .map((s, i) => (s[feld] === null ? null : `${x(i)},${y(Number(s[feld]))}`))
      .filter(Boolean)
      .join(" ");
  const marken = stunden.map((s, i) => ({ s, i, h: stundeBeginn(s.zeit) })).filter((z) => z.h % 3 === 0);
  const regenMax = Math.max(2, ...stunden.map((s) => Number(s.regen_mm ?? 0)));
  const kmh = (ms: number | null | undefined) => (ms == null ? "–" : String(Math.round(Number(ms) * 3.6)));
  return (
    <>
      <div className="relative mt-1 h-4 text-[11px] leading-4 tabular-nums text-neutral-500">
        {marken.map(({ s, i, h }) => (
          <span key={s.zeit} className="absolute -translate-x-1/2" style={{ left: `${x(i)}%` }}>
            {String(h).padStart(2, "0")}
          </span>
        ))}
      </div>
      <div className="relative h-5">
        {marken.map(({ s, i }) => (
          <span key={s.zeit} className="absolute -translate-x-1/2" style={{ left: `${x(i)}%` }} title={`${WETTER_ART_TEXT[stundenArt(s)]}`}>
            <StundenSymbol s={s} nacht={istNacht(s.zeit, lat, lng)} className="h-4 w-4" />
          </span>
        ))}
      </div>
      <div className="relative min-h-[64px] flex-1" role="img" aria-label="Temperatur und Taupunkt je Stunde">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <polyline points={linie("td")} fill="none" stroke={FARBE_TD} strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          <polyline points={linie("t2m")} fill="none" stroke={FARBE_MAX} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
        {marken.map(({ s, i }) =>
          s.t2m === null ? null : (
            <span key={s.zeit}>
              <span className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500" style={{ left: `${x(i)}%`, top: `${y(Number(s.t2m))}%` }} />
              <span className="absolute -translate-x-1/2 -translate-y-[125%] text-xs font-semibold tabular-nums text-neutral-900" style={{ left: `${x(i)}%`, top: `${y(Number(s.t2m))}%` }}>
                {grad(Number(s.t2m))}
              </span>
            </span>
          )
        )}
      </div>
      <div className="relative mt-1 h-4 border-t border-linie" title="Regen je Stunde">
        {stunden.map((s, i) =>
          Number(s.regen_mm ?? 0) >= 0.1 ? (
            <span
              key={s.zeit}
              className="absolute bottom-0 -translate-x-1/2 rounded-t bg-sky-400"
              style={{ left: `${x(i)}%`, width: `${Math.max(2, 60 / m)}%`, height: `${Math.max(15, (Number(s.regen_mm) / regenMax) * 100)}%` }}
              title={`${ortsStunde(s.zeit)}: ${fmtMm(s.regen_mm)}`}
            />
          ) : null
        )}
      </div>
      <WertZeile
        Icon={CloudRain}
        farbe="text-sky-500"
        titel="Regen in den 3 Stunden ab dieser Uhrzeit (l/m²) bzw. Wahrscheinlichkeit"
        werte={marken.map(({ s, i }) => {
          const summe = stunden.slice(i, i + 3).reduce((a, x2) => a + Number(x2.regen_mm ?? 0), 0);
          return {
            key: s.zeit,
            x: x(i),
            text: summe >= 0.1 ? `${summe.toLocaleString("de-DE", { maximumFractionDigits: 1 })} l` : s.regen_wahrsch != null ? `${s.regen_wahrsch} %` : "–",
            klasse: summe >= 0.1 ? "text-sky-800" : "text-neutral-400",
          };
        })}
      />
      <WertZeile
        Icon={Wind}
        farbe="text-neutral-400"
        titel="Wind: Richtung und Stundenmittel in km/h"
        werte={marken.map(({ s, i }) => ({ key: s.zeit, x: x(i), text: `${himmelsrichtung(s.wind_richtung)} ${kmh(s.wind_ms)}`.trim() }))}
      />
      <WertZeile
        Icon={WindArrowDown}
        farbe="text-neutral-500"
        titel="Böen in km/h"
        werte={marken.map(({ s, i }) => ({ key: s.zeit, x: x(i), text: kmh(s.boeen_ms), klasse: BOEEN_FARBE[boeenStufe(s.boeen_ms ?? null)] }))}
      />
      <WertZeile Icon={Droplets} farbe="text-indigo-500" titel="Taupunkt" werte={marken.map(({ s, i }) => ({ key: s.zeit, x: x(i), text: s.td === null ? "–" : grad(Number(s.td)) }))} />
      <Legende td>
        <button type="button" onClick={onZu} className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline">
          <ArrowLeft className="h-3 w-3" /> Woche
        </button>
        <span className="font-medium text-neutral-700">Stunden {titel}</span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 bg-amber-500" /> Temperatur
        </span>
      </Legende>
    </>
  );
}
