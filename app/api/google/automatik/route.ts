// Täglicher Google-Abgleich einrichten (nur Admin):
//   {aktion:"einstellen", aktiv, max}  an/aus + Obergrenze; hinterlegt dabei den
//                                      Hash von CRON_SECRET (der Wert selbst
//                                      verlässt den Server nie)
//   {aktion:"probelauf"}               einmal laufen lassen, Google prüft nur
//                                      (validateOnly), es ändert sich nichts
import { nutzerClient } from "@/lib/googleServer";
import { cronHash, taeglicherAbgleich } from "@/lib/googleAuto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const n = await nutzerClient(request, [], true);
  if (n instanceof Response) return n;
  const body = (await request.json().catch(() => ({}))) as { aktion?: string; aktiv?: unknown; max?: unknown };
  try {
    if (body.aktion === "einstellen") {
      const max = Number.isInteger(body.max) ? Math.min(200, Math.max(1, body.max as number)) : 20;
      const { error } = await n.sb
        .from("google_auto")
        .upsert({ id: 1, aktiv: body.aktiv === true, max_aenderungen: max, schluessel_hash: cronHash(), geaendert_am: new Date().toISOString(), geaendert_von: n.userId });
      if (error) return Response.json({ error: error.message }, { status: 500 });
      return Response.json({ ok: true });
    }
    if (body.aktion === "probelauf") {
      // Hash sicherstellen (falls CRON_SECRET neu gesetzt wurde), an/aus bleibt
      const { data } = await n.sb.from("google_auto").select("aktiv, max_aenderungen").maybeSingle();
      const { error } = await n.sb
        .from("google_auto")
        .upsert({ id: 1, aktiv: data?.aktiv ?? false, max_aenderungen: data?.max_aenderungen ?? 20, schluessel_hash: cronHash() });
      if (error) return Response.json({ error: error.message }, { status: 500 });
      return Response.json(await taeglicherAbgleich({ probelauf: true, ausgeloest: "hand" }));
    }
    return Response.json({ error: "Unbekannte Aktion." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
