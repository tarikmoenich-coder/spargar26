"use client";

// Prämien Erdbeeren (Nutzer-Vorgabe 2026-08-09) - gleiches Grundmuster wie
// Zuckermais (Strichliste je Mitarbeiter/Tag: Steigen, Stunden), aber mit
// einem wichtigen Unterschied: es wird auf mehreren Feldern gleichzeitig
// gepflückt, mit sehr unterschiedlichen Gegebenheiten (Sorte, Alter,
// Boden) - Norm (Steigen/Std.) und Bonus (€/Steige über Norm) sind daher
// JE FELD UND TAG eigenständig einstellbar, nicht global. Zusätzlich
// wird "Sut" erfasst - zählt seit 2026-11-30 zur Prämie mit (Steigen + Sut
// gegen die Norm), wie in der bisherigen Excel. Die Saison-Summe
// fließt automatisch (live) in die Lohnübersicht/Auszahlung ein, wie bei
// Zuckermais.
//
// Seit Migration 2026-10-19 auf dem generischen Feld-Schema (vorher
// erdbeeren_parzellen) - die Sätze/Rohdaten-Tabellen selbst bleiben
// Erdbeeren-spezifisch, nur ihre Fremdschlüssel-Spalte heißt jetzt feld_id.

import PageHeader from "@/components/PageHeader";
import { Award } from "lucide-react";
import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import ErntewirtschaftTabs from "@/components/ErntewirtschaftTabs";
import { formatDatumDE, formatMenge } from "@/lib/format";
import type {
  Arbeitsgruppe,
  Employee,
  ErdbeerenParzellenSatz,
  ErdbeerenRohdatenEintrag,
  Feld,
} from "@/lib/types";

import { darf } from "@/lib/rollen";
import ErdbeerUebersicht from "@/components/ErdbeerUebersicht";
import { heuteLokalIso } from "@/lib/datum";
function heuteIso() {
  return heuteLokalIso();
}

function fmt(n: number | null | undefined) {
  return formatMenge(n, 2);
}

interface Entwurf {
  steigen: string;
  stunden: string;
  sut: string;
}

type Ansicht = "personen" | "tag" | "erfassen";

// Seite mit drei Reitern wie bei Spargel: "Je Person" (Saison-Übersicht),
// "Tagesliste" (alle Felder eines Tages) und "Erfassen" (Tageserfassung je
// Feld, bisherige Seite). Übersicht/Tagesliste lesen alle mit Prämien-,
// Statistik- oder Lohn-Leserecht, Erfassen nur ernte.praemien:S.
export default function PraemienErdbeerenPage() {
  const { profile } = useProfile();
  const darfLesen = darf(profile, "ernte.praemien:L", "ernte.statistik:L", "lohn.uebersicht:L");
  const darfErfassen = darf(profile, "ernte.praemien:S");
  const [ansicht, setAnsicht] = useState<Ansicht>("personen");
  const reiter: [Ansicht, string][] = [
    ["personen", "Je Person"],
    ["tag", "Tagesliste"],
    ...(darfErfassen ? ([["erfassen", "Erfassen"]] as [Ansicht, string][]) : []),
  ];
  return (
    <div className="flex flex-col gap-5">
      <ErntewirtschaftTabs />
      <div className="print:hidden">
        <PageHeader
          icon={Award}
          titel="Prämien – Erdbeeren"
          beschreibung="Prämie = (Steigen + Sut − Stunden × Norm des Felds) × Bonus je Steige, nur wenn positiv. Norm und Bonus gelten je Feld und Tag."
        />
      </div>
      {!darfLesen ? (
        <p className="text-sm text-neutral-500">Keine Berechtigung.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-4 border-b border-linie text-sm print:hidden">
            {reiter.map(([w, l]) => (
              <button
                key={w}
                type="button"
                onClick={() => setAnsicht(w)}
                className={`-mb-px border-b-2 px-1 pb-2 ${
                  ansicht === w ? "border-emerald-600 font-semibold text-emerald-800" : "border-transparent text-neutral-600 hover:text-emerald-800"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          {ansicht === "erfassen" && darfErfassen ? (
            <ErdbeerErfassung />
          ) : (
            <ErdbeerUebersicht ansicht={ansicht === "tag" ? "tag" : "personen"} />
          )}
        </>
      )}
    </div>
  );
}

function ErdbeerErfassung() {
  const { profile } = useProfile();
  const canEdit =
    darf(profile, "ernte.praemien:S");
  const isAdmin = darf(profile, "einstellungen.grund:S");

  const [datum, setDatum] = useState(heuteIso());
  const [felder, setFelder] = useState<Feld[]>([]);
  const [feldId, setFeldId] = useState<number | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [gruppen, setGruppen] = useState<Arbeitsgruppe[]>([]);
  const [gruppeFilter, setGruppeFilter] = useState("");
  const [eintraege, setEintraege] = useState<
    Record<string, ErdbeerenRohdatenEintrag>
  >({});
  const [aktuellerSatz, setAktuellerSatz] = useState<ErdbeerenParzellenSatz | null>(
    null
  );
  const [alleSaetze, setAlleSaetze] = useState<ErdbeerenParzellenSatz[]>([]);
  const [loading, setLoading] = useState(true);
  const [entwurf, setEntwurf] = useState<Record<string, Entwurf>>({});
  const [speichernAlle, setSpeichernAlle] = useState(false);
  const [stornoLaeuft, setStornoLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [druckModus, setDruckModus] = useState(false);

  // Die Felder selbst werden unter "Anbau → Felder" gepflegt, nicht mehr
  // hier. Hier werden sie nur noch zur Auswahl geladen (nur Erdbeeren-Felder).

  // Neuen Satz für das aktuell gewählte Feld anlegen (nur admin)
  const [neuGueltigAb, setNeuGueltigAb] = useState(heuteIso());
  const [neuNorm, setNeuNorm] = useState("");
  const [neuBonus, setNeuBonus] = useState("");
  const [satzSpeichern, setSatzSpeichern] = useState(false);
  const [satzFehler, setSatzFehler] = useState<string | null>(null);

  async function ladeFelder() {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("feld")
      .select("*")
      .eq("aktiv", true)
      .eq("kultur", "erdbeeren")
      .order("bezeichnung");
    const liste = (data as Feld[]) ?? [];
    setFelder(liste);
    if (feldId === null && liste.length > 0) {
      setFeldId(liste[0].id);
    }
  }

  useEffect(() => {
    ladeFelder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    if (feldId === null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const supabase = getSupabaseClient();
    const [{ data: emp }, { data: gr }, { data: eintr }, { data: satzAktuell }] =
      await Promise.all([
        supabase
          .from("employees")
          // Bewusst kein "select *" (2026-08-09-Vorfall, siehe schema.sql) -
          // diese Seite ist auch für zeiterfassung/erntewirtschaft
          // erreichbar, die keine sensiblen Felder (SV-Nr./IBAN/...) sehen
          // sollen.
          .select("id, personal_nr, gruppe_nr, name, vorname, aktiv")
          .eq("aktiv", true)
          // Nur wer über "Prämien → Gruppenaufteilung" für Erdbeeren
          // freigegeben ist (Nutzer-Vorgabe 2026-08-09) - unabhängig von
          // gruppe_nr (Stundenerfassungs-Gruppen).
          .eq("praemien_erdbeeren", true)
          .order("name"),
        supabase.from("arbeitsgruppen").select("*").order("reihenfolge"),
        supabase
          .from("erdbeeren_rohdaten")
          .select("*")
          .eq("datum", datum)
          .eq("feld_id", feldId),
        supabase
          .from("erdbeeren_parzellen_saetze")
          .select("*")
          .eq("feld_id", feldId)
          .lte("gueltig_ab", datum)
          .order("gueltig_ab", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
    // Personen mit Einträgen an diesem Tag immer zeigen - auch wenn sie
    // inzwischen inaktiv oder nicht mehr für Erdbeeren freigegeben sind
    // (z. B. Excel-Import 2026, Saisonkräfte längst abgereist).
    const liste = (emp as Employee[]) ?? [];
    const bekannt = new Set(liste.map((e) => e.id));
    const fehlen = Array.from(
      new Set(((eintr as ErdbeerenRohdatenEintrag[]) ?? []).map((e) => e.employee_id).filter((id) => !bekannt.has(id)))
    );
    if (fehlen.length) {
      const { data: weitere } = await supabase
        .from("employees")
        .select("id, personal_nr, gruppe_nr, name, vorname, aktiv")
        .in("id", fehlen);
      liste.push(...((weitere as Employee[]) ?? []));
      liste.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "de"));
    }
    setEmployees(liste);
    setGruppen((gr as Arbeitsgruppe[]) ?? []);
    const map: Record<string, ErdbeerenRohdatenEintrag> = {};
    ((eintr as ErdbeerenRohdatenEintrag[]) ?? []).forEach((e) => {
      map[e.employee_id] = e;
    });
    setEintraege(map);
    setAktuellerSatz((satzAktuell as ErdbeerenParzellenSatz) ?? null);
    setLoading(false);
  }

  async function ladeSaetze() {
    if (feldId === null) return;
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from("erdbeeren_parzellen_saetze")
      .select("*")
      .eq("feld_id", feldId)
      .order("gueltig_ab", { ascending: false });
    setAlleSaetze((data as ErdbeerenParzellenSatz[]) ?? []);
  }

  useEffect(() => {
    load();
    setEntwurf({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datum, feldId]);

  useEffect(() => {
    ladeSaetze();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feldId]);

  function werteFuer(empId: string): Entwurf {
    if (entwurf[empId]) return entwurf[empId];
    const e = eintraege[empId];
    return {
      steigen: e?.steigen ? String(e.steigen) : "",
      stunden: e?.stunden ? String(e.stunden) : "",
      sut: e?.sut ? String(e.sut) : "",
    };
  }

  function feldAendern(empId: string, feld: keyof Entwurf, wert: string) {
    setEntwurf((prev) => ({
      ...prev,
      [empId]: { ...werteFuer(empId), [feld]: wert },
    }));
  }

  // Live-Vorschau der Prämie mit dem für "datum"+"feldId" aktuell gültigen
  // Satz - exakt dieselbe Formel wie die Sicht erdbeeren_praemie_tag
  // (Steigen + Sut gegen die Norm).
  function praemieVorschau(werte: Entwurf): number | null {
    if (!aktuellerSatz) return null;
    const steigen = Number(werte.steigen) || 0;
    const stunden = Number(werte.stunden) || 0;
    const sut = Number(werte.sut) || 0;
    const norm = stunden * aktuellerSatz.norm_steigen_pro_stunde;
    return Math.max((steigen + sut - norm) * aktuellerSatz.bonus_pro_steige, 0);
  }

  // Speichert alle vom Nutzer bearbeiteten Zeilen (nur die tatsächlich
  // angefassten, siehe entwurf) in einem einzigen Upsert. Zeilen, die auf
  // 0/0/0 zurückgesetzt wurden, werden - falls vorher schon ein Eintrag
  // bestand - stattdessen GELÖSCHT statt stillschweigend übersprungen
  // (Nutzer-Vorgabe 2026-08-09: versehentlich am falschen Tag/am falschen
  // Feld eingetragene Werte müssen wieder rauszubekommen sein). Unberührte
  // Zeilen ohne vorherigen Eintrag bleiben unangetastet.
  async function alleSpeichern() {
    if (feldId === null) return;
    setSpeichernAlle(true);
    setFehler(null);
    const supabase = getSupabaseClient();

    const zuSpeichern: {
      employee_id: string;
      feld_id: number;
      datum: string;
      steigen: number;
      stunden: number;
      sut: number;
    }[] = [];
    const zuLoeschenIds: number[] = [];

    gefiltert.forEach((emp) => {
      if (!entwurf[emp.id]) return; // nicht bearbeitet - unangetastet lassen
      const werte = werteFuer(emp.id);
      const steigen = Number(werte.steigen) || 0;
      const stunden = Number(werte.stunden) || 0;
      const sut = Number(werte.sut) || 0;
      const bestehend = eintraege[emp.id];
      if (steigen === 0 && stunden === 0 && sut === 0) {
        if (bestehend) zuLoeschenIds.push(bestehend.id);
        return;
      }
      zuSpeichern.push({
        employee_id: emp.id,
        feld_id: feldId,
        datum,
        steigen,
        stunden,
        sut,
      });
    });

    if (zuSpeichern.length === 0 && zuLoeschenIds.length === 0) {
      setSpeichernAlle(false);
      return;
    }

    if (zuLoeschenIds.length > 0) {
      const { error: loeschFehler } = await supabase
        .from("erdbeeren_rohdaten")
        .delete()
        .in("id", zuLoeschenIds);
      if (loeschFehler) {
        setSpeichernAlle(false);
        setFehler(loeschFehler.message);
        return;
      }
    }

    if (zuSpeichern.length > 0) {
      const { error } = await supabase
        .from("erdbeeren_rohdaten")
        .upsert(zuSpeichern, { onConflict: "employee_id,feld_id,datum" });
      if (error) {
        setSpeichernAlle(false);
        setFehler(error.message);
        return;
      }
    }

    setSpeichernAlle(false);
    setEntwurf({});
    load();
  }

  // Prämie stornieren (Nutzer-Vorgabe 2026-09-08), analog zu Zuckermais: bei
  // Qualitätsreklamationen fällt die Tagesprämie auf 0, Steigen/Stunden/Sut
  // bleiben für die Statistik erhalten. Grund ist Pflicht und erscheint in
  // der Suche. Nur möglich, solange die Person für die Saison noch nicht
  // abgerechnet ist (RLS erdbeeren_rohdaten_update).
  async function praemieStornieren(ids: number[], grund: string) {
    if (ids.length === 0) return;
    setStornoLaeuft(true);
    setFehler(null);
    const { error } = await getSupabaseClient()
      .from("erdbeeren_rohdaten")
      .update({
        praemie_storniert: true,
        storno_grund: grund,
        storno_am: new Date().toISOString(),
        storno_von: profile?.id ?? null,
      })
      .in("id", ids);
    setStornoLaeuft(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    load();
  }

  async function stornoAufheben(ids: number[]) {
    if (ids.length === 0) return;
    if (
      !window.confirm(
        "Storno aufheben? Die Tagesprämie wird wieder gutgeschrieben."
      )
    )
      return;
    setStornoLaeuft(true);
    setFehler(null);
    const { error } = await getSupabaseClient()
      .from("erdbeeren_rohdaten")
      .update({
        praemie_storniert: false,
        storno_grund: null,
        storno_am: null,
        storno_von: null,
      })
      .in("id", ids);
    setStornoLaeuft(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    load();
  }

  function stornoGrundAbfragen(text: string): string | null {
    const grund = window.prompt(
      `${text}\n\nGrund (Pflicht, erscheint in der Mitarbeiter-Auskunft/Suche):`
    );
    if (grund === null) return null;
    if (!grund.trim()) {
      setFehler("Storno-Grund ist Pflicht.");
      return null;
    }
    return grund.trim();
  }

  function einzelStornieren(e: ErdbeerenRohdatenEintrag, name: string) {
    const grund = stornoGrundAbfragen(
      `Erdbeer-Prämie von ${name} (${aktuellesFeld?.bezeichnung ?? "Feld"}, ` +
        `${formatDatumDE(datum)}) stornieren.`
    );
    if (grund) praemieStornieren([e.id], grund);
  }

  function tagStornieren() {
    if (tagOffen.length === 0) return;
    const grund = stornoGrundAbfragen(
      `Erdbeer-Prämie für ${aktuellesFeld?.bezeichnung ?? "dieses Feld"} am ` +
        `${formatDatumDE(datum)} bei ${tagOffen.length} Person(en) ` +
        `stornieren${gruppeFilter ? " (nur gefilterte Gruppe)" : ""}.`
    );
    if (grund)
      praemieStornieren(
        tagOffen.map((e) => e.id),
        grund
      );
  }

  async function neuenSatzSpeichern() {
    if (feldId === null) return;
    if (!neuNorm || !neuBonus) {
      setSatzFehler("Norm und Bonus/Steige sind Pflichtfelder.");
      return;
    }
    setSatzSpeichern(true);
    setSatzFehler(null);
    const supabase = getSupabaseClient();
    const { error } = await supabase.from("erdbeeren_parzellen_saetze").insert({
      feld_id: feldId,
      gueltig_ab: neuGueltigAb,
      norm_steigen_pro_stunde: Number(neuNorm),
      bonus_pro_steige: Number(neuBonus),
    });
    setSatzSpeichern(false);
    if (error) {
      setSatzFehler(error.message);
      return;
    }
    setNeuNorm("");
    setNeuBonus("");
    ladeSaetze();
    load();
  }

  const gefiltert = employees.filter(
    (e) => !gruppeFilter || e.gruppe_nr === gruppeFilter
  );
  const gruppenByNr = new Map(gruppen.map((g) => [g.gruppe_nr, g]));
  const aktuellesFeld = felder.find((f) => f.id === feldId) ?? null;

  // Erfasste Zeilen des gewählten Tages + des gewählten Feldes (respektiert
  // den Gruppenfilter) - Grundlage für "Prämien stornieren" / "Storno
  // aufheben" in der Werkzeugleiste.
  const tagEintraege = gefiltert
    .map((emp) => eintraege[emp.id])
    .filter((e): e is ErdbeerenRohdatenEintrag => Boolean(e));
  const tagOffen = tagEintraege.filter((e) => !e.praemie_storniert);
  const tagStorniert = tagEintraege.filter((e) => e.praemie_storniert);

  function drucken() {
    setDruckModus(true);
    setTimeout(() => {
      window.print();
      setDruckModus(false);
    }, 50);
  }

  const druckZeilen = gefiltert
    .map((emp) => {
      const e = eintraege[emp.id];
      if (!e || (!e.steigen && !e.stunden && !e.sut)) return null;
      const praemieBrutto = aktuellerSatz
        ? Math.max(
            (Number(e.steigen) + Number(e.sut) - e.stunden * aktuellerSatz.norm_steigen_pro_stunde) *
              aktuellerSatz.bonus_pro_steige,
            0
          )
        : null;
      const praemie = e.praemie_storniert ? 0 : praemieBrutto;
      return { emp, e, praemie, storniert: e.praemie_storniert };
    })
    .filter((z): z is NonNullable<typeof z> => z !== null);

  // Aus der Excel übernommene Tage (Saison 2026, dort abgerechnet) nicht
  // mehr bearbeiten - neue Zeilen wären sonst lohnwirksam.
  const importTag = Object.values(eintraege).some((e) => e.lohnwirksam === false);

  if (!canEdit) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-neutral-500">
          Nur admin/hr/zeiterfassung/erntewirtschaft dürfen
          Erdbeeren-Prämien erfassen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="print:hidden">
        <p className="text-sm text-neutral-500">
          Pro Mitarbeiter, Feld und Tag Steigen, Stunden und Sut (Abfall/
          nicht vermarktungsfähige Ware) erfassen. Norm und Bonus gelten je
          Feld (nicht global wie bei Zuckermais) und fließen live in die
          Lohnübersicht (Brutto-Spalte) ein. Sut zählt zur Prämie mit
          (Steigen + Sut gegen die Norm).
          Feld leeren/auf 0 setzen und „Alle speichern" klicken entfernt
          einen versehentlich eingetragenen Wert wieder komplett - das
          geht allerdings nicht mehr, sobald die Person für diese Saison
          schon abgerechnet ("Jetzt Abrechnen") wurde.
        </p>
      </div>

      {felder.length === 0 && !loading ? (
        <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 print:hidden">
          ⚠ Noch kein Erdbeer-Feld angelegt - unter „Erntewirtschaft → Anbau
          → Felder" anlegen (Rolle admin oder erntewirtschaft), bevor Prämien
          erfasst werden können.
        </p>
      ) : (
        <div className="sticky top-[calc(3.5rem+var(--subtabs-h,2.5rem))] z-30 flex flex-wrap items-center gap-3 bg-sand py-2 print:hidden">
          <label className="text-sm">
            Datum{" "}
            <input
              type="date"
              value={datum}
              onChange={(e) => setDatum(e.target.value)}
            />
          </label>
          <label className="text-sm">
            Feld{" "}
            <select
              value={feldId ?? ""}
              onChange={(e) => setFeldId(Number(e.target.value))}
            >
              {felder.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.bezeichnung}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Gruppe{" "}
            <select
              value={gruppeFilter}
              onChange={(e) => setGruppeFilter(e.target.value)}
            >
              <option value="">Alle</option>
              {gruppen.map((g) => (
                <option key={g.gruppe_nr} value={g.gruppe_nr}>
                  {g.gruppe_nr} – {g.bezeichnung}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={speichernAlle || importTag}
            onClick={alleSpeichern}
          >
            Alle speichern
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={druckZeilen.length === 0}
            onClick={drucken}
          >
            Tagesliste drucken{" "}
            {druckZeilen.length > 0 ? `(${druckZeilen.length})` : ""}
          </button>
          <span className="mx-1 h-5 w-px bg-linie" aria-hidden />
          <button
            type="button"
            className="btn-secondary"
            disabled={stornoLaeuft || importTag || tagOffen.length === 0}
            onClick={tagStornieren}
            title="Tagesprämie aller erfassten Personen dieses Feldes/Tages stornieren (mit Begründung)"
          >
            Prämien stornieren{" "}
            {tagOffen.length > 0 ? `(${tagOffen.length})` : ""}
          </button>
          {tagStorniert.length > 0 && (
            <button
              type="button"
              className="btn-secondary"
              disabled={stornoLaeuft || importTag}
              onClick={() => stornoAufheben(tagStorniert.map((e) => e.id))}
              title="Storno für alle stornierten Zeilen dieses Feldes/Tages aufheben"
            >
              Storno aufheben ({tagStorniert.length})
            </button>
          )}
        </div>
      )}

      {importTag && (
        <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 print:hidden">
          Dieser Tag wurde aus der Excel übernommen (Saison 2026) und dort
          abgerechnet – nur zur Ansicht, fließt nicht in den Lohn.
        </p>
      )}

      {/* Sätze-Verwaltung für das aktuell gewählte Feld (nur admin). */}
      {isAdmin && feldId !== null && (
        <div className="rounded border border-linie bg-white p-3 print:hidden">
          <h2 className="text-sm font-semibold text-emerald-800">
            Sätze verwalten für {aktuellesFeld?.bezeichnung} (Norm/Bonus,
            ändert sich je Feld und Saisonverlauf)
          </h2>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm">
              Gültig ab{" "}
              <input
                type="date"
                value={neuGueltigAb}
                onChange={(e) => setNeuGueltigAb(e.target.value)}
              />
            </label>
            <label className="text-sm">
              Norm (Steigen/Std.){" "}
              <input
                type="number"
                step="0.01"
                className="w-24"
                value={neuNorm}
                onChange={(e) => setNeuNorm(e.target.value)}
              />
            </label>
            <label className="text-sm">
              €/Steige über Norm{" "}
              <input
                type="number"
                step="0.0001"
                className="w-24"
                value={neuBonus}
                onChange={(e) => setNeuBonus(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn text-xs"
              disabled={satzSpeichern}
              onClick={neuenSatzSpeichern}
            >
              Satz hinzufügen
            </button>
          </div>
          {satzFehler && (
            <p className="mt-1 text-sm text-beere-600">{satzFehler}</p>
          )}
          {alleSaetze.length > 0 && (
            <table className="mt-3">
              <thead>
                <tr>
                  <th>Gültig ab</th>
                  <th>Norm (Steigen/Std.)</th>
                  <th>€/Steige über Norm</th>
                </tr>
              </thead>
              <tbody>
                {alleSaetze.map((s) => (
                  <tr key={s.id}>
                    <td>{formatDatumDE(s.gueltig_ab)}</td>
                    <td>{s.norm_steigen_pro_stunde}</td>
                    <td>{formatMenge(s.bonus_pro_steige, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {felder.length > 0 && !aktuellerSatz && !loading && (
        <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 print:hidden">
          ⚠ Für {aktuellesFeld?.bezeichnung} am {formatDatumDE(datum)} ist
          noch kein Satz (Norm/Bonus) hinterlegt - weiter oben unter „Sätze
          verwalten" nachtragen, sonst wird die Prämie mit 0 € berechnet.
        </p>
      )}

      {fehler && (
        <p className="rounded border border-beere-300 bg-beere-50 px-3 py-2 text-sm font-medium text-beere-800 print:hidden">
          ⚠ {fehler}
        </p>
      )}

      {aktuellerSatz && (
        <p className="text-sm text-neutral-500 print:hidden">
          Gültiger Satz seit {formatDatumDE(aktuellerSatz.gueltig_ab)}: Norm{" "}
          {aktuellerSatz.norm_steigen_pro_stunde} Steigen/Std. ·{" "}
          {formatMenge(aktuellerSatz.bonus_pro_steige, 4)} €/Steige über Norm
        </p>
      )}

      {felder.length > 0 &&
        (loading ? (
          <p className="text-neutral-500 print:hidden">Lädt…</p>
        ) : gefiltert.length === 0 ? (
          <p className="text-neutral-500 print:hidden">
            Niemand für Erdbeeren freigegeben (oder Gruppenfilter zu eng) -
            siehe „Prämien → Gruppenaufteilung".
          </p>
        ) : (
          <div className="overflow-x-auto print:hidden">
            <table>
              <thead>
                <tr>
                  <th>Pers.-Nr.</th>
                  <th>Name</th>
                  <th>Gruppe</th>
                  <th>Steigen</th>
                  <th>Stunden</th>
                  <th title="Sut - zählt zur Prämie mit (Steigen + Sut gegen die Norm)">
                    Sut
                  </th>
                  <th>Prämie €</th>
                  <th>Storno</th>
                </tr>
              </thead>
              <tbody>
                {gefiltert.map((emp) => {
                  const werte = werteFuer(emp.id);
                  const praemie = praemieVorschau(werte);
                  const e = eintraege[emp.id];
                  return (
                    <tr key={emp.id}>
                      <td>{emp.personal_nr}</td>
                      <td>
                        {emp.name}, {emp.vorname}
                      </td>
                      <td className="text-sm text-neutral-500">
                        {emp.gruppe_nr
                          ? `${emp.gruppe_nr} – ${
                              gruppenByNr.get(emp.gruppe_nr)?.bezeichnung ??
                              emp.gruppe_nr
                            }`
                          : "—"}
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="w-20"
                          disabled={importTag}
                          value={werte.steigen}
                          onChange={(e) =>
                            feldAendern(emp.id, "steigen", e.target.value)
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step="0.25"
                          className="w-20"
                          disabled={importTag}
                          value={werte.stunden}
                          onChange={(e) =>
                            feldAendern(emp.id, "stunden", e.target.value)
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="w-20"
                          disabled={importTag}
                          value={werte.sut}
                          onChange={(e) =>
                            feldAendern(emp.id, "sut", e.target.value)
                          }
                        />
                      </td>
                      <td className="font-medium">
                        {e?.praemie_storniert ? (
                          <span className="text-neutral-400 line-through">
                            {fmt(praemie)}
                          </span>
                        ) : (
                          fmt(praemie)
                        )}
                      </td>
                      <td>
                        {!e ? (
                          <span className="text-neutral-300">—</span>
                        ) : e.praemie_storniert ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="badge badge-danger"
                              title={e.storno_grund ?? undefined}
                            >
                              storniert
                            </span>
                            <button
                              type="button"
                              className="btn-secondary text-xs"
                              disabled={stornoLaeuft}
                              onClick={() => stornoAufheben([e.id])}
                            >
                              aufheben
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary text-xs"
                            disabled={stornoLaeuft}
                            onClick={() =>
                              einzelStornieren(e, `${emp.name}, ${emp.vorname}`)
                            }
                          >
                            stornieren
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}

      {/* Tagesliste zum Aushängen - nur im Druck sichtbar. */}
      {druckModus && (
        <div className="hidden print:block">
          <h2 className="text-xl font-semibold">
            Prämien Erdbeeren – {aktuellesFeld?.bezeichnung} –{" "}
            {formatDatumDE(datum)}
          </h2>
          <table className="mt-4 print-form-table">
            <thead>
              <tr>
                <th>Pers.-Nr.</th>
                <th>Name</th>
                <th>Steigen</th>
                <th>Stunden</th>
                <th>Sut</th>
                <th>Prämie €</th>
              </tr>
            </thead>
            <tbody>
              {druckZeilen.map(({ emp, e, praemie, storniert }) => (
                <tr key={emp.id}>
                  <td>{emp.personal_nr}</td>
                  <td>
                    {emp.name}, {emp.vorname}
                  </td>
                  <td>{e.steigen}</td>
                  <td>{e.stunden}</td>
                  <td>{e.sut}</td>
                  <td>{storniert ? "0,00 (storniert)" : fmt(praemie)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="text-right font-semibold">
                  Summe Prämie
                </td>
                <td className="font-semibold">
                  {fmt(druckZeilen.reduce((s, z) => s + (z.praemie ?? 0), 0))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
