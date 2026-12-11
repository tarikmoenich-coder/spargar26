"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getSupabaseClient } from "@/lib/supabase/client";
import { ladeAlleSeiten } from "@/lib/ladeAlle";
import { satzFuerJahr } from "@/lib/satzFuerJahr";
import { naechsteStatuswechselNr } from "@/lib/statuswechselNummer";
import { useProfile } from "@/lib/useProfile";
import { personalNrFuerBereich, useBereiche } from "@/lib/useBereiche";
import {
  ABRECHNUNGSART_LABELS,
  type Abrechnungsart,
  type Arbeitsgruppe,
  type Employee,
  type FuehrerscheinEintrag,
  type Herkunft,
  type SvAbschnitt,
  type SvPruefung,
  type VerpflegungsSatz,
} from "@/lib/types";
import { tageAufschluesselung } from "@/lib/svPruefung";
import {
  ANZAHL_PERSONALNUMMERN_KREISE,
  kreisBereich,
  naechsteFreieNummer,
  parsePersonalNrNummer,
  personalNrImBereich,
} from "@/lib/personalnummern";
import { formatDatumDE, formatEuro, formatMenge } from "@/lib/format";
import { generiereDokument } from "@/lib/dokumentGenerator";
import PersonalTabs from "@/components/PersonalTabs";
import PageHeader from "@/components/PageHeader";
import BeschaeftigungsabschnitteHistorie from "@/components/BeschaeftigungsabschnitteHistorie";
import { Users } from "lucide-react";

import { darf, istAdmin } from "@/lib/rollen";
import { datumPlusTageIso, heuteLokalIso } from "@/lib/datum";
import { sucheNormal } from "@/lib/suche";
const CURRENT_YEAR = new Date().getFullYear();

// Ortszeit statt UTC (toISOString lieferte zwischen 0 und 2 Uhr den Vortag)
function todayIso() {
  return heuteLokalIso();
}

// Erster Tag NACH dem letzten SV-freien Tag (austrittsdatum_empfohlen ist
// bereits der letzte SV-freie Tag) - der korrekte Stichtag für den
// vorausgefüllten Statuswechsel-Vorschlag (Nutzer-Vorgabe 2026-11-05).
function naechsterTagIso(datumIso: string | null): string | null {
  if (!datumIso) return null;
  // Reines Kalenderdatum + 1 - die frühere Rechnung über lokale Mitternacht
  // + toISOString() lieferte in deutscher Zeit wieder denselben Tag.
  return datumPlusTageIso(datumIso, 1);
}

const emptyForm = {
  personal_nr: "",
  // Geschäftsbereich (Stufe 2): nur beim Anlegen wählbar - ein Wechsel
  // Landwirtschaft <-> Vertrieb ist eine neue Person mit neuer Nummer.
  bereich: "",
  herkunft: "",
  name: "",
  vorname: "",
  geschlecht: "" as "" | "M" | "F",
  geburtsdatum: "",
  ort: "",
  land: "",
  funktion: "",
  telefon_privat: "",
  email_privat: "",
  stundenlohn: "",
  abrechnungsart: "sozialversicherungspflichtig" as Abrechnungsart,
  minijob_rv_befreit: false,
  springer: false,
  sozialversicherungsnummer: "",
  steuer_id: "",
  iban: "",
  bic: "",
  zahlungsempfaenger: "",
  schwarze_liste: false,
  schwarze_liste_grund: "",
};

// Kompaktes Aktionen-Menü statt einer langen Knopfreihe (Nutzer-Vorgabe
// 2026-09-16: "geht über den Anzeigerand eines normalen Monitors hinaus") -
// "Bearbeiten" bleibt als häufigste Aktion direkt sichtbar, der Rest steckt
// in einem kleinen Aufklapp-Menü ("⋮").
// Abschnitt im Personalstamm-Formular (Nutzer-Vorgabe 2026-09-16: "sehr
// viele Felder einfach nebeneinander" - gruppiert statt einem einzigen
// flachen Raster). Erster Abschnitt ohne Trennlinie/Abstand nach oben.
function Abschnitt({
  titel,
  children,
}: {
  titel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-linie pt-4 first:border-0 first:pt-0">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {titel}
      </h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{children}</div>
    </div>
  );
}

function ZeilenAktionen({
  emp,
  onBearbeiten,
  onToggleAktiv,
  onStatuswechsel,
  onDokumente,
  onBeschaeftigung,
  zeigeStatuswechsel,
}: {
  emp: Employee;
  onBearbeiten: () => void;
  onToggleAktiv: () => void;
  onStatuswechsel: () => void;
  onDokumente: () => void;
  onBeschaeftigung: () => void;
  zeigeStatuswechsel: boolean;
}) {
  // Menü schwebt über der Seite (Portal, position: fixed) - Vorschläge #6/#10
  // 2026-12-11: in der Zeile lag es bei Inaktiven (opacity) unter der
  // nächsten Zeile, und im waagerecht scrollbaren Tabellenbereich würde es
  // abgeschnitten.
  const [pos, setPos] = useState<{ top: number; right: number; oben: boolean } | null>(null);
  const offen = pos !== null;
  const knopfRef = useRef<HTMLButtonElement>(null);
  const menueRef = useRef<HTMLDivElement>(null);

  function umschalten() {
    if (offen) return setPos(null);
    const r = knopfRef.current?.getBoundingClientRect();
    if (!r) return;
    // nach oben aufklappen, wenn unten kein Platz ist
    const oben = window.innerHeight - r.bottom < 220 && r.top > 220;
    setPos({ top: oben ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), oben });
  }

  useEffect(() => {
    if (!offen) return;
    function aussenKlick(e: MouseEvent | TouchEvent) {
      const ziel = e.target as Node;
      if (menueRef.current?.contains(ziel) || knopfRef.current?.contains(ziel)) return;
      setPos(null);
    }
    const zu = () => setPos(null);
    const taste = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    document.addEventListener("mousedown", aussenKlick);
    document.addEventListener("touchstart", aussenKlick);
    window.addEventListener("scroll", zu, true);
    window.addEventListener("resize", zu);
    document.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("mousedown", aussenKlick);
      document.removeEventListener("touchstart", aussenKlick);
      window.removeEventListener("scroll", zu, true);
      window.removeEventListener("resize", zu);
      document.removeEventListener("keydown", taste);
    };
  }, [offen]);

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="btn-secondary text-xs"
        onClick={onBearbeiten}
      >
        Bearbeiten
      </button>
      <button
        type="button"
        className="btn-secondary px-2 text-xs"
        aria-label="Weitere Aktionen"
        aria-expanded={offen}
        ref={knopfRef}
        onClick={umschalten}
      >
        ⋮
      </button>
      {pos && createPortal(
        <div
          ref={menueRef}
          style={{ position: "fixed", right: pos.right, ...(pos.oben ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          className="z-[60] flex w-48 flex-col overflow-hidden rounded border border-linie bg-white py-1 shadow-md"
        >
          <button
            type="button"
            className="px-3 py-1.5 text-left text-sm hover:bg-sand"
            onClick={() => {
              setPos(null);
              onToggleAktiv();
            }}
          >
            {emp.aktiv ? "Deaktivieren" : "Reaktivieren"}
          </button>
          {zeigeStatuswechsel && (
            <button
              type="button"
              className="px-3 py-1.5 text-left text-sm hover:bg-sand"
              onClick={() => {
                setPos(null);
                onStatuswechsel();
              }}
            >
              Statuswechsel
            </button>
          )}
          <button
            type="button"
            className="px-3 py-1.5 text-left text-sm hover:bg-sand"
            onClick={() => {
              setPos(null);
              onDokumente();
            }}
          >
            Dokumente
          </button>
          <button
            type="button"
            className="px-3 py-1.5 text-left text-sm hover:bg-sand"
            onClick={() => {
              setPos(null);
              onBeschaeftigung();
            }}
          >
            Beschäftigungsabschnitte
          </button>
          <a
            className="px-3 py-1.5 text-left text-sm hover:bg-sand"
            href={`/personalstammkarte?id=${emp.id}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setPos(null)}
          >
            Stammkarte
          </a>
        </div>,
        document.body
      )}
    </div>
  );
}

export default function MitarbeiterPage() {
  const { profile } = useProfile();
  const bereiche = useBereiche(profile);
  // Springer-Häkchen: nur Admin, Geschäftsführer, HR Landwirtschaft (Datenbank entscheidet)
  const [springerDarf, setSpringerDarf] = useState(false);
  useEffect(() => {
    if (!profile) return;
    getSupabaseClient()
      .rpc("springer_darf_setzen")
      .then(({ data, error }) => setSpringerDarf(!error && data === true));
  }, [profile]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [gruppen, setGruppen] = useState<Arbeitsgruppe[]>([]);
  const [herkuenfte, setHerkuenfte] = useState<Herkunft[]>([]);
  const [aktivSeit, setAktivSeit] = useState<Record<string, string>>({});
  const [letzteAbrechnung, setLetzteAbrechnung] = useState<
    Record<string, string>
  >({});
  const [svPruefung, setSvPruefung] = useState<Record<string, SvPruefung>>({});
  // Für die Tage-Aufschlüsselung im Tooltip bei "Rest bis 105 Tage"
  // (Nutzer-Vorgabe 2026-08-15) - ungruppiert, tageAufschluesselung()
  // filtert selbst je Person.
  const [svAbschnitte, setSvAbschnitte] = useState<SvAbschnitt[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  // Nutzer-Vorgabe 2026-08-21: Filter nach Herkunft für die Personalstamm-
  // Liste - eigener State, bewusst getrennt von bulkHerkunftFilter (das
  // steuert die Mehrfachauswahl weiter unten, nicht die sichtbare Liste).
  const [herkunftListenFilter, setHerkunftListenFilter] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [neuOffen, setNeuOffen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Alle je vergebenen Personalnummern (auch inaktive Mitarbeiter, da deren
  // Nummer nicht neu vergeben wird) - für Dubletten-Warnung + "nächste freie
  // Nummer"-Hilfe.
  const [allePersonalNummern, setAllePersonalNummern] = useState<
    { personal_nr: string; name: string; vorname: string }[]
  >([]);
  const [naechsteKreis, setNaechsteKreis] = useState("1");
  // Aus employee_fuehrerschein_kategorien (schmale, breit zugängliche
  // Sicht) - zeigt nur, DASS und WOFÜR jemand einen Führerschein hat.
  // Details/Upload dazu laufen über "Personal → Dokumente".
  const [fuehrerschein, setFuehrerschein] = useState<
    Record<string, string[]>
  >({});
  // Für die Vorbelegung des Stundenlohns bei neu angelegten Personen -
  // siehe Kommentar bei der Vorbelegungs-useEffect weiter unten.
  const [saetze, setSaetze] = useState<VerpflegungsSatz[]>([]);
  // Satz des LAUFENDEN Jahres, nicht der neueste Eintrag (sonst schlüge das
  // System schon den Mindestlohn des Folgejahres vor, sobald der angelegt ist).
  const verpflegungssatz = satzFuerJahr(saetze, CURRENT_YEAR);
  // Statuswechsel (z.B. sozialversicherungsfrei -> -pflichtig bei Erreichen
  // der 90-Tage-/15-Wochen-Grenze): legt eine neue, verknüpfte Person mit
  // Buchstaben-Endung an der Personalnummer an und deaktiviert die alte - siehe
  // statuswechselDurchfuehren() weiter unten.
  const [statuswechselId, setStatuswechselId] = useState<string | null>(null);
  const [statuswechselStichtag, setStatuswechselStichtag] = useState("");
  const [statuswechselAbrechnungsart, setStatuswechselAbrechnungsart] =
    useState<Abrechnungsart>("sozialversicherungspflichtig");
  const [statuswechselLaufend, setStatuswechselLaufend] = useState(false);
  const [statuswechselFehler, setStatuswechselFehler] = useState<
    string | null
  >(null);
  // Mehrfachauswahl für "Alle Deaktivieren/Reaktivieren" - z.B. nach einem
  // Reimport, bei dem alle Personen erstmal aktiv sind (Nutzer-Vorgabe
  // 2026-08-06). Gleiches Muster wie bei den Vorschüssen: Gruppe/Herkunft
  // als Filter fügt alle passenden (aktuell sichtbaren) Personen der
  // Auswahl hinzu, zusätzlich einzeln per Checkbox in der Tabelle.
  const [bulkAusgewaehlt, setBulkAusgewaehlt] = useState<string[]>([]);
  const [bulkGruppenFilter, setBulkGruppenFilter] = useState("");
  const [bulkHerkunftFilter, setBulkHerkunftFilter] = useState("");
  const [bulkLaufend, setBulkLaufend] = useState(false);
  // Ziel-Gruppe, der die aktuelle Auswahl per "Auswahl zu Gruppe hinzufügen"
  // zugeordnet werden soll - z.B. um gruppenlose Personen oder mehrere
  // Leute auf einmal einer Gruppe zuzuordnen.
  const [bulkZielGruppe, setBulkZielGruppe] = useState("");
  // Dokumente (Arbeitsvertrag/Werkmietvertrag/Bankverbindung) direkt aus
  // dem Personalstamm generieren/(neu) drucken - unabhängig von der
  // Anreiseliste, die das nur für dort noch offen laufende Personen
  // anbietet (Nutzer-Vorgabe 2026-08-06: Nachdrucken war sonst nicht mehr
  // möglich, sobald jemand "Vollständig" ist oder nie über die
  // Personalplanung angelegt wurde).
  const [dokumenteId, setDokumenteId] = useState<string | null>(null);
  const [beschaeftigungId, setBeschaeftigungId] = useState<string | null>(null);
  const [dokumenteVertragsbeginn, setDokumenteVertragsbeginn] = useState("");
  const [dokumenteVertragsende, setDokumenteVertragsende] = useState("");
  const [dokumenteFehler, setDokumenteFehler] = useState<string | null>(null);

  const canEdit = darf(profile, "personal.stamm:S");
  // "Zuletzt geändert" nur für admin (Nutzer-Vorgabe 2026-08-11) - zeigt,
  // wann welcher Nutzer diesen Stammdatensatz zuletzt bearbeitet hat.
  const istAdmin = darf(profile, "einstellungen.grund:S");
  const gruppenLabel: Record<string, string> = Object.fromEntries(
    gruppen.map((g) => [g.gruppe_nr, g.bezeichnung])
  );

  const personalNrKonflikt = (() => {
    // Mit Bereichs-Präfix vergleichen ("123" im Vertrieb wird als "V-123"
    // gespeichert, siehe handleSubmit).
    const roh = form.personal_nr.trim();
    if (!roh) return null;
    const typed = personalNrFuerBereich(
      roh,
      bereiche.praefix(form.bereich || bereiche.standard)
    ).toLowerCase();
    const eigeneNr = editingId
      ? employees
          .find((e) => e.id === editingId)
          ?.personal_nr.trim()
          .toLowerCase()
      : null;
    if (eigeneNr && typed === eigeneNr) return null; // unverändert beim Bearbeiten
    return (
      allePersonalNummern.find(
        (r) => r.personal_nr.trim().toLowerCase() === typed
      ) ?? null
    );
  })();

  async function load() {
    setLoading(true);
    const supabase = getSupabaseClient();
    // Seitenweise, sonst schneidet PostgREST bei ~1000 Zeilen ab (seit dem
    // Historie-Import tausende inaktive employees): sowohl die angezeigte
    // Liste als auch die Nummern-Belegung (nächste freie Nummer) wären falsch.
    const empListe = await ladeAlleSeiten<Employee>((von, bis) => {
      const basis = supabase
        .from("employee_personaldaten")
        .select("*")
        .order("name")
        .order("vorname")
        .order("personal_nr");
      return (showInactive ? basis : basis.eq("aktiv", true)).range(von, bis);
    });
    // Springer-Kennzeichen (Migration 2026-12-05b) steht nicht in der Sicht
    // employee_personaldaten - direkt aus employees nachlesen (fehlt die
    // Spalte noch, bleibt es still bei "kein Springer")
    {
      const sp = await supabase.from("employees").select("id").eq("springer", true);
      const ids = new Set(((sp.data as { id: string }[] | null) ?? []).map((x) => x.id));
      for (const e of empListe) e.springer = ids.has(e.id);
    }
    const alleNr = await ladeAlleSeiten<{
      id: string;
      personal_nr: string;
      name: string;
      vorname: string;
    }>((von, bis) =>
      supabase
        .from("employee_personaldaten")
        .select("id, personal_nr, name, vorname")
        .order("personal_nr")
        .range(von, bis)
    );
    // Eine Zeile je Person - über 1000 Zeilen möglich, daher seitenweise.
    const [ersteTage, abrechnungen, fsData] = await Promise.all([
      ladeAlleSeiten<{ employee_id: string; erster_arbeitstag: string }>((von, bis) =>
        supabase
          .from("employee_erster_arbeitstag")
          .select("*")
          .order("employee_id")
          .range(von, bis)
      ),
      ladeAlleSeiten<{ employee_id: string; abgerechnet_am: string }>((von, bis) =>
        supabase
          .from("employee_letzte_abrechnung")
          .select("*")
          .order("employee_id")
          .range(von, bis)
      ),
      ladeAlleSeiten<FuehrerscheinEintrag>((von, bis) =>
        supabase
          .from("employee_fuehrerschein_kategorien")
          .select("*")
          .order("employee_id")
          .range(von, bis)
      ),
    ]);
    const [
      { data: gruppenData },
      { data: herkunftData },
      { data: svData },
      { data: svAbschnitteData },
      { data: vSatzData },
    ] = await Promise.all([
      supabase.from("arbeitsgruppen").select("*").order("reihenfolge"),
      supabase.from("herkuenfte").select("*").order("reihenfolge"),
      supabase
        .from("employee_sv_pruefung")
        .select("*")
        .eq("saison_jahr", CURRENT_YEAR),
      supabase
        .from("employee_sv_abschnitte")
        .select("*")
        .eq("saison_jahr", CURRENT_YEAR),
      supabase
        .from("verpflegungssaetze")
        .select("*")
        .order("saison_jahr", { ascending: false }),
    ]);
    setEmployees(empListe);
    const map: Record<string, string> = {};
    ersteTage.forEach((row) => {
      map[row.employee_id] = row.erster_arbeitstag;
    });
    setAktivSeit(map);
    const abrechnungMap: Record<string, string> = {};
    abrechnungen.forEach((row) => {
      abrechnungMap[row.employee_id] = row.abgerechnet_am;
    });
    setLetzteAbrechnung(abrechnungMap);
    setGruppen((gruppenData as Arbeitsgruppe[]) ?? []);
    setHerkuenfte((herkunftData as Herkunft[]) ?? []);
    setAllePersonalNummern(alleNr);
    const svMap: Record<string, SvPruefung> = {};
    (svData as SvPruefung[] | null ?? []).forEach((row) => {
      svMap[row.employee_id] = row;
    });
    setSvPruefung(svMap);
    setSvAbschnitte((svAbschnitteData as SvAbschnitt[]) ?? []);
    const fsMap: Record<string, string[]> = {};
    fsData.forEach((row) => {
      fsMap[row.employee_id] = row.fuehrerschein_kategorien;
    });
    setFuehrerschein(fsMap);
    setSaetze((vSatzData as VerpflegungsSatz[]) ?? []);
    setLoading(false);
  }

  // Vorbelegt den Stundenlohn beim NEUANLEGEN (nicht beim Bearbeiten) mit
  // dem aktuell gültigen Mindestlohn aus den Einstellungen - bleibt weiter
  // frei änderbar. Läuft absichtlich bei jedem load() erneut (z.B. nach dem
  // Zurücksetzen des Formulars nach dem Anlegen), nicht nur beim ersten Mal.
  useEffect(() => {
    if (editingId) return;
    if (form.stundenlohn !== "") return;
    if (verpflegungssatz?.mindestlohn == null) return;
    setForm((f) => ({ ...f, stundenlohn: String(verpflegungssatz.mindestlohn) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verpflegungssatz]);

  function naechsteFreieUebernehmen() {
    const belegt = new Set<number>();
    const praefix = bereiche.praefix(form.bereich || bereiche.standard);
    allePersonalNummern.forEach((r) => {
      if (!personalNrImBereich(r.personal_nr, praefix)) return;
      const n = parsePersonalNrNummer(r.personal_nr);
      if (n !== null) belegt.add(n);
    });
    const frei = naechsteFreieNummer(belegt, Number(naechsteKreis));
    if (frei !== null) {
      setForm((f) => ({ ...f, personal_nr: frei.toString() }));
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showInactive]);

  function startEdit(emp: Employee) {
    setEditingId(emp.id);
    setForm({
      personal_nr: emp.personal_nr,
      bereich: emp.bereich ?? "LW",
      herkunft: emp.herkunft ?? "",
      name: emp.name,
      vorname: emp.vorname,
      geschlecht: emp.geschlecht ?? "",
      geburtsdatum: emp.geburtsdatum ?? "",
      ort: emp.ort ?? "",
      land: emp.land ?? "",
      funktion: emp.funktion ?? "",
      telefon_privat: emp.telefon_privat ?? "",
      email_privat: emp.email_privat ?? "",
      stundenlohn: emp.stundenlohn?.toString() ?? "",
      abrechnungsart: emp.abrechnungsart ?? "sozialversicherungspflichtig",
      minijob_rv_befreit: emp.minijob_rv_befreit ?? false,
      springer: emp.springer ?? false,
      sozialversicherungsnummer: emp.sozialversicherungsnummer ?? "",
      steuer_id: emp.steuer_id ?? "",
      iban: emp.iban ?? "",
      bic: emp.bic ?? "",
      zahlungsempfaenger: emp.zahlungsempfaenger ?? "",
      schwarze_liste: emp.schwarze_liste ?? false,
      schwarze_liste_grund: emp.schwarze_liste_grund ?? "",
    });
  }

  function resetForm() {
    setEditingId(null);
    setNeuOffen(false);
    setForm(emptyForm);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const supabase = getSupabaseClient();
    const bereich = form.bereich || bereiche.standard;
    const payload = {
      bereich,
      personal_nr: personalNrFuerBereich(form.personal_nr, bereiche.praefix(bereich)),
      herkunft: form.herkunft || null,
      name: form.name,
      vorname: form.vorname,
      geschlecht: form.geschlecht || null,
      geburtsdatum: form.geburtsdatum || null,
      ort: form.ort || null,
      land: form.land || null,
      funktion: form.funktion || null,
      telefon_privat: form.telefon_privat || null,
      email_privat: form.email_privat || null,
      stundenlohn: form.stundenlohn ? Number(form.stundenlohn) : null,
      abrechnungsart: form.abrechnungsart,
      minijob_rv_befreit: form.abrechnungsart === "minijob" ? form.minijob_rv_befreit : false,
      sozialversicherungsnummer: form.sozialversicherungsnummer || null,
      steuer_id: form.steuer_id || null,
      iban: form.iban || null,
      bic: form.bic || null,
      zahlungsempfaenger: form.zahlungsempfaenger || null,
      schwarze_liste: form.schwarze_liste,
      schwarze_liste_grund: form.schwarze_liste ? form.schwarze_liste_grund || null : null,
      // Wer/wann gesetzt hat, nur bei tatsächlicher Änderung mitschreiben -
      // gleiches Muster wie gesperrt_von/entsperrt_von beim Monatsabschluss.
      ...(form.schwarze_liste !== (editingId
        ? employees.find((e) => e.id === editingId)?.schwarze_liste ?? false
        : false)
        ? {
            schwarze_liste_von: profile?.id ?? null,
            schwarze_liste_am: new Date().toISOString(),
          }
        : {}),
    };

    const { error } = editingId
      ? await supabase.from("employee_personaldaten").update(payload).eq("id", editingId)
      : await supabase.from("employee_personaldaten").insert(payload);

    if (error) {
      setSaving(false);
      setError(error.message);
      return;
    }
    // Springer (eigene Spalte direkt an employees, nur Admin/GF/HR LW)
    const alt = editingId ? employees.find((e) => e.id === editingId) : null;
    if (alt && springerDarf && bereich !== "VT" && form.springer !== (alt.springer ?? false)) {
      const { error: e2 } = await supabase.from("employees").update({ springer: form.springer }).eq("id", alt.id);
      if (e2) {
        setSaving(false);
        setError(`Gespeichert, aber Springer nicht geändert: ${e2.message}`);
        load();
        return;
      }
    }
    setSaving(false);
    resetForm();
    load();
  }

  async function toggleActive(emp: Employee) {
    // ADR-011: kein Löschen, nur Deaktivieren/Reaktivieren - Historie bleibt.
    // Nutzer-Vorgabe 2026-11-04/05: schließt/öffnet dabei zusätzlich den
    // Beschäftigungsabschnitt - fragt dafür ein Datum ab, statt das Flag
    // stillschweigend ohne jedes Datum umzukippen.
    const heute = todayIso();
    const datum = window.prompt(
      emp.aktiv
        ? `Ab welchem Datum ist ${emp.name}, ${emp.vorname} nicht mehr beschäftigt? (Abmeldedatum)`
        : `Ab welchem Datum ist ${emp.name}, ${emp.vorname} wieder beschäftigt? (Anmeldedatum)`,
      heute
    );
    if (datum === null) return; // abgebrochen
    const supabase = getSupabaseClient();
    setError(null);
    const { error: aktivFehler } = await supabase
      .from("employee_personaldaten")
      .update({ aktiv: !emp.aktiv })
      .eq("id", emp.id);
    if (aktivFehler) {
      setError(aktivFehler.message);
      return;
    }
    const { error: abschnittFehler } = emp.aktiv
      ? await supabase.rpc("employee_beschaeftigung_abmelden", {
          p_employee_id: emp.id,
          p_abmeldedatum: datum || heute,
        })
      : await supabase.rpc("employee_beschaeftigung_anmelden", {
          p_employee_id: emp.id,
          p_anmeldedatum: datum || heute,
          p_quelle: "manuell",
        });
    if (abschnittFehler) setError(abschnittFehler.message);
    load();
  }

  function bulkToggle(id: string) {
    setBulkAusgewaehlt((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function bulkGruppeHinzufuegen() {
    if (!bulkGruppenFilter) return;
    const ids = filtered
      .filter((e) => e.gruppe_nr === bulkGruppenFilter)
      .map((e) => e.id);
    setBulkAusgewaehlt((prev) => Array.from(new Set([...prev, ...ids])));
  }

  function bulkHerkunftHinzufuegen() {
    if (!bulkHerkunftFilter) return;
    const ids = filtered
      .filter((e) => e.herkunft === bulkHerkunftFilter)
      .map((e) => e.id);
    setBulkAusgewaehlt((prev) => Array.from(new Set([...prev, ...ids])));
  }

  function bulkAuswahlLeeren() {
    setBulkAusgewaehlt([]);
  }

  async function bulkStatusSetzen(aktiv: boolean) {
    if (bulkAusgewaehlt.length === 0) return;
    const heute = todayIso();
    const datum = window.prompt(
      `${bulkAusgewaehlt.length} Person(en) wirklich ${
        aktiv ? "reaktivieren" : "deaktivieren"
      }? Datum für den Beschäftigungsabschnitt (${
        aktiv ? "Anmeldedatum" : "Abmeldedatum"
      }):`,
      heute
    );
    if (datum === null) return;
    setBulkLaufend(true);
    const supabase = getSupabaseClient();
    setError(null);
    const { error: aktivFehler } = await supabase
      .from("employee_personaldaten")
      .update({ aktiv })
      .in("id", bulkAusgewaehlt);
    if (aktivFehler) {
      setError(aktivFehler.message);
      setBulkLaufend(false);
      return;
    }
    const fehlerListe: string[] = [];
    for (const id of bulkAusgewaehlt) {
      const { error } = aktiv
        ? await supabase.rpc("employee_beschaeftigung_anmelden", {
            p_employee_id: id,
            p_anmeldedatum: datum || heute,
            p_quelle: "manuell",
          })
        : await supabase.rpc("employee_beschaeftigung_abmelden", {
            p_employee_id: id,
            p_abmeldedatum: datum || heute,
          });
      if (error) fehlerListe.push(error.message);
    }
    if (fehlerListe.length > 0) {
      setError([...new Set(fehlerListe)].join(" · "));
    }
    setBulkLaufend(false);
    setBulkAusgewaehlt([]);
    load();
  }

  async function bulkGruppeZuweisen() {
    if (bulkAusgewaehlt.length === 0) return;
    setBulkLaufend(true);
    const supabase = getSupabaseClient();
    setError(null);
    const { error: gruppeFehler } = await supabase
      .from("employee_personaldaten")
      .update({ gruppe_nr: bulkZielGruppe || null })
      .in("id", bulkAusgewaehlt);
    setBulkLaufend(false);
    if (gruppeFehler) {
      setError(gruppeFehler.message);
      return;
    }
    setBulkAusgewaehlt([]);
    load();
  }

  function dokumenteStarten(emp: Employee) {
    setDokumenteId(emp.id);
    setDokumenteVertragsbeginn(emp.saison_beginn ?? "");
    setDokumenteVertragsende(emp.saison_ende ?? "");
    setDokumenteFehler(null);
  }

  function dokumenteAbbrechen() {
    setDokumenteId(null);
    setDokumenteFehler(null);
  }

  async function dokument(
    art:
      | "arbeitsvertrag"
      | "arbeitsvertrag_sv_pflichtig"
      | "werkmietvertrag"
      | "bankverbindung",
    emp: Employee
  ) {
    setDokumenteFehler(null);
    const dateiPrefix = `${emp.name}_${emp.vorname}`.replace(/\s+/g, "_");
    const gemeinsam = {
      Name: emp.name,
      Vorname: emp.vorname,
      Geburtsdatum: formatDatumDE(emp.geburtsdatum),
      Staatsangehoerigkeit: emp.nationalitaet ?? "",
      Personalnummer: emp.personal_nr,
    };
    try {
      if (art === "arbeitsvertrag" || art === "arbeitsvertrag_sv_pflichtig") {
        // SV-Pflichtig-Vorlage (Nutzer-Vorgabe 2026-08-28: "Beim
        // Statuswechsel auf SV-Pflichtig brauchen die Leute auch einen
        // neuen Arbeitsvertrag, der dann auch wieder unterschrieben werden
        // muss") - dieselben Platzhalter/Werte wie der normale
        // Arbeitsvertrag, nur eine andere Vorlagendatei mit dem laut
        // Sozialversicherungspflicht angepassten Vertragstext.
        const istSvPflichtig = art === "arbeitsvertrag_sv_pflichtig";
        await generiereDokument(
          istSvPflichtig
            ? "Arbeitsvertrag_SV_Pflichtig_Vorlage.docx"
            : "Arbeitsvertrag_Vorlage.docx",
          {
            ...gemeinsam,
            ArbeitsbeginnDatum: formatDatumDE(dokumenteVertragsbeginn),
            ArbeitsendeDatum: formatDatumDE(dokumenteVertragsende),
            Stundenlohn: formatEuro(emp.stundenlohn),
          },
          istSvPflichtig
            ? `Arbeitsvertrag_SV-Pflichtig_${dateiPrefix}.docx`
            : `Arbeitsvertrag_${dateiPrefix}.docx`
        );
      } else if (art === "werkmietvertrag") {
        // Tagessätze des laufenden Jahres (nicht des neuesten Eintrags).
        await generiereDokument(
          "Werkmietvertrag_Vorlage.docx",
          {
            ...gemeinsam,
            TagessatzWohnen: formatEuro(verpflegungssatz?.wohnen),
            TagessatzVerpflegung: formatEuro(verpflegungssatz?.verpflegung),
          },
          `Werkmietvertrag_${dateiPrefix}.docx`
        );
      } else {
        await generiereDokument(
          "Bankverbindung_Vorlage.docx",
          {
            Vorname: emp.vorname,
            Name: emp.name,
            Personalnummer: emp.personal_nr,
            Kontoinhaber: emp.zahlungsempfaenger ?? "",
            IBAN: emp.iban ?? "",
            BIC: emp.bic ?? "",
          },
          `Bankverbindung_${dateiPrefix}.docx`
        );
      }
    } catch (err) {
      setDokumenteFehler(err instanceof Error ? err.message : String(err));
    }
  }

  function statuswechselStarten(emp: Employee) {
    setStatuswechselId(emp.id);
    setStatuswechselStichtag(todayIso());
    setStatuswechselAbrechnungsart("sozialversicherungspflichtig");
    setStatuswechselFehler(null);
  }

  // Vorausgefüllter Umwandlungs-Vorschlag bei Erreichen der 105-Tage-Grenze
  // (Nutzer-Vorgabe 2026-11-05): öffnet denselben Statuswechsel-Dialog,
  // aber mit dem rechnerisch korrekten Stichtag statt "heute" - HR muss
  // trotzdem aktiv bestätigen, kein Vollautomatismus.
  function statuswechselVorschlagStarten(emp: Employee, vorschlagsDatum: string) {
    setStatuswechselId(emp.id);
    setStatuswechselStichtag(vorschlagsDatum);
    setStatuswechselAbrechnungsart("sozialversicherungspflichtig");
    setStatuswechselFehler(null);
  }

  function statuswechselAbbrechen() {
    setStatuswechselId(null);
    setStatuswechselFehler(null);
  }

  // Legt eine neue, mit der bestehenden Person verknüpfte Person an, deren
  // Personalnummer den nächsten Buchstaben trägt (6386 -> 6386a -> 6386b ...,
  // siehe lib/statuswechselNummer.ts) (z.B. bei Erreichen der 90-Tage-/15-Wochen-
  // Grenze: sozialversicherungsfrei -> -pflichtig). Stunden/Boni/Vorschüsse
  // bleiben strikt getrennt, weil sie technisch an die jeweilige
  // Personalnummer hängen - ergibt zwei komplett getrennte Zeilen in der
  // Lohnübersicht mit je eigener Netto-Berechnung passend zur jeweiligen
  // Abrechnungsart. Hochgeladene Dokumente, eine laufende Zimmerbelegung/
  // geplante Zuordnung, ein Firmenhandy und eine Fahrzeug-Zuordnung wandern
  // zur neuen Nummer mit (dieselbe Person wohnt/dokumentiert/telefoniert/
  // fährt unverändert weiter, siehe Nutzer-Vorgabe 2026-09-22), die alte
  // Nummer wird wie bei "Deaktivieren" nur deaktiviert, nicht gelöscht
  // (ADR-011).
  async function statuswechselDurchfuehren() {
    const alt = employees.find((e) => e.id === statuswechselId);
    if (!alt) return;
    if (!statuswechselStichtag) {
      setStatuswechselFehler(
        "Bitte einen Stichtag angeben - ab diesem Datum werden die Stunden auf die neue Personalnummer übertragen."
      );
      return;
    }
    const neuePersonalNr = naechsteStatuswechselNr(alt.personal_nr);
    if (!neuePersonalNr) {
      setStatuswechselFehler(
        `Nach der Personalnummer "${alt.personal_nr}" ist kein weiterer Statuswechsel mit Buchstaben-Endung möglich.`
      );
      return;
    }
    const konflikt = allePersonalNummern.find(
      (r) => r.personal_nr.trim().toLowerCase() === neuePersonalNr.toLowerCase()
    );
    if (konflikt) {
      setStatuswechselFehler(
        `Personalnummer "${neuePersonalNr}" ist bereits vergeben an ${konflikt.name}, ${konflikt.vorname}`
      );
      return;
    }
    setStatuswechselLaufend(true);
    setStatuswechselFehler(null);
    const supabase = getSupabaseClient();

    // Erst prüfen, ob der zu übertragende Zeitraum einen per Monatsabschluss
    // gesperrten Monat trifft - dann wird gar keine neue Personalnummer
    // angelegt (Nutzer-Vorgabe 2026-08-11: Statuswechsel bei gesperrtem
    // Monat komplett verweigern, nicht nur teilweise durchführen).
    const { data: gesperrterMonat, error: pruefFehler } = await supabase.rpc(
      "statuswechsel_gesperrter_monat",
      { p_employee_id: alt.id, p_stichtag: statuswechselStichtag }
    );
    if (pruefFehler) {
      setStatuswechselFehler(pruefFehler.message);
      setStatuswechselLaufend(false);
      return;
    }
    if (gesperrterMonat) {
      setStatuswechselFehler(
        `Monat ${gesperrterMonat} ist bereits per Monatsabschluss gesperrt - bitte zuerst unter „Stundenerfassung" entsperren, bevor der Statuswechsel durchgeführt wird.`
      );
      setStatuswechselLaufend(false);
      return;
    }

    const { data: neu, error: insertError } = await supabase
      .from("employee_personaldaten")
      .insert({
        personal_nr: neuePersonalNr,
        bereich: alt.bereich,
        gruppe_nr: alt.gruppe_nr,
        herkunft: alt.herkunft,
        nationalitaet: alt.nationalitaet,
        name: alt.name,
        vorname: alt.vorname,
        geburtsdatum: alt.geburtsdatum,
        geburtsname: alt.geburtsname ?? null,
        geburtsort: alt.geburtsort ?? null,
        staatsangehoerigkeit: alt.staatsangehoerigkeit ?? null,
        geschlecht: alt.geschlecht ?? null,
        familienstand: alt.familienstand ?? null,
        hochzeitsdatum: alt.hochzeitsdatum ?? null,
        strasse: alt.strasse ?? null,
        hausnummer: alt.hausnummer ?? null,
        plz: alt.plz ?? null,
        ort: alt.ort,
        land: alt.land,
        telefon_privat: alt.telefon_privat ?? null,
        email_privat: alt.email_privat ?? null,
        funktion: alt.funktion ?? null,
        foto_pfad: alt.foto_pfad ?? null,
        minijob_rv_befreit:
          statuswechselAbrechnungsart === "minijob" ? alt.minijob_rv_befreit ?? false : false,
        praemien_zuckermais: alt.praemien_zuckermais,
        praemien_erdbeeren: alt.praemien_erdbeeren,
        praemien_spargel: alt.praemien_spargel,
        sozialversicherungsnummer: alt.sozialversicherungsnummer,
        steuer_id: alt.steuer_id,
        iban: alt.iban,
        bic: alt.bic,
        zahlungsempfaenger: alt.zahlungsempfaenger,
        stundenlohn: alt.stundenlohn,
        abrechnungsart: statuswechselAbrechnungsart,
        saison_beginn: statuswechselStichtag || null,
        saison_ende: alt.saison_ende,
        schwarze_liste: alt.schwarze_liste ?? false,
        schwarze_liste_grund: alt.schwarze_liste_grund ?? null,
        vorgaenger_employee_id: alt.id,
        aktiv: true,
      })
      .select("id")
      .single();

    if (insertError || !neu) {
      setStatuswechselFehler(insertError?.message ?? "unbekannter Fehler");
      setStatuswechselLaufend(false);
      return;
    }

    // Stunden AB DEM STICHTAG auf die neue Nummer übertragen (Nutzer-
    // Vorgabe 2026-08-11): ab dem Stichtag gilt die neue Abrechnungsart,
    // die Stunden müssen deshalb mitwandern, damit sie korrekt abgerechnet
    // werden. Vorschüsse und Prämien bleiben bewusst UNBERÜHRT - sie hängen
    // an der Auszahlung, nicht am Beschäftigungszeitraum. Die Funktion
    // prüft den gesperrten Monat sicherheitshalber noch einmal selbst
    // (Race Condition zwischen der Prüfung oben und hier ist mit einer
    // manuellen Admin-Aktion praktisch ausgeschlossen, aber nicht
    // unmöglich) - schlägt sie fehl, existiert die neue Personalnummer
    // zwar schon, aber noch ganz ohne Stunden; einfach den gemeldeten
    // Monat entsperren und den Statuswechsel-Dialog erneut mit demselben
    // Stichtag ausführen.
    const { data: uebertragen, error: uebertragFehler } = await supabase.rpc(
      "statuswechsel_stunden_uebertragen",
      {
        p_alt_employee_id: alt.id,
        p_neu_employee_id: neu.id,
        p_stichtag: statuswechselStichtag,
      }
    );
    if (uebertragFehler) {
      setStatuswechselFehler(
        `Neue Personalnummer ${neuePersonalNr} wurde angelegt, aber die Stunden konnten nicht übertragen werden: ${uebertragFehler.message}`
      );
      setStatuswechselLaufend(false);
      load();
      return;
    }

    // Folgeschritte - Fehler werden gesammelt und am Ende gemeldet, statt
    // still verschluckt zu werden.
    const folgeFehler: string[] = [];
    const merke = (schritt: string, e: { message: string } | null) => {
      if (e) folgeFehler.push(`${schritt}: ${e.message}`);
    };

    // Firma je Saison (Stufe 3a) für das Stichtagsjahr mitnehmen - sonst
    // fiele die neue Nummer auf die Standard-Firma des Bereichs zurück.
    const stichtagJahr = Number(statuswechselStichtag.slice(0, 4));
    const { data: altSaison, error: saisonLeseFehler } = await supabase
      .from("employee_saison")
      .select("firma")
      .eq("employee_id", alt.id)
      .eq("saison_jahr", stichtagJahr)
      .maybeSingle();
    merke("Firma je Saison lesen", saisonLeseFehler);
    if (altSaison?.firma) {
      const { error } = await supabase
        .from("employee_saison")
        .upsert(
          { employee_id: neu.id, saison_jahr: stichtagJahr, firma: altSaison.firma },
          { onConflict: "employee_id,saison_jahr" }
        );
      merke("Firma je Saison übernehmen", error);
    }

    // Hochgeladene Dokumente (Ausweiskopie etc.) auf die neue Nummer
    // umhängen - dieselben Dokumente derselben Person, kein Duplizieren.
    merke(
      "Dokumente umhängen",
      (
        await supabase
          .from("employee_documents")
          .update({ employee_id: neu.id })
          .eq("employee_id", alt.id)
      ).error
    );

    // Nutzer-Vorgabe 2026-09-22: ein Statuswechsel bedeutet NICHT, dass die
    // Person auszieht oder das Firmenhandy abgibt - sie wohnt/telefoniert
    // unverändert weiter, nur unter der neuen Personalnummer. Ohne dieses
    // Umhängen würde "unterkunft_auszug_offen" die alte (jetzt inaktive)
    // Nummer fälschlich als abnahmebereit zeigen und "unterkunft_person_offen"
    // die neue Nummer fälschlich als "ohne Bleibe". Eine laufende Belegung
    // (bis is null) sowie eine noch nicht angetretene, geplante Zuordnung
    // gehören deshalb wie die Dokumente der Person, nicht der Personalnummer.
    merke(
      "Unterkunft-Belegung umhängen",
      (
        await supabase
          .from("unterkunft_belegung")
          .update({ employee_id: neu.id })
          .eq("employee_id", alt.id)
          .is("bis", null)
      ).error
    );
    merke(
      "Unterkunft-Zuordnung umhängen",
      (
        await supabase
          .from("unterkunft_zuordnung")
          .update({ employee_id: neu.id })
          .eq("employee_id", alt.id)
          .eq("status", "geplant")
      ).error
    );
    // Firmenhandy: gleicher Gedanke - die Person behält ihre Nummer.
    merke(
      "Firmenhandy umhängen",
      (
        await supabase
          .from("firmenhandy")
          .update({ employee_id: neu.id })
          .eq("employee_id", alt.id)
      ).error
    );
    // Fahrzeug-Zuordnung: wer Fahrer eines Fahrzeugs war, bleibt es auch
    // unter der neuen Nummer (die Fahrzeugliste lädt nur aktive Personen).
    merke(
      "Fahrzeug-Fahrer umhängen",
      (
        await supabase
          .from("fahrzeug")
          .update({ fahrer_employee_id: neu.id })
          .eq("fahrer_employee_id", alt.id)
      ).error
    );

    merke(
      "Alte Nummer deaktivieren",
      (
        await supabase
          .from("employee_personaldaten")
          .update({ aktiv: false })
          .eq("id", alt.id)
      ).error
    );

    // Beschäftigungsabschnitte nachziehen (Nutzer-Vorgabe 2026-11-04/05):
    // der letzte Tag unter der alten Nummer ist der Tag vor dem Stichtag.
    const letzterTagAlt = datumPlusTageIso(statuswechselStichtag, -1);
    merke(
      "Beschäftigungsabschnitt (alt) schließen",
      (
        await supabase.rpc("employee_beschaeftigung_abmelden", {
          p_employee_id: alt.id,
          p_abmeldedatum: letzterTagAlt,
        })
      ).error
    );
    merke(
      "Beschäftigungsabschnitt (neu) öffnen",
      (
        await supabase.rpc("employee_beschaeftigung_anmelden", {
          p_employee_id: neu.id,
          p_anmeldedatum: statuswechselStichtag,
          p_quelle: "statuswechsel",
        })
      ).error
    );

    // Erntewirtschafts-Ausweis: der QR-Code enthält die Personalnummer.
    const { data: ausweis } = await supabase
      .from("ernte_ausweis")
      .select("employee_id")
      .eq("employee_id", alt.id)
      .maybeSingle();

    setStatuswechselLaufend(false);
    setStatuswechselId(null);
    window.alert(
      `Statuswechsel abgeschlossen: ${uebertragen ?? 0} Tag(e) mit Stunden auf ${neuePersonalNr} übertragen.` +
        (ausweis
          ? `\n\nHinweis: Die Person hat einen Erntewirtschafts-Ausweis - der QR-Code enthält die alte Personalnummer. Bitte den Ausweis für ${neuePersonalNr} neu drucken (Erntewirtschaft → Ausweise).`
          : "") +
        (folgeFehler.length > 0
          ? `\n\nAchtung, nicht alles hat geklappt:\n${folgeFehler.join("\n")}`
          : "")
    );
    if (folgeFehler.length > 0) setError(folgeFehler.join(" · "));
    load();
  }

  const filtered = employees.filter((e) => {
    const q = sucheNormal(search);
    const passtSuche =
      !q ||
      sucheNormal(e.name).includes(q) ||
      sucheNormal(e.vorname).includes(q) ||
      sucheNormal(e.personal_nr).includes(q);
    const passtHerkunft =
      !herkunftListenFilter || e.herkunft === herkunftListenFilter;
    return passtSuche && passtHerkunft;
  });

  // Ausgelagert, damit dasselbe Formular sowohl oben (Neuanlegen) als auch
  // - beim Bearbeiten - direkt unter der betroffenen Zeile in der Tabelle
  // gerendert werden kann (Nutzer-Wunsch: nicht mehr nach oben scrollen
  // müssen, um die eigene Bearbeitung zu sehen).
  function mitarbeiterFormular() {
    return (
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-4 rounded border border-linie bg-white p-4"
      >
        <Abschnitt titel="Person">
          <div className="col-span-2 flex flex-col gap-1">
            {!editingId && bereiche.mehrere && (
              <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
                Bereich
                <select
                  value={form.bereich || bereiche.standard}
                  onChange={(e) => setForm({ ...form, bereich: e.target.value })}
                >
                  {bereiche.alle
                    .filter((b) => bereiche.erlaubt.includes(b.kuerzel))
                    .map((b) => (
                      <option key={b.kuerzel} value={b.kuerzel}>
                        {b.bezeichnung}
                        {b.personalnummer_praefix
                          ? ` (Personalnummer mit „${b.personalnummer_praefix}“)`
                          : ""}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
              Personalnummer
              <div className="flex gap-2">
                <input
                  required
                  value={form.personal_nr}
                  onChange={(e) =>
                    setForm({ ...form, personal_nr: e.target.value })
                  }
                />
                {!editingId && (
                  <>
                    <select
                      value={naechsteKreis}
                      onChange={(e) => setNaechsteKreis(e.target.value)}
                    >
                      {Array.from(
                        { length: ANZAHL_PERSONALNUMMERN_KREISE },
                        (_, i) => i + 1
                      ).map((k) => {
                        const [von, bis] = kreisBereich(k);
                        return (
                          <option key={k} value={k}>
                            Kreis {k} ({von}-{bis})
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      className="btn-secondary whitespace-nowrap text-xs"
                      onClick={naechsteFreieUebernehmen}
                    >
                      Nächste freie Nr.
                    </button>
                  </>
                )}
              </div>
            </label>
            {personalNrKonflikt && (
              <span className="text-xs text-beere-600">
                Bereits vergeben an {personalNrKonflikt.name},{" "}
                {personalNrKonflikt.vorname}
              </span>
            )}
          </div>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Name
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Vorname
            <input
              required
              value={form.vorname}
              onChange={(e) => setForm({ ...form, vorname: e.target.value })}
            />
          </label>
          <div className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Geschlecht
            <div className="mt-0.5 flex gap-2">
              {(
                [
                  ["M", "Männlich"],
                  ["F", "Weiblich"],
                ] as const
              ).map(([wert, label]) => (
                <button
                  key={wert}
                  type="button"
                  onClick={() => setForm({ ...form, geschlecht: wert })}
                  className={
                    form.geschlecht === wert
                      ? "rounded border border-emerald-700 bg-emerald-700 px-3 py-1.5 text-sm text-white"
                      : "rounded border border-linie bg-white px-3 py-1.5 text-sm text-neutral-700"
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Geburtsdatum
            <input
              type="date"
              value={form.geburtsdatum}
              onChange={(e) =>
                setForm({ ...form, geburtsdatum: e.target.value })
              }
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Herkunft
            <select
              value={form.herkunft}
              onChange={(e) => setForm({ ...form, herkunft: e.target.value })}
            >
              <option value="">— keine Herkunft —</option>
              {herkuenfte.map((h) => (
                <option key={h.wert} value={h.wert}>
                  {h.wert}
                </option>
              ))}
            </select>
          </label>
        </Abschnitt>

        <Abschnitt titel="Kontakt & Wohnort">
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Wohnort
            <input
              value={form.ort}
              onChange={(e) => setForm({ ...form, ort: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Land
            <input
              value={form.land}
              onChange={(e) => setForm({ ...form, land: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Telefon (privat)
            <input
              value={form.telefon_privat}
              onChange={(e) =>
                setForm({ ...form, telefon_privat: e.target.value })
              }
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            E-Mail (privat)
            <input
              type="email"
              value={form.email_privat}
              onChange={(e) =>
                setForm({ ...form, email_privat: e.target.value })
              }
            />
          </label>
        </Abschnitt>

        <Abschnitt titel="Beschäftigung">
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Funktion/Abteilung
            <input
              placeholder="z. B. Vorarbeiter"
              value={form.funktion}
              onChange={(e) => setForm({ ...form, funktion: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Stundenlohn €
            <input
              type="number"
              step="0.01"
              value={form.stundenlohn}
              onChange={(e) =>
                setForm({ ...form, stundenlohn: e.target.value })
              }
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Abrechnungsart
            <select
              value={form.abrechnungsart}
              onChange={(e) =>
                setForm({
                  ...form,
                  abrechnungsart: e.target.value as Abrechnungsart,
                })
              }
            >
              {Object.entries(ABRECHNUNGSART_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {form.abrechnungsart === "minijob" && (
            <label
              className="flex items-center gap-2 text-xs text-neutral-600"
              title="Nur zur Dokumentation - das Netto rechnet das Lohnprogramm (HSC)"
            >
              <input
                type="checkbox"
                checked={form.minijob_rv_befreit}
                onChange={(e) => setForm({ ...form, minijob_rv_befreit: e.target.checked })}
              />
              von der Rentenversicherungspflicht befreit
            </label>
          )}
          {editingId && springerDarf && (form.bereich || bereiche.standard) !== "VT" && (
            <label
              className="flex items-center gap-2 text-xs text-neutral-600"
              title="Taucht bei den Verkäufern auf und kann im Vertrieb ganz normal eingeplant werden. Lohn bleibt in der Landwirtschaft."
            >
              <input type="checkbox" checked={form.springer} onChange={(e) => setForm({ ...form, springer: e.target.checked })} />
              Springer – darf im Vertrieb eingeplant werden
            </label>
          )}
        </Abschnitt>

        <Abschnitt titel="Zahlung">
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            IBAN
            <input
              value={form.iban}
              onChange={(e) => setForm({ ...form, iban: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            BIC
            <input
              value={form.bic}
              onChange={(e) => setForm({ ...form, bic: e.target.value })}
            />
          </label>
          <label className="col-span-2 flex flex-col gap-0.5 text-xs text-neutral-500">
            Zahlungsempfänger
            <input
              value={form.zahlungsempfaenger}
              onChange={(e) =>
                setForm({ ...form, zahlungsempfaenger: e.target.value })
              }
            />
          </label>
        </Abschnitt>

        <Abschnitt titel="Sozialversicherung">
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Sozialversicherungsnummer
            <input
              value={form.sozialversicherungsnummer}
              onChange={(e) =>
                setForm({
                  ...form,
                  sozialversicherungsnummer: e.target.value,
                })
              }
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Steuer-ID
            <input
              value={form.steuer_id}
              onChange={(e) =>
                setForm({ ...form, steuer_id: e.target.value })
              }
            />
          </label>
        </Abschnitt>

        <div className="flex flex-col gap-1 rounded border border-beere-200 bg-beere-50 p-2">
          <label className="flex items-center gap-2 text-sm font-medium text-beere-800">
            <input
              type="checkbox"
              checked={form.schwarze_liste}
              onChange={(e) =>
                setForm({ ...form, schwarze_liste: e.target.checked })
              }
            />
            Schwarze Liste – nicht mehr erwünscht
          </label>
          {form.schwarze_liste && (
            <input
              placeholder="Grund (wird bei Verknüpfung in der Personalplanung angezeigt)"
              value={form.schwarze_liste_grund}
              onChange={(e) =>
                setForm({ ...form, schwarze_liste_grund: e.target.value })
              }
            />
          )}
        </div>
        <div className="flex gap-2 border-t border-linie pt-3">
          <button
            type="submit"
            className="btn"
            disabled={saving || !!personalNrKonflikt}
          >
            {editingId ? "Speichern" : "Anlegen"}
          </button>
          {(editingId || neuOffen) && (
            <button type="button" className="btn-secondary" onClick={resetForm}>
              Abbrechen
            </button>
          )}
          {error && <span className="text-sm text-beere-600">{error}</span>}
        </div>
      </form>
    );
  }

  // Ebenfalls ausgelagert - wird direkt unter der betroffenen Zeile
  // gerendert (siehe Kommentar bei mitarbeiterFormular oben).
  function statuswechselFormular(statuswechselPerson: Employee) {
    return (
      <div className="flex flex-col gap-3 rounded border border-emerald-300 bg-emerald-50 p-4">
          <h2 className="text-sm font-semibold text-emerald-800">
            Statuswechsel für {statuswechselPerson.name},{" "}
            {statuswechselPerson.vorname} ({statuswechselPerson.personal_nr})
          </h2>
          <p className="text-xs text-neutral-600">
            Legt eine neue, verknüpfte Person mit der Personalnummer „
            {naechsteStatuswechselNr(statuswechselPerson.personal_nr) ?? "—"}" an
            und deaktiviert{" "}
            {statuswechselPerson.personal_nr}. Stunden AB DEM STICHTAG werden
            auf die neue Nummer übertragen (sie unterliegen dann der neuen
            Abrechnungsart), Stunden davor bleiben an{" "}
            {statuswechselPerson.personal_nr} stehen. Vorschüsse und
            Prämien/Boni bleiben unverändert bei {statuswechselPerson.personal_nr} -
            sie hängen an der Auszahlung, nicht am Beschäftigungszeitraum.
            Liegt im zu übertragenden Zeitraum ein per Monatsabschluss
            gesperrter Monat, wird der Statuswechsel verweigert. Firma der
            Saison, Dokumente, Unterkunft, Firmenhandy und Fahrzeug wandern
            mit. Ein vorhandener Erntewirtschafts-Ausweis muss danach für die
            neue Nummer neu gedruckt werden (der QR-Code enthält die
            Personalnummer).
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
              Stichtag (ab wann die neue Nummer gilt)
              <input
                type="date"
                value={statuswechselStichtag}
                onChange={(e) => setStatuswechselStichtag(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
              Neue Abrechnungsart
              <select
                value={statuswechselAbrechnungsart}
                onChange={(e) =>
                  setStatuswechselAbrechnungsart(
                    e.target.value as Abrechnungsart
                  )
                }
              >
                {Object.entries(ABRECHNUNGSART_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn"
              disabled={statuswechselLaufend || !statuswechselStichtag}
              onClick={statuswechselDurchfuehren}
            >
              Statuswechsel durchführen
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={statuswechselAbbrechen}
            >
              Abbrechen
            </button>
            {statuswechselFehler && (
              <span className="text-sm text-beere-600">
                {statuswechselFehler}
              </span>
            )}
          </div>
      </div>
    );
  }

  // Ebenfalls ausgelagert - Dokumente (Neu-)Drucken direkt aus dem
  // Personalstamm, unabhängig von der Anreiseliste (siehe Kommentar bei
  // dokumenteId oben).
  function dokumenteFormular(emp: Employee) {
    return (
      <div className="flex flex-col gap-3 rounded border border-neutral-300 bg-sand p-4">
        <h2 className="text-sm font-semibold text-emerald-800">
          Dokumente für {emp.name}, {emp.vorname} ({emp.personal_nr})
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Vertragsbeginn (für Arbeitsvertrag)
            <input
              type="date"
              value={dokumenteVertragsbeginn}
              onChange={(e) => setDokumenteVertragsbeginn(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-xs text-neutral-500">
            Vertragsende (für Arbeitsvertrag)
            <input
              type="date"
              value={dokumenteVertragsende}
              onChange={(e) => setDokumenteVertragsende(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => dokument("arbeitsvertrag", emp)}
          >
            Arbeitsvertrag
          </button>
          {/* Nur für Personen mit Status SV-Pflichtig (Nutzer-Vorgabe
              2026-08-28) - beim Statuswechsel auf SV-Pflichtig muss ein
              neuer, angepasster Arbeitsvertrag unterschrieben werden. */}
          {emp.abrechnungsart === "sozialversicherungspflichtig" && (
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => dokument("arbeitsvertrag_sv_pflichtig", emp)}
            >
              Arbeitsvertrag (SV-Pflichtig)
            </button>
          )}
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => dokument("werkmietvertrag", emp)}
          >
            Werkmietvertrag
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => dokument("bankverbindung", emp)}
          >
            Bankverbindung
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={dokumenteAbbrechen}
          >
            Schließen
          </button>
        </div>
        {dokumenteFehler && (
          <span className="text-sm text-beere-600">{dokumenteFehler}</span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PersonalTabs />
      <PageHeader icon={Users} titel="Personal" beschreibung="Stammdaten der Mitarbeiter. Löschen ist nicht möglich - Personen werden bei Bedarf deaktiviert, die Historie bleibt erhalten." />
      {error && !editingId && !neuOffen && (
        <p className="rounded border border-beere-300 bg-beere-50 px-3 py-2 text-sm text-beere-800">
          ⚠ {error}
        </p>
      )}

      {canEdit && !editingId && (
        neuOffen ? (
          mitarbeiterFormular()
        ) : (
          <button
            type="button"
            className="btn self-start"
            onClick={() => setNeuOffen(true)}
          >
            + Personal anlegen
          </button>
        )
      )}

      <div className="sticky top-[calc(3.5rem+var(--subtabs-h,2.5rem))] z-30 flex items-center gap-3 bg-sand py-2">
        <input
          placeholder="Suche nach Name oder Personalnummer…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-72"
        />
        <label className="text-sm">
          Herkunft{" "}
          <select
            value={herkunftListenFilter}
            onChange={(e) => setHerkunftListenFilter(e.target.value)}
          >
            <option value="">Alle</option>
            {herkuenfte.map((h) => (
              <option key={h.wert} value={h.wert}>
                {h.wert}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
          inaktive anzeigen
        </label>
      </div>

      {canEdit && (
        <div className="flex flex-col gap-2 rounded border border-linie bg-white p-3">
          <p className="text-sm font-medium">
            Mehrfachauswahl (z.B. für "Alle Deaktivieren" nach einem
            Reimport):
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              value={bulkGruppenFilter}
              onChange={(e) => setBulkGruppenFilter(e.target.value)}
            >
              <option value="">Gruppe wählen…</option>
              {gruppen.map((g) => (
                <option key={g.gruppe_nr} value={g.gruppe_nr}>
                  {g.gruppe_nr} – {g.bezeichnung}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-secondary whitespace-nowrap text-xs"
              onClick={bulkGruppeHinzufuegen}
            >
              Gruppe zur Auswahl hinzufügen
            </button>
            <select
              value={bulkHerkunftFilter}
              onChange={(e) => setBulkHerkunftFilter(e.target.value)}
            >
              <option value="">Herkunft wählen…</option>
              {herkuenfte.map((h) => (
                <option key={h.wert} value={h.wert}>
                  {h.wert}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-secondary whitespace-nowrap text-xs"
              onClick={bulkHerkunftHinzufuegen}
            >
              Herkunft zur Auswahl hinzufügen
            </button>
          </div>
          {bulkAusgewaehlt.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-emerald-800">
                {bulkAusgewaehlt.length} ausgewählt
              </span>
              <button
                type="button"
                className="btn-danger text-xs"
                disabled={bulkLaufend}
                onClick={() => bulkStatusSetzen(false)}
              >
                Alle Deaktivieren
              </button>
              <button
                type="button"
                className="btn-secondary text-xs"
                disabled={bulkLaufend}
                onClick={() => bulkStatusSetzen(true)}
              >
                Alle Reaktivieren
              </button>
              <select
                value={bulkZielGruppe}
                onChange={(e) => setBulkZielGruppe(e.target.value)}
              >
                <option value="">— keine Gruppe —</option>
                {gruppen.map((g) => (
                  <option key={g.gruppe_nr} value={g.gruppe_nr}>
                    {g.gruppe_nr} – {g.bezeichnung}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-secondary text-xs"
                disabled={bulkLaufend}
                onClick={bulkGruppeZuweisen}
              >
                Auswahl zu Gruppe hinzufügen
              </button>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={bulkAuswahlLeeren}
              >
                Auswahl leeren
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <p className="text-neutral-500">Lädt…</p>
      ) : (
        // eigener Scrollbereich: 15 Spalten passen nicht aufs Telefon - ohne
        // ihn wurde die ganze Seite herausgezoomt (Vorschlag #10)
        <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              {canEdit && <th></th>}
              <th>Pers.-Nr.</th>
              <th>Gruppe</th>
              <th>Herkunft</th>
              <th>Name</th>
              <th>Vorname</th>
              <th>Wohnort</th>
              <th>€/Std.</th>
              <th>Abrechnungsart</th>
              <th title="Allererster erfasster Arbeitstag dieser Person - folgt bei einem Statuswechsel (neue Personalnummer) der Vorgänger-Kette zurück, springt also nicht künstlich auf den Wechsel-Stichtag">
                Aktiv seit
              </th>
              <th title="Letzter bekannter Abrechnungszeitpunkt - entweder eine echte 'Jetzt Abrechnen'-Aktion in der App, oder ein manuell nachgetragener historischer Zeitpunkt (siehe Personal → Sozialversicherung → Abschnitts-Historie)">
                Zuletzt abgerechnet am
              </th>
              <th title="15 Wochen = 105 Kalendertage je Kalenderjahr. Summe aller Beschäftigungsabschnitte bei uns (Pausen zählen nicht mit) plus gemeldete Vorbeschäftigung bei anderen deutschen Arbeitgebern.">
                Rest bis 105 Tage
              </th>
              <th title="Das frühere von 15-Wochen-Ende und dem Ende des SV-freien Zeitraums laut Angaben (Personal → Sozialversicherung).">
                Austrittsdatum (empfohlen)
              </th>
              <th>SV-Status</th>
              <th>Führerschein</th>
              {canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map((emp) => {
              const sv = svPruefung[emp.id];
              const fs = fuehrerschein[emp.id];
              return (
              <Fragment key={emp.id}>
              <tr className={emp.aktiv ? "" : "opacity-50"}>
                {canEdit && (
                  <td>
                    <input
                      type="checkbox"
                      checked={bulkAusgewaehlt.includes(emp.id)}
                      onChange={() => bulkToggle(emp.id)}
                    />
                  </td>
                )}
                <td>
                  {emp.personal_nr}
                  {bereiche.mehrere && !bereiche.ansicht && emp.bereich !== "LW" && (
                    <span className="badge-neutral ml-1 text-[10px]" title="Bereich">
                      {bereiche.label(emp.bereich)}
                    </span>
                  )}
                  {emp.springer && emp.bereich !== "VT" && (
                    <span className="badge-neutral ml-1 text-[10px]" title="Springer: darf im Vertrieb eingeplant werden">
                      Springer
                    </span>
                  )}
                </td>
                <td>
                  {emp.gruppe_nr
                    ? `${emp.gruppe_nr} – ${
                        gruppenLabel[emp.gruppe_nr] ?? "?"
                      }`
                    : "—"}
                </td>
                <td>{emp.herkunft ?? "—"}</td>
                <td>
                  {emp.name}
                  {emp.schwarze_liste && (
                    <span
                      className="ml-1 font-bold text-neutral-900"
                      title={`Schwarze Liste${
                        emp.schwarze_liste_grund ? ` – ${emp.schwarze_liste_grund}` : ""
                      }`}
                    >
                      !
                    </span>
                  )}
                </td>
                <td>{emp.vorname}</td>
                <td>{emp.ort}</td>
                <td>{emp.stundenlohn != null ? formatMenge(emp.stundenlohn, 2) : ""}</td>
                <td>{ABRECHNUNGSART_LABELS[emp.abrechnungsart]}</td>
                <td>{formatDatumDE(aktivSeit[emp.id])}</td>
                <td>{formatDatumDE(letzteAbrechnung[emp.id])}</td>
                <td
                  title={sv ? tageAufschluesselung(sv, svAbschnitte) : undefined}
                >
                  {sv ? (
                    <>
                      {sv.rest_bis_105_tage}
                      {(sv.vorbeschaeftigung_deutschland_tage > 0 ||
                        sv.anzahl_abschnitte > 1) && (
                        <span className="ml-1 text-xs text-amber-600">*</span>
                      )}
                    </>
                  ) : (
                    <span className="text-neutral-400">—</span>
                  )}
                </td>
                <td>{sv ? formatDatumDE(sv.austrittsdatum_empfohlen) : "—"}</td>
                <td>
                  {sv ? (
                    sv.kritisch ? (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-beere-600">
                          ⚠ Überschritten
                        </span>
                        {canEdit &&
                          emp.abrechnungsart !== "sozialversicherungspflichtig" &&
                          (() => {
                            const vorschlag = naechsterTagIso(sv.austrittsdatum_empfohlen);
                            return vorschlag ? (
                              <button
                                type="button"
                                className="btn-secondary text-xs"
                                onClick={() =>
                                  statuswechselVorschlagStarten(emp, vorschlag)
                                }
                              >
                                → In SV-pflichtig umwandeln (ab {formatDatumDE(vorschlag)})
                              </button>
                            ) : null;
                          })()}
                      </span>
                    ) : (
                      <span className="text-emerald-700">OK</span>
                    )
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {fs && fs.length > 0 ? (
                    <span className="text-emerald-700">{fs.join(", ")}</span>
                  ) : (
                    "—"
                  )}
                </td>
                {canEdit && (
                  <td>
                    <ZeilenAktionen
                      emp={emp}
                      onBearbeiten={() => startEdit(emp)}
                      onToggleAktiv={() => toggleActive(emp)}
                      onStatuswechsel={() => statuswechselStarten(emp)}
                      onDokumente={() => dokumenteStarten(emp)}
                      onBeschaeftigung={() =>
                        setBeschaeftigungId((prev) => (prev === emp.id ? null : emp.id))
                      }
                      zeigeStatuswechsel={
                        emp.aktiv &&
                        emp.abrechnungsart !== "sozialversicherungspflichtig"
                      }
                    />
                  </td>
                )}
              </tr>
              {editingId === emp.id && (
                <tr>
                  <td colSpan={16}>{mitarbeiterFormular()}</td>
                </tr>
              )}
              {statuswechselId === emp.id && (
                <tr>
                  <td colSpan={16}>{statuswechselFormular(emp)}</td>
                </tr>
              )}
              {dokumenteId === emp.id && (
                <tr>
                  <td colSpan={16}>{dokumenteFormular(emp)}</td>
                </tr>
              )}
              {beschaeftigungId === emp.id && (
                <tr>
                  <td colSpan={16}>
                    <BeschaeftigungsabschnitteHistorie
                      employeeId={emp.id}
                      canEdit={canEdit}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
