// Google-Abgleich: Zugang speichern (nach der Anmeldung) oder trennen. Nur Admin.
import { entschluesseln, nutzerClient, verschluesseln } from "@/lib/googleServer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const n = await nutzerClient(request, [], true);
  if (n instanceof Response) return n;
  const { blob } = (await request.json().catch(() => ({}))) as { blob?: string };
  const z = blob ? entschluesseln<{ rt: string; konto: string | null; u: string; exp: number }>(blob) : null;
  if (!z || z.exp < Date.now()) return Response.json({ error: "Anmeldung abgelaufen - bitte neu verbinden." }, { status: 400 });
  if (z.u !== n.userId) return Response.json({ error: "Die Anmeldung wurde von einem anderen Nutzer gestartet." }, { status: 403 });
  const { error } = await n.sb
    .from("google_zugang")
    .upsert({ id: 1, token_verschluesselt: verschluesseln({ rt: z.rt }), konto: z.konto, verbunden_am: new Date().toISOString(), verbunden_von: n.userId });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true, konto: z.konto });
}

export async function DELETE(request: Request) {
  const n = await nutzerClient(request, [], true);
  if (n instanceof Response) return n;
  const { data } = await n.sb.from("google_zugang").select("token_verschluesselt").maybeSingle();
  const z = data ? entschluesseln<{ rt: string }>(data.token_verschluesselt) : null;
  // Bei Google widerrufen (Fehler egal - gelöscht wird trotzdem)
  if (z?.rt) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(z.rt)}`, { method: "POST" }).catch(() => null);
  const { error } = await n.sb.from("google_zugang").delete().eq("id", 1);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}
