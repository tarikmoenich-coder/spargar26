// Straßenroute für eine Tour (Vertrieb Paket 5, docs/vertrieb-anregungen-plan.md):
// fragt den eigenen OSRM-Server auf dem Hetzner-Server (tools/osrm) ab.
// Nur diese Route kennt Adresse und Schlüssel (Server-Umgebungsvariablen
// OSRM_URL / OSRM_TOKEN, nie NEXT_PUBLIC_). Ist OSRM nicht eingerichtet oder
// nicht erreichbar, antwortet sie 503 - die Seiten zeichnen dann Luftlinie.

import { apiRechtPruefen } from "@/lib/apiAuth";

const OSRM_URL = process.env.OSRM_URL;
const OSRM_TOKEN = process.env.OSRM_TOKEN;
const MAX_PUNKTE = 30;

export interface StrassenrouteAntwort {
  coords: [number, number][]; // [lng, lat]
  meter: number;
  sekunden: number;
  abschnitte: { meter: number; sekunden: number }[]; // je Abschnitt zwischen zwei Punkten
}

// kleiner Zwischenspeicher je Server-Instanz (gleiche Tour = gleiche Punkte)
const cache = new Map<string, StrassenrouteAntwort>();

export async function POST(request: Request) {
  const verweigert = await apiRechtPruefen(request, ["vertrieb.planung:L", "vertrieb.planung:S", "vertrieb.huetten:L"]);
  if (verweigert) return verweigert;
  if (!OSRM_URL || !OSRM_TOKEN) return Response.json({ error: "Routenserver nicht eingerichtet." }, { status: 503 });

  let punkte: unknown;
  try {
    punkte = ((await request.json()) as { punkte?: unknown }).punkte;
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  const ok =
    Array.isArray(punkte) &&
    punkte.length >= 2 &&
    punkte.length <= MAX_PUNKTE &&
    punkte.every(
      (p) =>
        Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
    );
  if (!ok) return Response.json({ error: "Ungültige Punkte." }, { status: 400 });
  const pfad = (punkte as [number, number][]).map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(";");
  const vorhanden = cache.get(pfad);
  if (vorhanden) return Response.json(vorhanden);

  try {
    const res = await fetch(`${OSRM_URL.replace(/\/$/, "")}/route/v1/driving/${pfad}?overview=full&geometries=geojson`, {
      headers: { "X-Route-Token": OSRM_TOKEN },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const j = (await res.json()) as {
      code?: string;
      routes?: { geometry: { coordinates: [number, number][] }; distance: number; duration: number; legs: { distance: number; duration: number }[] }[];
    };
    const r = j.routes?.[0];
    if (!res.ok || j.code !== "Ok" || !r) return Response.json({ error: `Routenserver: ${j.code ?? res.status}` }, { status: 502 });
    const antwort: StrassenrouteAntwort = {
      coords: r.geometry.coordinates,
      meter: r.distance,
      sekunden: r.duration,
      abschnitte: r.legs.map((l) => ({ meter: l.distance, sekunden: l.duration })),
    };
    if (cache.size > 500) cache.clear();
    cache.set(pfad, antwort);
    return Response.json(antwort);
  } catch {
    return Response.json({ error: "Routenserver nicht erreichbar." }, { status: 503 });
  }
}
