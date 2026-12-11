import { darf } from "@/lib/rollen";

// Zulagenkonto - feste Euro-Beträge (Vorschlag #13, Nutzer 2026-12-11):
// eigenes Recht, bewusst getrennt vom Stundenkonto ("darf nicht automatisch
// jeder, der das Stundenkonto bearbeiten kann"). Muss zu
// zulagenkonto_euro_buchen() und der Lese-Policy (Migration 2026-12-11e)
// passen.
export function kannZulagenEuroSehen(profile: Parameters<typeof darf>[0]): boolean {
  return darf(profile, "lohn.zulagen:L", "lohn.uebersicht:L", "controlling:L");
}

export function kannZulagenEuroBuchen(profile: Parameters<typeof darf>[0]): boolean {
  return darf(profile, "lohn.zulagen:S");
}
