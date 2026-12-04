// Google-Abgleich: Rückkehr von der Google-Anmeldung.
// Prüft den signierten state, tauscht den Code gegen den dauerhaften Zugang und
// gibt ihn NUR VERSCHLÜSSELT (10 Minuten gültig) im #-Teil der Adresse an die
// Seite weiter - der #-Teil wird nicht an Server/Logs übertragen. Gespeichert
// wird er erst über /api/google/zugang mit Admin-Prüfung.
import { codeEinloesen, emailAusIdToken, GOOGLE_SCOPE, statePruefen, verschluesseln } from "@/lib/googleServer";

export const dynamic = "force-dynamic";

function zurueck(request: Request, teil: string) {
  const ziel = new URL("/vertrieb/google", request.url);
  return new Response(null, { status: 303, headers: { Location: `${ziel.toString()}#${teil}`, "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const fehler = q.get("error");
  if (fehler) return zurueck(request, `google_fehler=${encodeURIComponent(fehler)}`);
  const code = q.get("code");
  const state = q.get("state");
  let geprueft: { u: string } | null = null;
  try {
    geprueft = state ? statePruefen(state) : null;
  } catch {
    geprueft = null;
  }
  if (!code || !geprueft) return zurueck(request, "google_fehler=state");
  try {
    const t = await codeEinloesen(code);
    if (!t.refresh_token) return zurueck(request, `google_fehler=${encodeURIComponent(t.error ?? "kein_refresh_token")}`);
    if (!(t.scope ?? "").split(" ").includes(GOOGLE_SCOPE)) return zurueck(request, "google_fehler=bereich_fehlt");
    const blob = verschluesseln({ rt: t.refresh_token, konto: emailAusIdToken(t.id_token), u: geprueft.u, exp: Date.now() + 10 * 60_000 });
    return zurueck(request, `google_zugang=${blob}`);
  } catch {
    return zurueck(request, "google_fehler=austausch");
  }
}
