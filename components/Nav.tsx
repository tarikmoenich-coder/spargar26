"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  CloudSun,
  Building2,
  ChevronDown,
  Clock,
  Eye,
  EyeOff,
  Gauge,
  History,
  Lightbulb,
  LayoutDashboard,
  LogOut,
  Menu,
  Notebook,
  Search,
  Settings,
  SlidersHorizontal,
  Sprout,
  Store,
  Truck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { SPRACHEN, uebersetzung, type Sprache, type TKey } from "@/lib/i18n";
import { rollenVon, darfMenue, istAdmin } from "@/lib/rollen";
import { useRollen } from "@/lib/useRollen";
import { useBereiche } from "@/lib/useBereiche";

// Menü-Beschriftung je Sprache; Schlüssel = href.
const NAV_KEYS: Record<string, TKey> = {
  "/dashboard": "nav.start",
  "/mitarbeiter": "nav.personal",
  "/unterkunft": "nav.unterkunft",
  "/fahrzeuge": "nav.fahrzeuge",
  "/erfassung": "nav.erfassung",
  "/suche": "nav.suche",
  "/uebersicht": "nav.lohn",
  "/erntewirtschaft": "nav.erntewirtschaft",
  "/wetter": "nav.wetter",
  "/vertrieb": "nav.vertrieb",
  "/kasse": "nav.kasse",
  "/management": "nav.controlling",
  "/aenderungsprotokoll": "nav.protokoll",
  "/vorschlaege": "nav.vorschlaege",
  "/einstellungen": "nav.einstellungen",
};

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  // Weitere Pfade, die diesen Menüpunkt ebenfalls als aktiv markieren sollen
  // (z.B. Unterseiten wie Personalnummern/Import unter "Personal").
  auchAktivBei?: string[];
  // Nur sichtbar, wenn der Nutzer diesen Geschäftsbereich sieht (die
  // Datenbank filtert ohnehin - so bleibt das Menü bei LW-Nutzern leer).
  bereich?: string;
}

const items: NavItem[] = [
  {
    href: "/dashboard",
    label: "Start",
    icon: LayoutDashboard,
  },
  {
    href: "/mitarbeiter",
    label: "Personal",
    icon: Users,
    auchAktivBei: [
      "/personalnummern",
      "/personal-import",
      "/personal-import-historie",
      "/personal-import-hsc",
      "/personal-import-hsc-lw",
      "/personal-zusammenfuehren",
      "/personal-dokumente",
      "/personalplanung",
      "/personal-anreiseliste",
      "/personal-sozialversicherung",
      "/personal-firmenhandys",
      "/personal-lohnsteuer",
      "/personalstammkarte",
    ],
  },
  {
    href: "/unterkunft",
    label: "Unterkunft",
    icon: Building2,
    // hausmeister sieht ausschliesslich dieses Modul (Immobilien, Auszüge,
    // Mängel, Reparaturen - lib/rollen.ts nurHausmeisterSicht). erntewirtschaft
    // nur lesend (Durchsetzung via RLS).
  },
  {
    href: "/fahrzeuge",
    label: "Fahrzeuge",
    icon: Truck,
    // GPS-Flotte (Traccar). Stufe 1: admin/hr pflegen, management liest.
  },
  {
    href: "/erfassung",
    label: "Stundenerfassung",
    icon: Clock,
    auchAktivBei: ["/erfassung-import", "/arbeitskleidung", "/lager"],
  },
  {
    href: "/suche",
    label: "Suche",
    icon: Search,
    // Alle ausser hausmeister und waage (MENUE_RECHTE).
  },
  {
    href: "/uebersicht",
    label: "Lohn",
    icon: Wallet,
    auchAktivBei: ["/vorschuesse", "/auszahlungen"],
  },
  {
    // Prämien + Anbau + Statistik unter einem Menüpunkt (Nutzer-Vorgabe) -
    // die Unterreiter kommen aus components/ErntewirtschaftTabs.tsx.
    href: "/erntewirtschaft",
    label: "Erntewirtschaft",
    icon: Sprout,
    auchAktivBei: ["/praemien", "/anbau", "/statistik", "/qualitaet"],
  },
  {
    href: "/wetter",
    label: "Wetter",
    icon: CloudSun,
    // DWD-Vorhersage + Frostwarnung (docs/wetter-konzept.md), Recht "wetter".
  },
  {
    // Vertriebsplanung (docs/vertriebsplanung-plan.md): Stände, Touren,
    // Verfügbarkeit, Grundplan.
    href: "/vertrieb",
    label: "Vertrieb",
    icon: Store,
    bereich: "VT",
  },
  {
    href: "/kasse",
    label: "Kassenbuch",
    icon: Notebook,
    auchAktivBei: ["/kasse-pruefung"],
  },
  {
    href: "/management",
    label: "Controlling",
    icon: Gauge,
  },
  {
    href: "/aenderungsprotokoll",
    label: "Protokoll",
    icon: History,
  },
  {
    // Glühbirnen-Vorschläge: Admin alle, sonst nur die eigenen (Nutzer 2026-11-26/12-10)
    href: "/vorschlaege",
    label: "Vorschläge",
    icon: Lightbulb,
  },
  {
    href: "/einstellungen",
    label: "Einstellungen",
    icon: Settings,
    auchAktivBei: [
      "/einstellungen/arbeitsgruppen",
      "/einstellungen/herkuenfte",
      "/einstellungen/einsatzbereiche",
      "/einstellungen/nutzer",
      "/einstellungen/rollen",
    ],
  },
];

export default function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { profile } = useProfile();
  const t = uebersetzung(profile?.sprache);
  const lab = (item: { href: string; label: string }) => (NAV_KEYS[item.href] ? t(NAV_KEYS[item.href]) : item.label);
  const bereiche = useBereiche(profile);
  const { label: rolleBez } = useRollen(!!profile);
  // Unter `lg` (Telefon/kleines Tablet) sind die Bereichs-Links + Name/Rolle
  // + Sprache + Abmelden in eine Schublade ausgelagert - vorher lagen alle
  // ~13 Links plus der Rolle-Block in einer festen 56px-Zeile und
  // überlappten am Telefon (Nutzer-Vorgabe 2026-09-01).
  const [menuOffen, setMenuOffen] = useState(false);
  // Selbst ausgeblendete Menüpunkte (Nutzer-Vorgabe 2026-11-27: "sehen
  // DÜRFEN heißt nicht, es ständig sehen WOLLEN"). Reine Anzeige: über
  // "Mehr" bzw. "Ausgeblendet" bleibt jeder Punkt mit einem Klick erreichbar.
  const [ausgeblendet, setAusgeblendet] = useState<string[]>([]);
  const [mehrOffen, setMehrOffen] = useState(false);
  const [anpassenOffen, setAnpassenOffen] = useState(false);
  const [ausgeblendetAufgeklappt, setAusgeblendetAufgeklappt] = useState(false);

  useEffect(() => {
    setAusgeblendet(profile?.menue_ausgeblendet ?? []);
  }, [profile?.menue_ausgeblendet]);

  // Grüner Zähler (Nutzer 2026-12-11): eigene Vorschläge, die erledigt bzw.
  // beantwortet wurden und noch nicht angesehen sind. Nicht für Admin - der
  // erledigt sie selbst. Ohne die Migration 2026-12-11 liefert die Funktion
  // einen Fehler -> Zähler bleibt 0.
  const nichtAdmin = !!profile && !istAdmin(profile);
  const [neuErledigt, setNeuErledigt] = useState(0);
  useEffect(() => {
    if (!nichtAdmin) {
      setNeuErledigt(0);
      return;
    }
    let abgebrochen = false;
    getSupabaseClient()
      .rpc("meine_vorschlaege_neu_erledigt")
      .then(({ data, error }) => {
        if (!abgebrochen) setNeuErledigt(error ? 0 : Number(data) || 0);
      });
    const gesehen = () => setNeuErledigt(0);
    window.addEventListener("vorschlaege-gesehen", gesehen);
    return () => {
      abgebrochen = true;
      window.removeEventListener("vorschlaege-gesehen", gesehen);
    };
  }, [nichtAdmin, pathname]);
  const zaehlerPunkt = (anzahl: number) =>
    anzahl > 0 ? (
      <span
        className="rounded-full bg-emerald-600 px-1.5 text-xs font-semibold tabular-nums text-white"
        title={`${anzahl} ${t("vorschlag.erledigtzaehler")}`}
      >
        {anzahl}
      </span>
    ) : null;
  const zusatz = (item: { href: string }) => (item.href === "/vorschlaege" ? zaehlerPunkt(neuErledigt) : null);

  // Beim Seitenwechsel die Schublade schließen.
  useEffect(() => {
    setMenuOffen(false);
    setMehrOffen(false);
  }, [pathname]);

  // Body-Scroll sperren, solange die Schublade offen ist.
  useEffect(() => {
    if (!menuOffen) return;
    const vorher = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = vorher;
    };
  }, [menuOffen]);

  // Verhindert, dass das Mausrad den Wert eines fokussierten Zahlenfelds
  // ändert (Browser-Standardverhalten bei input[type=number]) - führt sonst
  // dazu, dass z.B. beim Scrollen über die Stundenerfassung unbemerkt
  // Werte verändert werden. App-weit statt nur auf einer Seite, da dasselbe
  // Risiko auch bei anderen Zahlenfeldern (Beträge, Sätze) besteht. Der
  // Listener defokussiert nur - die normale Seiten-Scrollbewegung bleibt
  // unangetastet.
  useEffect(() => {
    function onWheel() {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement && el.type === "number") {
        el.blur();
      }
    }
    document.addEventListener("wheel", onWheel, { passive: true });
    return () => document.removeEventListener("wheel", onWheel);
  }, []);

  if (pathname === "/login" || pathname === "/halle") return null;

  async function logout() {
    await getSupabaseClient().auth.signOut();
    router.push("/login");
  }

  // Je Nutzer (nicht je Rolle) gespeichert, siehe profiles.sprache -
  // betrifft nur die Bedienoberfläche, keine Dokumente/Formulare
  // (Nutzer-Vorgabe 2026-08-08). Voller Reload nach dem Ändern, da
  // useProfile() auf jeder Seite unabhängig lädt (kein geteilter Kontext)
  // - so sehen Navigation UND aktuelle Seite garantiert konsistent die
  // neue Sprache.
  async function spracheAendern(neueSprache: Sprache) {
    if (!profile) return;
    const { error } = await getSupabaseClient()
      .from("profiles")
      .update({ sprache: neueSprache })
      .eq("id", profile.id);
    if (error) {
      alert(t("nav.speicherfehler", { fehler: error.message }));
      return;
    }
    window.location.reload();
  }

  // Umschalter Geschäftsbereich (Stufe 2): nur für Nutzer mit mehreren
  // Bereichen. Speichert die Ansicht im eigenen Profil - die Datenbank
  // filtert dann jede Seite automatisch.
  async function bereichAendern(neu: string) {
    if (!profile) return;
    const { error } = await getSupabaseClient()
      .from("profiles")
      .update({ bereich_ansicht: neu || null })
      .eq("id", profile.id);
    if (error) {
      alert(t("nav.speicherfehler", { fehler: error.message }));
      return;
    }
    window.location.reload();
  }
  const bereichWahl = profile && bereiche.mehrere && (
    <select
      value={bereiche.ansicht ?? ""}
      onChange={(e) => bereichAendern(e.target.value)}
      title={t("nav.bereichtitel")}
      className={`text-xs ${bereiche.ansicht ? "border-amber-400 bg-amber-50" : ""}`}
    >
      <option value="">{t("nav.allebereiche")}</option>
      {bereiche.alle
        .filter((b) => bereiche.erlaubt.includes(b.kuerzel))
        .map((b) => (
          <option key={b.kuerzel} value={b.kuerzel}>
            {b.bezeichnung}
          </option>
        ))}
    </select>
  );

  const sichtbareItems = items.filter(
    (item) =>
      darfMenue(profile, item.href) &&
      (!item.bereich ||
        (bereiche.erlaubt.includes(item.bereich) &&
          (!bereiche.ansicht || bereiche.ansicht === item.bereich)))
  );
  // Ausblendbar ist alles außer der Startseite.
  const ausblendbar = (item: NavItem) => item.href !== "/dashboard";
  const istAusgeblendet = (item: NavItem) => ausblendbar(item) && ausgeblendet.includes(item.href);

  async function sichtbarkeitUmschalten(href: string) {
    if (!profile) return;
    const vorher = ausgeblendet;
    const neu = vorher.includes(href) ? vorher.filter((h) => h !== href) : [...vorher, href];
    setAusgeblendet(neu);
    const { error } = await getSupabaseClient()
      .from("profiles")
      .update({ menue_ausgeblendet: neu })
      .eq("id", profile.id);
    if (error) {
      setAusgeblendet(vorher);
      alert(t("nav.speicherfehler", { fehler: error.message }));
    }
  }

  const istAktiv = (item: NavItem) =>
    !!(
      pathname?.startsWith(item.href) ||
      item.auchAktivBei?.some((p) => pathname?.startsWith(p))
    );
  const aktuellerBereich = sichtbareItems.find(istAktiv);
  // Die gerade geöffnete Seite bleibt im Menü, auch wenn sie ausgeblendet ist.
  const menueItems = sichtbareItems.filter((i) => !istAusgeblendet(i) || istAktiv(i));
  const versteckteItems = sichtbareItems.filter((i) => istAusgeblendet(i) && !istAktiv(i));

  const sprachWahl = profile && (
    <select
      value={profile.sprache}
      onChange={(e) => spracheAendern(e.target.value as Sprache)}
      title={t("nav.sprachetitel")}
      className="text-xs"
    >
      {SPRACHEN.map((s) => (
        <option key={s.wert} value={s.wert}>
          {s.label}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <nav className="sticky top-0 z-50 h-14 border-b border-linie bg-white print:hidden">
        <div className="mx-auto flex h-full max-w-[1800px] items-center gap-4 px-4">
          <span className="flex shrink-0 items-center gap-1.5 font-bold text-emerald-700">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-192.png" alt="" className="h-7 w-7" />
            Spargar
          </span>

          {/* Ab lg: alle Links inline */}
          <div className="hidden min-w-0 flex-1 items-center gap-3 lg:flex">
            <div className="flex min-w-0 items-center gap-3 overflow-x-auto [scrollbar-width:thin]">
              {menueItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm ${
                      istAktiv(item)
                        ? "font-semibold text-emerald-800"
                        : "text-neutral-600 hover:text-emerald-800"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {lab(item)}
                    {zusatz(item)}
                  </Link>
                );
              })}
            </div>
            {versteckteItems.length > 0 && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setMehrOffen((v) => !v)}
                  aria-expanded={mehrOffen}
                  title={t("nav.ausgeblendetepunkte")}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-sm text-neutral-500 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  {t("nav.mehr")}
                  {versteckteItems.some((i) => i.href === "/vorschlaege") && zaehlerPunkt(neuErledigt)}
                  <span className="rounded-full bg-neutral-100 px-1.5 text-xs tabular-nums text-neutral-600">
                    {versteckteItems.length}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {mehrOffen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMehrOffen(false)} />
                    <div className="absolute left-0 top-full z-20 mt-2 w-56 rounded-lg border border-linie bg-white p-1 shadow-lg">
                      {versteckteItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-neutral-700 hover:bg-emerald-50"
                          >
                            <Icon className="h-4 w-4 shrink-0 text-neutral-400" />
                            {lab(item)}
                            {zusatz(item)}
                          </Link>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          setMehrOffen(false);
                          setAnpassenOffen(true);
                        }}
                        className="mt-1 flex w-full items-center gap-2.5 rounded-md border-t border-linie px-2 py-1.5 text-left text-sm text-emerald-700 hover:bg-emerald-50"
                      >
                        <SlidersHorizontal className="h-4 w-4 shrink-0" />
                        {t("nav.anpassen")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="hidden shrink-0 items-center gap-3 text-sm text-neutral-600 lg:flex">
            {profile && (
              <>
                {/* Nur die erste Rolle, Rest als "+X weitere" (sonst schiebt eine
                    lange Rollenliste die ganze Leiste zu); alle im Tooltip */}
                <span className="flex min-w-0 items-center gap-1 whitespace-nowrap" title={rollenVon(profile).map(rolleBez).join(", ")}>
                  {profile.full_name} ·{" "}
                  <span className="max-w-[10rem] truncate pr-0.5 italic">{rollenVon(profile).map(rolleBez)[0]}</span>
                  {rollenVon(profile).length > 1 && (
                    <span className="badge badge-neutral shrink-0 cursor-help">{t("nav.weitererollen", { n: rollenVon(profile).length - 1 })}</span>
                  )}
                </span>
                {bereichWahl}
                {sprachWahl}
                <button
                  type="button"
                  onClick={() => setAnpassenOffen(true)}
                  title={t("nav.anpassentitel")}
                  aria-label={t("nav.anpassen")}
                  className="rounded-md p-1.5 text-neutral-500 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              </>
            )}
            <button className="btn-secondary" onClick={logout}>
              <LogOut className="h-4 w-4" />
              {t("nav.abmelden")}
            </button>
          </div>

          {/* Unter lg: aktueller Bereich + Menü-Knopf */}
          <div className="flex flex-1 items-center justify-end gap-3 lg:hidden">
            {aktuellerBereich &&
              (() => {
                const BereichIcon = aktuellerBereich.icon;
                return (
                  <span className="inline-flex items-center gap-1.5 truncate text-sm font-semibold text-emerald-800">
                    <BereichIcon className="h-4 w-4 shrink-0" />
                    {lab(aktuellerBereich)}
                  </span>
                );
              })()}
            <button
              type="button"
              aria-label={t("nav.menue")}
              aria-expanded={menuOffen}
              className="relative shrink-0 rounded-md border border-linie p-1.5 text-neutral-700"
              onClick={() => setMenuOffen((v) => !v)}
            >
              <Menu className="h-5 w-5" />
              {neuErledigt > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">
                  {neuErledigt}
                </span>
              )}
            </button>
          </div>
        </div>
      </nav>

      {menuOffen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div
            className="absolute inset-0 bg-black/30"
            onClick={() => setMenuOffen(false)}
          />
          <div className="absolute right-0 top-0 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-bold text-emerald-700">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icon-192.png" alt="" className="h-7 w-7" />
                Spargar
              </span>
              <button
                type="button"
                aria-label={t("nav.menueschliessen")}
                className="text-neutral-500"
                onClick={() => setMenuOffen(false)}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {menueItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2.5 rounded-md px-2 py-2 text-sm ${
                      istAktiv(item)
                        ? "bg-emerald-50 font-semibold text-emerald-800"
                        : "text-neutral-700 hover:bg-emerald-50"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {lab(item)}
                    {zusatz(item)}
                  </Link>
                );
              })}
            </div>
            {versteckteItems.length > 0 && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setAusgeblendetAufgeklappt((v) => !v)}
                  aria-expanded={ausgeblendetAufgeklappt}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-sm text-neutral-500 hover:bg-emerald-50"
                >
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition ${ausgeblendetAufgeklappt ? "" : "-rotate-90"}`}
                  />
                  {t("nav.ausgeblendet")} ({versteckteItems.length})
                  {versteckteItems.some((i) => i.href === "/vorschlaege") && zaehlerPunkt(neuErledigt)}
                </button>
                {ausgeblendetAufgeklappt && (
                  <div className="flex flex-col gap-1">
                    {versteckteItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className="flex items-center gap-2.5 rounded-md px-2 py-2 text-sm text-neutral-500 hover:bg-emerald-50"
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          {lab(item)}
                          {zusatz(item)}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {profile && (
              <div className="mt-4 border-t border-linie pt-4 text-sm text-neutral-600">
                <div className="mb-3">
                  {profile.full_name} ·{" "}
                  <span className="italic">{rollenVon(profile).map(rolleBez).join(", ")}</span>
                </div>
                {bereichWahl && (
                  <label className="mb-3 flex items-center gap-2">
                    {t("nav.bereich")}
                    {bereichWahl}
                  </label>
                )}
                <label className="mb-3 flex items-center gap-2">
                  {t("nav.sprache")}
                  {sprachWahl}
                </label>
                <button
                  type="button"
                  className="btn-secondary mb-2 w-full"
                  onClick={() => {
                    setMenuOffen(false);
                    setAnpassenOffen(true);
                  }}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  {t("nav.anpassen")}
                </button>
                <button className="btn-secondary w-full" onClick={logout}>
                  <LogOut className="h-4 w-4" />
                  {t("nav.abmelden")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {anpassenOffen && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-16 print:hidden">
          <div className="fixed inset-0" onClick={() => setAnpassenOffen(false)} />
          <div
            role="dialog"
            aria-label={t("nav.anpassen")}
            className="relative w-full max-w-sm rounded-xl border border-linie bg-white p-5 shadow-xl"
          >
            <div className="mb-1 flex items-center justify-between">
              <h2 className="font-semibold text-neutral-900">{t("nav.anpassen")}</h2>
              <button
                type="button"
                aria-label={t("gemeinsam.schliessen")}
                className="text-neutral-500"
                onClick={() => setAnpassenOffen(false)}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-3 text-sm text-neutral-500">
              {t("nav.anpassenhinweis")}
            </p>
            <ul className="divide-y divide-linie">
              {sichtbareItems.map((item) => {
                const Icon = item.icon;
                const aus = istAusgeblendet(item);
                return (
                  <li key={item.href} className="flex items-center gap-2.5 py-2 text-sm">
                    <Icon className={`h-4 w-4 shrink-0 ${aus ? "text-neutral-300" : "text-neutral-500"}`} />
                    <span className={aus ? "text-neutral-400" : "text-neutral-800"}>{lab(item)}</span>
                    {ausblendbar(item) ? (
                      <button
                        type="button"
                        onClick={() => sichtbarkeitUmschalten(item.href)}
                        aria-pressed={!aus}
                        className={`ml-auto inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition ${
                          aus
                            ? "border-linie text-neutral-500 hover:bg-neutral-50"
                            : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        }`}
                      >
                        {aus ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {aus ? t("nav.ausgeblendet") : t("nav.sichtbar")}
                      </button>
                    ) : (
                      <span className="ml-auto text-xs text-neutral-400">{t("nav.immersichtbar")}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
