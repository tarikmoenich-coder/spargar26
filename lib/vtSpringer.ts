// Springer (Migration 2026-12-05b, Nutzer 2026-12-05): Landwirtschafts-
// Mitarbeiter, die im Vertrieb eingeplant werden dürfen - für die Planung
// genau wie Vertriebspersonal. Vertriebsplaner sehen sie nicht über die
// Tabelle employees (Bereichs-Grenze), sondern nur über vt_springer() mit
// den Planungsfeldern. Ohne Migration / ohne Recht: leere Liste.
import type { SupabaseClient } from "@supabase/supabase-js";

export type SpringerPerson = {
  id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  aktiv: boolean;
  fuehrerschein_b: boolean | null;
  geschlecht: "M" | "F" | null;
  bereich: string;
};

export async function springerLaden(sb: SupabaseClient): Promise<SpringerPerson[]> {
  const { data, error } = await sb.rpc("vt_springer");
  return error ? [] : ((data as SpringerPerson[] | null) ?? []);
}

// Vertriebspersonal + Springer (ohne Doppelte, falls jemand beides lesen darf)
export function mitSpringern<T extends { id: string }>(vertrieb: T[], springer: T[]): T[] {
  const da = new Set(vertrieb.map((p) => p.id));
  return [...vertrieb, ...springer.filter((p) => !da.has(p.id))];
}
