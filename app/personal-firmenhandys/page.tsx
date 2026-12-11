"use client";

// Firmenhandy-Nummernpool (Nutzer-Vorgabe 2026-09-17): ~200 Rufnummern,
// davon ~50 teils private Smartphones der Mitarbeiter, deren Nutzer sich in
// der Saison mehrmals ändert. Wird per CardDAV automatisch in ein selbst
// gehostetes Nextcloud-Adressbuch gespiegelt (app/api/firmenhandy-sync) -
// bewusst nicht über Google (Absprache im Chat). Schlank gehalten: nur
// Nummer + aktueller Inhaber, keine Historie/Geräte-Details.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Smartphone } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/apiFetch";
import { ladeAlleMitFehler } from "@/lib/ladeAlle";
import { useProfile } from "@/lib/useProfile";
import PageHeader from "@/components/PageHeader";
import PersonalTabs from "@/components/PersonalTabs";
import type { Firmenhandy } from "@/lib/types";

import { darf } from "@/lib/rollen";
import { sucheNormal } from "@/lib/suche";
type EmpOpt = {
  id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  funktion: string | null;
  aktiv?: boolean;
};

function anzeigeName(m: EmpOpt | undefined): string | null {
  return m ? `${m.name}, ${m.vorname}${m.aktiv === false ? " (inaktiv)" : ""}` : null;
}

// Effektiver Inhaber-Name: aus dem Spargar-Personalstamm (employee_id) oder,
// für Personen ohne Personalstammdatensatz (z.B. Festangestellte,
// Nutzer-Vorgabe 2026-09-18), der manuell eingetragene inhaber_name.
function inhaberAnzeige(
  f: Firmenhandy,
  mitarbeiterMap: Map<string, EmpOpt>,
  standNamen: Map<number, string>
): string | null {
  // Stand-Handy: kein persönlicher Inhaber (Nutzer 2026-12-11, Vorschlag #21)
  if (f.stand_id != null) return `Stand ${standNamen.get(f.stand_id) ?? f.stand_id}`;
  if (f.employee_id) return anzeigeName(mitarbeiterMap.get(f.employee_id));
  return f.inhaber_name;
}

// Inhaber-Zuweisung direkt in der Liste - freie Suche nach Name/Personalnr.
// wie FahrerZelle bei den Fahrzeug-Stammdaten, plus manuelle Namenseingabe
// für Personen ohne Spargar-Personalstammdatensatz.
function InhaberZelle({
  firmenhandy,
  mitarbeiter,
  mitarbeiterMap,
  canEdit,
  onGesetzt,
}: {
  firmenhandy: Firmenhandy;
  mitarbeiter: EmpOpt[];
  mitarbeiterMap: Map<string, EmpOpt>;
  canEdit: boolean;
  onGesetzt: () => void;
}) {
  const [offen, setOffen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [speichert, setSpeichert] = useState(false);

  // Inaktive Inhaber stehen nicht in der Auswahlliste, aber in der Map
  const aktuell = mitarbeiterMap.get(firmenhandy.employee_id ?? "");

  const treffer = useMemo(() => {
    const q = sucheNormal(suche);
    const liste = q
      ? mitarbeiter.filter(
          (m) =>
            sucheNormal(`${m.name} ${m.vorname}`).includes(q) ||
            sucheNormal(`${m.vorname} ${m.name}`).includes(q) ||
            sucheNormal(m.personal_nr ?? "").includes(q)
        )
      : mitarbeiter;
    return liste.slice(0, 8);
  }, [suche, mitarbeiter]);

  async function speichere(patch: { employee_id: string | null; inhaber_name: string | null }) {
    setSpeichert(true);
    const { error } = await getSupabaseClient()
      .from("firmenhandy")
      .update({ ...patch, sync_status: "ausstehend" })
      .eq("id", firmenhandy.id);
    setSpeichert(false);
    if (error) {
      setFehler(error.message);
      return;
    }
    setFehler(null);
    setOffen(false);
    setSuche("");
    onGesetzt();
  }

  function uebernehmenAlsText() {
    const name = suche.trim();
    if (!name) return;
    speichere({ employee_id: null, inhaber_name: name });
  }

  if (!canEdit) {
    return <>{anzeigeName(aktuell) ?? firmenhandy.inhaber_name ?? "—"}</>;
  }

  if (!offen) {
    const angezeigt = anzeigeName(aktuell) ?? firmenhandy.inhaber_name;
    return (
      <button
        type="button"
        className="text-left hover:underline"
        onClick={() => setOffen(true)}
      >
        {angezeigt ? (
          <>
            {angezeigt}
            {!aktuell && firmenhandy.inhaber_name && (
              <span
                className="ml-1 text-xs text-amber-700"
                title="Manuell eingetragen, nicht im Spargar-Personalstamm"
              >
                (manuell)
              </span>
            )}
          </>
        ) : (
          <span className="text-emerald-700">+ Inhaber</span>
        )}
      </button>
    );
  }

  return (
    <div className="flex min-w-[15rem] flex-col gap-1">
      <input
        autoFocus
        className="w-full text-sm"
        placeholder="Name oder Personalnr. suchen …"
        value={suche}
        onChange={(e) => setSuche(e.target.value)}
      />
      <div className="max-h-44 overflow-auto rounded border border-linie bg-white">
        {treffer.map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={speichert}
            className="block w-full px-2 py-1 text-left text-sm hover:bg-sand disabled:opacity-50"
            onClick={() => speichere({ employee_id: m.id, inhaber_name: null })}
          >
            {m.name}, {m.vorname}{" "}
            <span className="text-neutral-400">
              ({m.personal_nr}
              {m.aktiv === false ? " · inaktiv" : ""})
            </span>
          </button>
        ))}
        {treffer.length === 0 && (
          <p className="px-2 py-1 text-sm text-neutral-400">nichts gefunden</p>
        )}
      </div>
      {suche.trim() !== "" && (
        <button
          type="button"
          className="text-left text-xs text-emerald-700 hover:underline"
          disabled={speichert}
          onClick={uebernehmenAlsText}
        >
          → „{suche.trim()}" als Namen übernehmen (nicht im Spargar-Personalstamm,
          z. B. Festangestellte)
        </button>
      )}
      <div className="flex gap-3 text-xs">
        {(firmenhandy.employee_id || firmenhandy.inhaber_name) && (
          <button
            type="button"
            className="text-beere-600"
            disabled={speichert}
            onClick={() => speichere({ employee_id: null, inhaber_name: null })}
          >
            Inhaber entfernen
          </button>
        )}
        <button
          type="button"
          className="text-neutral-500"
          onClick={() => {
            setOffen(false);
            setSuche("");
          }}
        >
          Abbrechen
        </button>
      </div>
      {fehler && <p className="text-xs text-beere-600">⚠ {fehler}</p>}
    </div>
  );
}

function syncBadge(status: Firmenhandy["sync_status"]) {
  if (status === "ok") return <span className="badge badge-ok">✓ synchron</span>;
  if (status === "fehler") return <span className="badge badge-danger">⚠ Fehler</span>;
  return <span className="badge badge-neutral">ausstehend</span>;
}

export default function FirmenhandyPage() {
  const { profile } = useProfile();
  const canEdit = darf(profile, "personal.handys:S");

  const [firmenhandys, setFirmenhandys] = useState<Firmenhandy[]>([]);
  const [mitarbeiter, setMitarbeiter] = useState<EmpOpt[]>([]);
  // Vertrieb Paket 4: Stand, an dem ein Firmenhandy liegt (Zuordnung in Vertrieb → Stände)
  const [standNamen, setStandNamen] = useState<Map<number, string>>(new Map());
  // Inhaber, die inzwischen inaktiv sind (Saisonende) - nur zur Anzeige und
  // für den Sync, damit der Kontaktname nicht gelöscht wird.
  const [inaktiveInhaber, setInaktiveInhaber] = useState<EmpOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [neueNummer, setNeueNummer] = useState("");
  const [anlegen, setAnlegen] = useState(false);
  const [syncLaeuft, setSyncLaeuft] = useState(false);
  const [syncHinweis, setSyncHinweis] = useState<string | null>(null);
  // Einklappbar wie "Sätze verwalten" bei Prämien Zuckermais - wird nur
  // selten gebraucht (einmal pro Handy), soll die Liste nicht überladen.
  const [anleitungOffen, setAnleitungOffen] = useState(false);

  const laden = useCallback(async () => {
    setLoading(true);
    const supabase = getSupabaseClient();
    const [f, m, vt, st] = await Promise.all([
      supabase.from("firmenhandy").select("*").order("nummer"),
      ladeAlleMitFehler<EmpOpt>((von, bis) =>
        supabase
          .from("employees")
          .select("id, personal_nr, name, vorname, funktion, aktiv")
          .eq("aktiv", true)
          .order("name")
          .order("id")
          .range(von, bis)
      ),
      // Verkäufer sind außerhalb der Saison inaktiv, bekommen aber trotzdem
      // ein Handy (Vorschlag #21) - deshalb auch inaktive aus dem Vertrieb.
      // Ohne Vertriebsrechte liefert das nichts.
      ladeAlleMitFehler<EmpOpt>((von, bis) =>
        supabase
          .from("employees")
          .select("id, personal_nr, name, vorname, funktion, aktiv")
          .eq("aktiv", false)
          .eq("bereich", "VT")
          .order("name")
          .order("id")
          .range(von, bis)
      ),
      supabase.from("vt_stand").select("id, nummer, name"),
    ]);
    if (f.error || m.error) {
      setFehler(`Laden fehlgeschlagen: ${(f.error ?? m.error)!.message}`);
    }
    const handys = (f.data as Firmenhandy[]) ?? [];
    // ohne Vertriebsrechte bleibt die Liste leer - dann steht nur "Stand" ohne Namen da
    setStandNamen(new Map(((st.data as { id: number; nummer: number; name: string }[] | null) ?? []).map((x) => [x.id, x.name])));
    const aktive = (m.data as EmpOpt[]) ?? [];
    setFirmenhandys(handys);
    // aktive zuerst, inaktive Verkäufer dahinter
    setMitarbeiter([...aktive, ...((vt.data as EmpOpt[]) ?? [])]);
    const aktivIds = new Set(aktive.map((x) => x.id));
    const fehlend = Array.from(
      new Set(
        handys
          .map((h) => h.employee_id)
          .filter((id): id is string => !!id && !aktivIds.has(id))
      )
    );
    if (fehlend.length > 0) {
      const { data: inaktiv } = await supabase
        .from("employees")
        .select("id, personal_nr, name, vorname, funktion, aktiv")
        .in("id", fehlend);
      setInaktiveInhaber((inaktiv as EmpOpt[]) ?? []);
    } else {
      setInaktiveInhaber([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    laden();
  }, [laden]);

  const mitarbeiterMap = useMemo(
    () => new Map([...inaktiveInhaber, ...mitarbeiter].map((m) => [m.id, m])),
    [mitarbeiter, inaktiveInhaber]
  );

  const gefiltert = useMemo(() => {
    const q = sucheNormal(suche);
    if (!q) return firmenhandys;
    return firmenhandys.filter((f) => {
      const inhaber = inhaberAnzeige(f, mitarbeiterMap, standNamen);
      return (
        sucheNormal(f.nummer).includes(q) ||
        sucheNormal(inhaber ?? "").includes(q) ||
        sucheNormal(f.notiz ?? "").includes(q)
      );
    });
  }, [firmenhandys, suche, mitarbeiterMap, standNamen]);

  async function anlegenSpeichern() {
    const nummer = neueNummer.trim();
    if (!nummer) return;
    setAnlegen(true);
    setFehler(null);
    const { error } = await getSupabaseClient()
      .from("firmenhandy")
      .insert({ nummer });
    setAnlegen(false);
    if (error) {
      setFehler(
        error.code === "23505" ? "Diese Nummer ist schon erfasst." : error.message
      );
      return;
    }
    setNeueNummer("");
    laden();
  }

  async function loeschen(f: Firmenhandy) {
    if (!window.confirm(`Nummer ${f.nummer} wirklich aus dem Pool entfernen?`))
      return;
    const { error } = await getSupabaseClient()
      .from("firmenhandy")
      .delete()
      .eq("id", f.id);
    if (error) {
      setFehler(error.message);
      return;
    }
    laden();
  }

  // Ein oder mehrere Einträge per CardDAV synchronisieren (app/api/
  // firmenhandy-sync) und das Ergebnis in Supabase zurückschreiben.
  async function synchronisieren(ziel: Firmenhandy[]) {
    if (ziel.length === 0) return;
    setSyncLaeuft(true);
    setSyncHinweis(null);
    setFehler(null);
    try {
      const res = await apiFetch("/api/firmenhandy-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eintraege: ziel.map((f) => ({
            nummer: f.nummer,
            // ohne "(inaktiv)"-Zusatz - der Kontaktname bleibt der Name
            // Stand-Handy: immer der Standname, nie eine Person (Vorschlag #21)
            name:
              f.stand_id != null
                ? `Stand ${standNamen.get(f.stand_id) ?? f.stand_id}`
                : f.employee_id
                  ? (() => {
                      const m = mitarbeiterMap.get(f.employee_id);
                      return m ? `${m.name}, ${m.vorname}` : null;
                    })()
                  : f.inhaber_name,
            funktion:
              f.stand_id != null
                ? "Verkaufsstand"
                : f.employee_id
                  ? mitarbeiterMap.get(f.employee_id)?.funktion ?? null
                  : null,
          })),
        }),
      });
      const daten = await res.json();
      if (!res.ok) {
        setFehler(daten?.error ?? "Sync fehlgeschlagen.");
        return;
      }
      const ergebnisse = daten.ergebnisse as {
        nummer: string;
        ok: boolean;
        fehler?: string;
      }[];
      const supabase = getSupabaseClient();
      const jetzt = new Date().toISOString();
      await Promise.all(
        ergebnisse.map((e) => {
          const f = ziel.find((z) => z.nummer === e.nummer);
          if (!f) return null;
          return supabase
            .from("firmenhandy")
            .update({
              sync_status: e.ok ? "ok" : "fehler",
              sync_am: jetzt,
              sync_fehler: e.ok ? null : e.fehler ?? "unbekannter Fehler",
            })
            .eq("id", f.id);
        })
      );
      const fehlgeschlagen = ergebnisse.filter((e) => !e.ok).length;
      setSyncHinweis(
        fehlgeschlagen === 0
          ? `${ergebnisse.length} Nummer(n) synchronisiert.`
          : `${ergebnisse.length - fehlgeschlagen} synchronisiert, ${fehlgeschlagen} fehlgeschlagen.`
      );
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Sync fehlgeschlagen.");
    } finally {
      setSyncLaeuft(false);
    }
  }

  const ausstehendAnzahl = firmenhandys.filter(
    (f) => f.sync_status !== "ok"
  ).length;

  return (
    <div className="flex flex-col gap-4">
      <PersonalTabs />
      <PageHeader
        icon={Smartphone}
        titel="Firmenhandys"
        beschreibung="Rufnummernpool mit aktuellem Inhaber. Wird automatisch per CardDAV in das Nextcloud-Adressbuch 'Firmenhandys' synchronisiert, damit die Firmenhandys der Mitarbeiter (DAVx5) immer den aktuellen Namen zur Nummer zeigen."
      />

      {fehler && (
        <p className="rounded border border-beere-300 bg-beere-50 px-3 py-2 text-sm text-beere-800">
          ⚠ {fehler}
        </p>
      )}

      <div className="rounded border border-linie bg-white">
        <button
          type="button"
          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-semibold text-emerald-800"
          onClick={() => setAnleitungOffen((v) => !v)}
        >
          Einrichtung auf dem Handy (einmalig, ca. 2–3 Minuten)
          <span className="text-neutral-400">{anleitungOffen ? "▲" : "▼"}</span>
        </button>
        {anleitungOffen && (
          <div className="flex flex-col gap-3 border-t border-linie px-3 py-3 text-sm text-neutral-700">
            <p>
              Die App <strong>DAVx⁵</strong> holt sich die aktuellen
              Namen/Nummern automatisch auf das Handy - in ein eigenes,
              zusätzliches Adressbuch, ohne die privaten Kontakte der Person
              zu berühren.
            </p>
            <div>
              <p className="font-medium">1. DAVx⁵ installieren - zwei Wege, jede Person entscheidet selbst</p>
              <ul className="ml-4 list-disc text-neutral-600">
                <li className="mb-1">
                  <strong>
                    <a
                      href="https://play.google.com/store/apps/details?id=at.bitfire.davdroid"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-700 underline"
                    >
                      Google Play Store
                    </a>
                  </strong>{" "}
                  - kostet ca. 4 € einmalig, dafür der unkompliziertere,
                  langfristig sicherere Weg (unabhängig von Googles ab
                  2026/2027 geplanter „Android Developer Verification", die
                  Installationen außerhalb des Play Stores erschweren könnte).
                </li>
                <li>
                  <strong>
                    <a
                      href="https://f-droid.org/packages/at.bitfire.davdroid/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-700 underline"
                    >
                      F-Droid
                    </a>
                  </strong>{" "}
                  - kostenlos, dafür muss zuerst einmalig die F-Droid-App
                  installiert werden (Android fragt dabei nach Erlaubnis für
                  „Installation aus unbekannten Quellen" - normal, da F-Droid
                  nicht im Play Store ist). Ob dieser Weg ab 2026/2027 weiter
                  ohne Zusatzschritte funktioniert, ist noch offen.
                </li>
              </ul>
            </div>
            <div>
              <p className="font-medium">2. Konto hinzufügen</p>
              <p className="text-neutral-600">
                DAVx⁵ öffnen → „+" → „Anmelden mit URL und Benutzername":
              </p>
              <table className="mt-1">
                <tbody>
                  <tr>
                    <td className="pr-3 text-neutral-500">Basis-URL</td>
                    <td className="font-mono">
                      https://kontakte.spargelhof-moenich.de
                    </td>
                  </tr>
                  <tr>
                    <td className="pr-3 text-neutral-500">Benutzername</td>
                    <td className="font-mono">
                      firmenkontakte@spargelhof-moenich.de
                    </td>
                  </tr>
                  <tr>
                    <td className="pr-3 text-neutral-500">Passwort</td>
                    <td>vom Admin erfragen (App-Passwort)</td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-1 text-neutral-600">
                Bei „Kontaktgruppen-Methode" die Option{" "}
                <strong>„Als Kategorien"</strong> wählen.
              </p>
            </div>
            <div>
              <p className="font-medium">3. Nur das richtige Adressbuch aktivieren</p>
              <p className="text-neutral-600">
                DAVx⁵ zeigt jetzt mehrere Adressbücher - nur bei{" "}
                <strong>„Firmenhandys"</strong> den Haken setzen, die anderen
                abwählen.
              </p>
            </div>
            <div>
              <p className="font-medium">4. Fertig</p>
              <p className="text-neutral-600">
                Nach kurzer Zeit (oder in DAVx⁵ manuell antippen → „Jetzt
                synchronisieren") erscheinen die Firmenhandy-Kontakte in der
                normalen Telefon-/Kontakte-App, als eigene Gruppe.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Suche: Nummer, Inhaber, Notiz …"
          className="w-64 text-sm"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
        />
        <span className="text-xs text-neutral-500">
          {gefiltert.length} von {firmenhandys.length}
        </span>
        <button
          type="button"
          className="btn-secondary text-xs"
          disabled={syncLaeuft || firmenhandys.length === 0}
          onClick={() => synchronisieren(firmenhandys)}
        >
          {syncLaeuft
            ? "Synchronisiert…"
            : `Alle synchronisieren${ausstehendAnzahl > 0 ? ` (${ausstehendAnzahl} ausstehend)` : ""}`}
        </button>
        {syncHinweis && (
          <span className="text-xs text-neutral-500">{syncHinweis}</span>
        )}
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-linie bg-white p-3">
          <label className="text-sm">
            Neue Nummer
            <input
              className="mt-1 block w-48"
              placeholder="z. B. 0151 12345678"
              value={neueNummer}
              onChange={(e) => setNeueNummer(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn text-sm"
            disabled={anlegen || !neueNummer.trim()}
            onClick={anlegenSpeichern}
          >
            + Hinzufügen
          </button>
        </div>
      )}

      {loading ? (
        <p className="p-4 text-sm text-neutral-500">Lädt …</p>
      ) : (
        <div className="overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Inhaber</th>
                <th>Notiz</th>
                <th>Sync-Status</th>
                <th>zuletzt synchronisiert</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {gefiltert.map((f) => (
                <tr key={f.id} className={f.aktiv ? "" : "opacity-50"}>
                  <td className="font-medium">
                    {f.nummer}
                  </td>
                  <td className="align-top">
                    {f.stand_id != null ? (
                      <span className="text-neutral-700" title="Stand-Handy: kein persönlicher Inhaber. Zuordnung unter Vertrieb → Stände.">
                        Stand {standNamen.get(f.stand_id) ?? f.stand_id}
                      </span>
                    ) : (
                    <InhaberZelle
                      firmenhandy={f}
                      mitarbeiter={mitarbeiter}
                      mitarbeiterMap={mitarbeiterMap}
                      canEdit={canEdit}
                      onGesetzt={laden}
                    />
                    )}
                  </td>
                  <td className="text-sm text-neutral-500">{f.notiz ?? "—"}</td>
                  <td>
                    {syncBadge(f.sync_status)}
                    {f.sync_status === "fehler" && f.sync_fehler && (
                      <span
                        className="ml-1 text-xs text-beere-600"
                        title={f.sync_fehler}
                      >
                        ⓘ
                      </span>
                    )}
                  </td>
                  <td className="text-sm text-neutral-500">
                    {f.sync_am
                      ? new Date(f.sync_am).toLocaleString("de-DE")
                      : "—"}
                  </td>
                  <td className="whitespace-nowrap">
                    <button
                      type="button"
                      className="btn-secondary text-xs"
                      disabled={syncLaeuft}
                      onClick={() => synchronisieren([f])}
                    >
                      Sync
                    </button>{" "}
                    {canEdit && (
                      <button
                        type="button"
                        className="btn-secondary text-xs"
                        onClick={() => loeschen(f)}
                      >
                        Löschen
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {gefiltert.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-neutral-500">
                    {firmenhandys.length === 0
                      ? "Noch keine Nummern erfasst."
                      : "Keine Nummer entspricht der Suche."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
