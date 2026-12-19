"use client";

// Sammel-Menüpunkt "Erntewirtschaft". Echte Flotten-Überblicksseite
// (Kartenansicht der Spargelspinnen, Nutzer-Vorgabe 2026-10-27: "besonders
// wichtig") für die Rollen, die auch ernte_kiste_zyklus lesen dürfen -
// admin/hr/management/erntewirtschaft/zeiterfassung, identisch zur
// ernte_kiste_zyklus_select-Policy (siehe docs/erntewirtschaft-plan.md
// Teil F). `lohnabrechnung` (einzige in MENUE_RECHTE["/erntewirtschaft"]
// fehlende Rolle aus diesem Set) hat kein operatives Interesse an der
// Maschinen-Flotte und behält den bisherigen Redirect zum ersten erlaubten
// Prämien-/Anbau-/Statistik-Bereich (Unterreiter aus
// components/ErntewirtschaftTabs.tsx).
//
// Tages-Kacheln (Nutzer-Vorgabe 2026-11-05, Teil F/E): "Kisten heute"/"kg
// heute" aus ernte_ertrag_tag, "Kisten ohne Zuordnung" (heute, live während
// noch gearbeitet wird) direkt aus ernte_kiste_zyklus, "Kisten fehlen" (je
// Mitarbeiter) aus ernte_kette_luecken + einer Zusatzabfrage zur Namens-
// Auflösung (migration_2026-11-05_erntewirtschaft_ertrag_luecken.sql).

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Package, Sprout, Weight } from "lucide-react";
import { Kennzahl } from "@/components/Uebersicht";
import PageHeader from "@/components/PageHeader";
import ErntewirtschaftTabs from "@/components/ErntewirtschaftTabs";
import ErnteMaschinenKarte, { type MaschineLive } from "@/components/ErnteMaschinenKarte";
import ErnteAngemeldet, { type OffeneSchicht } from "@/components/ErnteAngemeldet";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { MENUE_RECHTE, darf, darfMenue } from "@/lib/rollen";
import { formatMenge } from "@/lib/format";
import type { ErnteErtragTag, ErnteKetteLuecke, FeldGeojson } from "@/lib/types";

const BEREICHE: [string, string][] = [
  ["/praemien/zuckermais", "/praemien/zuckermais"],
  ["/anbau/erdbeeren", "/anbau/erdbeeren"],
  ["/statistik/zuckermais", "/statistik/zuckermais"],
  ["/erntewirtschaft/waage", "/erntewirtschaft/waage"],
];

const AKTUALISIERUNG_MS = 15_000;

function UeberblickRedirect() {
  const router = useRouter();
  const { loading, profile } = useProfile();

  useEffect(() => {
    if (loading) return;
    const ziel =
      BEREICHE.find(([rechteKey]) => darfMenue(profile, rechteKey))?.[1] ?? "/dashboard";
    router.replace(ziel);
  }, [loading, profile, router]);

  return <p className="p-4 text-sm text-neutral-500">Lädt…</p>;
}

function heuteLokalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

interface Kacheln {
  kistenHeute: number;
  kgHeute: number;
  kistenOhneZuordnung: number;
  kistenFehlenGesamt: number;
  kistenFehlenJeMitarbeiter: { name: string; anzahl: number }[];
  // Fehler der Kachel-Abfragen (z.B. Views aus
  // migration_2026-11-05_erntewirtschaft_ertrag_luecken.sql fehlen noch) -
  // werden angezeigt statt still als 0 zu erscheinen.
  fehler: string[];
}

function FlottenUeberblick() {
  const { profile } = useProfile();
  const [maschinen, setMaschinen] = useState<MaschineLive[]>([]);
  const [schichten, setSchichten] = useState<OffeneSchicht[] | null>(null);
  const [schichtFehler, setSchichtFehler] = useState<string | null>(null);
  const [inaktivMin, setInaktivMin] = useState(60);
  const [felder, setFelder] = useState<FeldGeojson[]>([]);
  const [kacheln, setKacheln] = useState<Kacheln | null>(null);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);

  const laden = useCallback(async () => {
    const { data, error } = await getSupabaseClient()
      .from("ernte_maschine_live")
      .select("*");
    setFehler(error?.message ?? null);
    setMaschinen((data as MaschineLive[]) ?? []);
    setLoading(false);
  }, []);

  // Offene Schichten (migration_2026-12-19_ernte_schicht_inaktiv.sql)
  const ladeSchichten = useCallback(async () => {
    const supabase = getSupabaseClient();
    const [{ data, error }, { data: konfig }] = await Promise.all([
      supabase.from("ernte_schicht_offen").select("*"),
      supabase.from("ernte_konfig").select("wert").eq("schluessel", "schicht_inaktiv_min").maybeSingle(),
    ]);
    setSchichtFehler(error?.message ?? null);
    setSchichten((data as OffeneSchicht[]) ?? []);
    const min = Number(konfig?.wert);
    if (Number.isFinite(min) && min > 0) setInaktivMin(min);
  }, []);

  // Tages-Kacheln, siehe Kommentar am Dateikopf - lokale (nicht UTC)
  // Tagesgrenzen, gleiches Muster wie der Kistenzähler im Waagen-Kiosk
  // (app/erntewirtschaft/waage/kiosk/page.tsx).
  const ladeKacheln = useCallback(async () => {
    const supabase = getSupabaseClient();
    const heute = heuteLokalIso();
    const heuteMitternacht = new Date();
    heuteMitternacht.setHours(0, 0, 0, 0);

    const [
      { data: ertragRoh, error: ertragFehler },
      { count: ohneZuordnung, error: ohneFehler },
      { data: lueckenRoh, error: lueckenFehler },
    ] = await Promise.all([
        supabase
          .from("ernte_ertrag_tag")
          .select("*")
          .order("tag", { ascending: false })
          .limit(500),
        supabase
          .from("ernte_kiste_zyklus")
          .select("*", { count: "exact", head: true })
          .is("employee_id", null)
          // Nur an einer Maschine gescannte Kisten - "ungeklaert"-Zyklen
          // (Waage ohne vorherigen Maschinen-Scan) haben keine maschine_id.
          .not("maschine_id", "is", null)
          .gte("befuellt_am", heuteMitternacht.toISOString()),
        supabase
          .from("ernte_kette_luecken")
          .select("*")
          .eq("art", "befuellt_nie_gewogen")
          .eq("ist_faellig", true),
      ]);

    const ertragHeute = ((ertragRoh as ErnteErtragTag[]) ?? []).filter(
      (z) => z.tag.slice(0, 10) === heute
    );
    const fehlerListe: string[] = [];
    if (ertragFehler) fehlerListe.push(`ernte_ertrag_tag: ${ertragFehler.message}`);
    if (ohneFehler) fehlerListe.push(`ernte_kiste_zyklus: ${ohneFehler.message}`);
    if (lueckenFehler) fehlerListe.push(`ernte_kette_luecken: ${lueckenFehler.message}`);

    const kistenHeute = ertragHeute.reduce((s, z) => s + z.kisten, 0);
    const kgHeute = ertragHeute.reduce((s, z) => s + Number(z.netto_kg), 0);

    const luecken = (lueckenRoh as ErnteKetteLuecke[]) ?? [];
    const employeeIds = [...new Set(luecken.map((l) => l.employee_id).filter((id): id is string => !!id))];
    const { data: mitarbeiterRoh } = employeeIds.length
      ? await supabase.from("employees").select("id, name, vorname").in("id", employeeIds)
      : { data: [] as { id: string; name: string; vorname: string }[] };
    const nameById = new Map(
      (mitarbeiterRoh ?? []).map((m) => [m.id, `${m.name}, ${m.vorname}`])
    );
    const zaehlerJeMitarbeiter = new Map<string, number>();
    luecken.forEach((l) => {
      const name = l.employee_id ? nameById.get(l.employee_id) ?? "Unbekannt" : "Ohne Zuordnung";
      zaehlerJeMitarbeiter.set(name, (zaehlerJeMitarbeiter.get(name) ?? 0) + 1);
    });

    setKacheln({
      kistenHeute,
      kgHeute,
      kistenOhneZuordnung: ohneZuordnung ?? 0,
      kistenFehlenGesamt: luecken.length,
      kistenFehlenJeMitarbeiter: [...zaehlerJeMitarbeiter.entries()]
        .map(([name, anzahl]) => ({ name, anzahl }))
        .sort((a, b) => b.anzahl - a.anzahl),
      fehler: fehlerListe,
    });
  }, []);

  useEffect(() => {
    laden();
    ladeKacheln();
    ladeSchichten();
    const intervall = setInterval(laden, AKTUALISIERUNG_MS);
    const kachelIntervall = setInterval(ladeKacheln, AKTUALISIERUNG_MS);
    const schichtIntervall = setInterval(ladeSchichten, AKTUALISIERUNG_MS);
    return () => {
      clearInterval(intervall);
      clearInterval(kachelIntervall);
      clearInterval(schichtIntervall);
    };
  }, [laden, ladeKacheln, ladeSchichten]);

  // Feld-Geometrien aus /anbau/felder (Nutzer-Vorgabe 2026-10-28) - nur zur
  // Orientierung auf der Karte, ändern sich kaum, darum einmalig geladen statt
  // im 15s-Takt wie die Maschinen-Positionen. Nur Spargel/Grünspargel (die
  // einzigen für die Spargelspinnen-Flotte relevanten Kulturen) - Erdbeeren-
  // Felder würden hier nur unnötig Linien beitragen.
  useEffect(() => {
    (async () => {
      const { data } = await getSupabaseClient()
        .from("feld_geojson")
        .select("*")
        .eq("aktiv", true)
        .in("kultur", ["spargel", "gruenspargel"]);
      setFelder((data as FeldGeojson[]) ?? []);
    })();
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <ErntewirtschaftTabs />
      <PageHeader
        icon={Sprout}
        titel="Erntewirtschaft"
        beschreibung="Live-Überblick der Spargelspinnen."
      />
      {fehler && (
        <p className="text-sm text-beere-700">
          Konnte nicht laden: {fehler}. Ist die Migration
          migration_2026-10-27_ernte_maschine_live.sql schon eingespielt?
        </p>
      )}
      {kacheln && kacheln.fehler.length > 0 && (
        <p className="text-sm text-beere-700">
          Tages-Kacheln unvollständig ({kacheln.fehler.join("; ")}). Ist die Migration
          migration_2026-11-25h_ernte_nachholen.sql schon eingespielt?
        </p>
      )}
      {kacheln && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Kennzahl icon={Package} titel="Kisten heute" wert={kacheln.kistenHeute} />
          <Kennzahl icon={Weight} titel="kg heute" wert={`${formatMenge(kacheln.kgHeute)} kg`} />
          <Kennzahl
            icon={AlertTriangle}
            titel="Ohne Zuordnung"
            wert={kacheln.kistenOhneZuordnung}
            ton={kacheln.kistenOhneZuordnung > 0 ? "rot" : "gruen"}
            unter="heute gescannt, keine Person angemeldet"
          />
          <Kennzahl
            icon={AlertTriangle}
            titel="Kisten überfällig"
            wert={kacheln.kistenFehlenGesamt}
            ton={kacheln.kistenFehlenGesamt > 0 ? "rot" : "gruen"}
            unter={
              kacheln.kistenFehlenJeMitarbeiter.length > 0
                ? kacheln.kistenFehlenJeMitarbeiter
                    .slice(0, 3)
                    .map((m) => `${m.name}: ${m.anzahl}`)
                    .join(" · ")
                : "befüllt, aber nicht gewogen"
            }
            title={kacheln.kistenFehlenJeMitarbeiter.map((m) => `${m.name}: ${m.anzahl}`).join("\n")}
          />
        </div>
      )}
      {loading ? (
        <p className="text-neutral-500">Lädt…</p>
      ) : (
        <ErnteMaschinenKarte maschinen={maschinen} felder={felder} />
      )}
      <section className="card flex flex-col gap-3 p-4">
        <div>
          <h2 className="text-base font-semibold">Angemeldet</h2>
          <p className="text-xs text-neutral-500">
            Eine Schicht endet automatisch nach {inaktivMin} min ohne Scan und ohne Bewegung der
            Spinne – mit dem Zeitpunkt der letzten Aktivität. Fährt die Spinne am selben Tag wieder
            los, geht die Schicht weiter.
          </p>
        </div>
        {schichtFehler ? (
          <p className="text-sm text-beere-700">
            Konnte nicht laden: {schichtFehler}. Ist die Migration
            migration_2026-12-19_ernte_schicht_inaktiv.sql schon eingespielt?
          </p>
        ) : schichten === null ? (
          <p className="text-sm text-neutral-500">Lädt…</p>
        ) : (
          <ErnteAngemeldet
            schichten={schichten}
            inaktivMin={inaktivMin}
            darfBeenden={darf(profile, "ernte.ernte:S")}
            onGeaendert={() => {
              ladeSchichten();
              laden();
            }}
          />
        )}
      </section>
    </div>
  );
}

export default function ErntewirtschaftPage() {
  const { loading, profile } = useProfile();

  if (loading) return <p className="p-4 text-sm text-neutral-500">Lädt…</p>;
  if (darfMenue(profile, "/erntewirtschaft/ueberblick")) {
    return <FlottenUeberblick />;
  }
  return <UeberblickRedirect />;
}
