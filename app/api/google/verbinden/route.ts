// Google-Abgleich: Anmeldung bei Google starten (nur Admin). Gibt die
// Google-Anmeldeadresse mit signiertem state zurück; der Browser öffnet sie.
import { anmeldeUrl, nutzerClient, stateErzeugen } from "@/lib/googleServer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const n = await nutzerClient(request, [], true);
  if (n instanceof Response) return n;
  try {
    return Response.json({ url: anmeldeUrl(stateErzeugen(n.userId)) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
