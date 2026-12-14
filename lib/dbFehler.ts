// Datenbank-Fehler (PostgREST/Postgres) als deutsche Meldung für die
// Oberfläche (Nutzer-Meldung 2026-12-14: bei doppelt angelegten Personen in
// der Personalplanung kam ein englischer Datenbankfehler).
//
// Bekannte Bedingungen bekommen einen eigenen Text; für alles andere bleibt
// eine allgemeine deutsche Meldung mit Fehlercode, die technische Meldung
// steht nur in der Konsole.

export interface DbFehler {
  code?: string | null;
  message: string;
  details?: string | null;
  hint?: string | null;
}

// Eigene Texte je Constraint/Index-Name.
const BEKANNT: Record<string, string> = {
  personal_kandidaten_personal_nr_aktiv_key:
    "Diese Personalnummer ist schon für eine andere geplante Person reserviert.",
  personal_kandidaten_platzhalter_check:
    "Platzhalter gehen nur im Status „geplant“; ohne Platzhalter sind Personalnummer, Name und Vorname Pflicht.",
  personal_kandidaten_status_check: "Unbekannter Planungsstatus.",
  personal_soll_bereich_soll_anzahl_check: "Das Soll darf nicht negativ sein.",
  personal_soll_bereich_pkey: "Für diese Herkunft und diesen Einsatzbereich gibt es schon ein Soll.",
};

function constraintName(e: DbFehler): string | null {
  const m = /constraint "([^"]+)"/.exec(e.message) ?? /constraint "([^"]+)"/.exec(e.details ?? "");
  return m ? m[1] : null;
}

export function dbFehlerText(e: DbFehler | null | undefined): string {
  if (!e) return "";
  const name = constraintName(e);
  if (name && BEKANNT[name]) return BEKANNT[name];
  const code = e.code ?? "";
  // Eigene Meldungen aus Datenbank-Funktionen (raise exception) sind schon
  // deutsch formuliert.
  if (code === "P0001") return e.message;
  if (code === "23505") return "Diesen Eintrag gibt es schon (doppelt).";
  if (code === "23503") {
    return /still referenced|noch referenziert/i.test(e.message + (e.details ?? ""))
      ? "Der Eintrag wird noch an anderer Stelle verwendet und kann nicht entfernt werden."
      : "Ein verknüpfter Eintrag (z.B. Herkunft, Einsatzbereich oder Person) fehlt.";
  }
  if (code === "23514") return "Ein Wert ist nicht zulässig (Prüfregel der Datenbank).";
  if (code === "23502") return "Ein Pflichtfeld fehlt.";
  if (code === "42501" || /row-level security|permission denied/i.test(e.message)) {
    return "Dafür fehlt dir die Berechtigung.";
  }
  if (/failed to fetch|network/i.test(e.message)) {
    return "Keine Verbindung zum Server – bitte noch einmal versuchen.";
  }
  console.error("Datenbankfehler", e);
  return `Speichern hat nicht geklappt (Fehler ${code || "unbekannt"}).`;
}

export function istDublettenFehler(e: DbFehler | null | undefined, constraint?: string): boolean {
  if (!e || e.code !== "23505") return false;
  return !constraint || constraintName(e) === constraint || e.message.includes(constraint);
}
