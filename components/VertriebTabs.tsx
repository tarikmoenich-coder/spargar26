"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";

// Vertriebsplanung (docs/vertriebsplanung-plan.md). Gleiches Reiter-Muster
// wie FahrzeugeTabs.
const tabs = [
  { href: "/vertrieb", label: "Stände", exakt: true },
  { href: "/vertrieb/karte", label: "Karte" },
  { href: "/vertrieb/touren", label: "Touren" },
  { href: "/vertrieb/verfuegbarkeit", label: "Verfügbarkeit" },
  { href: "/vertrieb/grundplan", label: "Grundplan" },
  { href: "/vertrieb/woche", label: "Woche" },
  { href: "/vertrieb/druck/tag", label: "Tagesplan" },
  { href: "/vertrieb/google", label: "Google" },
  { href: "/vertrieb/wawi", label: "WaWi" },
  { href: "/vertrieb/huetten", label: "Hütten", recht: "vertrieb.huetten:L" },
  { href: "/vertrieb/kontrollen", label: "Kontrollen", recht: "vertrieb.kontrolle:L" },
  // Standmieten: nur mit eigenem Recht, auch für die Vertriebsplanung nicht
  { href: "/vertrieb/mieten", label: "Mieten", recht: "vertrieb.mieten:L", nurMitRecht: true },
  { href: "/vertrieb/vermieter", label: "Vermieter", recht: "vertrieb.mieten:L", nurMitRecht: true },
];

export default function VertriebTabs() {
  const pathname = usePathname();
  const { profile } = useProfile();
  // Ohne Vertriebsplanung (Logistik, Kontrolleure): nur die eigenen Reiter
  const planung = !profile || darf(profile, "vertrieb.planung:L");
  const sichtbar = tabs.filter((t) => {
    const eigenes = "recht" in t && !!t.recht && darf(profile, t.recht);
    if ("nurMitRecht" in t && t.nurMitRecht) return !!profile && eigenes;
    return planung || eigenes;
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const setzeHoehe = () => {
      document.documentElement.style.setProperty(
        "--subtabs-h",
        `${el.offsetHeight}px`
      );
    };
    setzeHoehe();
    const observer = new ResizeObserver(setzeHoehe);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="sticky top-14 z-40 -mt-6 flex gap-4 overflow-x-auto border-b border-linie bg-sand [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible print:hidden"
    >
      {sichtbar.map((tab) => {
        const aktiv = tab.exakt
          ? pathname === tab.href || (tab.href === "/vertrieb" && pathname === "/vertrieb/import")
          : pathname === tab.href || pathname?.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`-mb-px whitespace-nowrap border-b-2 pb-2 text-sm ${
              aktiv
                ? "border-emerald-700 font-semibold text-emerald-800"
                : "border-transparent text-neutral-600 hover:text-emerald-800"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
