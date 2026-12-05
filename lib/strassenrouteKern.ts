// Ohne "use client": auch für reine Rechenfunktionen (lib/halleTafel.ts).
export type LngLat = [number, number];

// Traccar-WKT ("CIRCLE (lat lon, r)" / "POLYGON ((lat lon, lat lon, ...))")
// -> Mittelpunkt als [lng, lat]
export function hofAusArea(area: string | null | undefined): LngLat | null {
  if (!area) return null;
  const z = (area.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (/^\s*CIRCLE/i.test(area)) return z.length >= 2 ? [z[1], z[0]] : null;
  const paare: [number, number][] = [];
  for (let i = 0; i + 1 < z.length; i += 2) paare.push([z[i], z[i + 1]]);
  if (!paare.length) return null;
  const lat = paare.reduce((s, p) => s + p[0], 0) / paare.length;
  const lng = paare.reduce((s, p) => s + p[1], 0) / paare.length;
  return [lng, lat];
}

