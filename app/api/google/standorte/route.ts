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
    // Zuletzt gelesenen Stand je zugeordnetem Stand merken (Aktualität in der
    // Stände-Liste). Klappt nur mit Schreibrecht (RLS) und nach Migration
    // 2026-12-04e - sonst still übersprungen.
    const { data: st } = await n.sb.from("vt_stand").select("id, google_id").not("google_id", "is", null);
    const jeId = new Map(orte.map((l) => [googleStandortId(l.name), l]));
    const zeilen = ((st as { id: number; google_id: string }[] | null) ?? [])
      .filter((x) => jeId.has(x.google_id))
      .map((x) => ({ stand_id: x.id, google_id: x.google_id, ist: googleZuSoll(jeId.get(x.google_id)!, heute), geprueft_am: new Date().toISOString() }));
    if (zeilen.length) await n.sb.from("vt_google_ist").upsert(zeilen, { onConflict: "stand_id" });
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
