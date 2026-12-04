// Täglicher automatischer Google-Abgleich - aufgerufen von Vercel Cron
// (vercel.json). Vercel schickt "Authorization: Bearer <CRON_SECRET>"; ohne
// passenden Wert passiert nichts.
import { timingSafeEqual } from "crypto";
import { cronGeheimnis, taeglicherAbgleich } from "@/lib/googleAuto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function berechtigt(request: Request): boolean {
  try {
    const soll = Buffer.from(`Bearer ${cronGeheimnis()}`);
    const ist = Buffer.from(request.headers.get("authorization") ?? "");
    return ist.length === soll.length && timingSafeEqual(ist, soll);
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  if (!berechtigt(request)) return Response.json({ error: "Nicht berechtigt." }, { status: 401 });
  try {
    const r = await taeglicherAbgleich({ probelauf: false, ausgeloest: "zeitplan" });
    return Response.json(r);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
