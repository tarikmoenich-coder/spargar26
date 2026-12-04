// Google-Abgleich: alle Google-Standorte mit ihren aktuellen Zeiten lesen
// (nur lesen, ändert nichts). Recht: Vertriebsplanung lesen.
import { alleStandorte, heuteBerlin, nutzerClient, zugriffstoken } from "@/lib/googleServer";
import { googleStandortId, googleZuSoll, type GoogleLocation } from "@/lib/googleAbgleich";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const n = await nutzerClient(request, ["vertrieb.planung:L", "vertrieb.planung:S"]);
  if (n instanceof Response) return n;
  try {
    const token = await zugriffstoken(n.sb);
    const orte = await alleStandorte<GoogleLocation>(token);
    const heute = heuteBerlin();
    return Response.json({
      standorte: orte
        .map((l) => ({
          id: googleStandortId(l.name),
          titel: l.title ?? "",
          adresse: [...(l.storefrontAddress?.addressLines ?? []), [l.storefrontAddress?.postalCode, l.storefrontAddress?.locality].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join(", "),
          plz: l.storefrontAddress?.postalCode ?? null,
          ort: l.storefrontAddress?.locality ?? null,
          ist: googleZuSoll(l, heute),
          statusRoh: l.openInfo?.status ?? null,
        }))
        .sort((a, b) => a.titel.localeCompare(b.titel, "de")),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
