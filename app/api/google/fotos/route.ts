// Standbild aus Google (Nutzer 2026-12-05): Fotos des Google-Unternehmens-
// profils eines Stands auflisten (GET) und ein gewähltes Foto als Standbild
// übernehmen (POST). Übernehmen = Kopie in den eigenen Speicher (Bucket
// vertrieb-fotos, Ordner staende/), damit das Bild unabhängig von Google
// bleibt. Recht: Vertriebsplanung schreiben. Nichts läuft automatisch.
//
// Fotos gibt es nur in der älteren Google-Schnittstelle (My Business API
// v4, "media") - gleicher Zugang/Scope wie der Zeiten-Abgleich. Ist sie im
// Google-Cloud-Projekt nicht eingeschaltet, kommt eine klare Meldung.
import { googleAufruf, nutzerClient, zugriffstoken } from "@/lib/googleServer";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const V4 = "https://mybusiness.googleapis.com/v4";
const AM = "https://mybusinessaccountmanagement.googleapis.com/v1";
const MAX_BYTES = 12 * 1024 * 1024;

type MediaItem = {
  name: string;
  mediaFormat?: string;
  googleUrl?: string;
  thumbnailUrl?: string;
  createTime?: string;
  dimensions?: { widthPixels?: number; heightPixels?: number };
  locationAssociation?: { category?: string };
};

const KATEGORIE: Record<string, string> = {
  COVER: "Titelbild",
  PROFILE: "Profilbild",
  LOGO: "Logo",
  EXTERIOR: "Außen",
  INTERIOR: "Innen",
  PRODUCT: "Produkt",
  AT_WORK: "Bei der Arbeit",
  FOOD_AND_DRINK: "Essen & Trinken",
  MENU: "Speisekarte",
  COMMON_AREA: "Gemeinschaftsbereich",
  ROOMS: "Räume",
  TEAMS: "Team",
  ADDITIONAL: "Weitere",
};

function freundlich(e: unknown): string {
  const m = (e as Error).message ?? String(e);
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(m))
    return "Die Foto-Schnittstelle („Google My Business API“) ist im Google-Cloud-Projekt noch nicht eingeschaltet. Bitte in der Google-Cloud-Konsole unter „APIs & Dienste → Bibliothek“ die „Google My Business API“ aktivieren und es nach ein paar Minuten erneut versuchen.";
  return m.slice(0, 400);
}

async function standGoogleId(sb: SupabaseClient, standId: number): Promise<{ id: number; google_id: string; bild_pfad: string | null } | null> {
  const { data } = await sb.from("vt_stand").select("id, google_id, bild_pfad").eq("id", standId).maybeSingle();
  const d = data as { id: number; google_id: string | null; bild_pfad: string | null } | null;
  return d?.google_id ? { id: d.id, google_id: d.google_id, bild_pfad: d.bild_pfad } : null;
}

// Fotos eines Standorts: v4 braucht das Konto im Pfad - alle Konten probieren
async function fotosLesen(token: string, googleId: string): Promise<MediaItem[]> {
  const konten = (await googleAufruf<{ accounts?: { name: string }[] }>(token, `${AM}/accounts?pageSize=20`)).accounts ?? [];
  let letzterFehler: unknown = null;
  for (const k of konten) {
    try {
      const alle: MediaItem[] = [];
      let seite = "";
      do {
        const j = await googleAufruf<{ mediaItems?: MediaItem[]; nextPageToken?: string }>(
          token,
          `${V4}/${k.name}/locations/${encodeURIComponent(googleId)}/media?pageSize=100${seite ? `&pageToken=${encodeURIComponent(seite)}` : ""}`
        );
        alle.push(...(j.mediaItems ?? []));
        seite = j.nextPageToken ?? "";
      } while (seite && alle.length < 300);
      return alle.filter((m) => (m.mediaFormat ?? "PHOTO") === "PHOTO" && m.googleUrl);
    } catch (e) {
      // Standort gehört zu einem anderen Konto -> nächstes probieren; abgeschaltete API sofort melden
      if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test((e as Error).message)) throw e;
      letzterFehler = e;
    }
  }
  if (letzterFehler) throw letzterFehler;
  return [];
}

export async function GET(request: Request) {
  const n = await nutzerClient(request, ["vertrieb.planung:S"]);
  if (n instanceof Response) return n;
  const standId = Number(new URL(request.url).searchParams.get("stand"));
  if (!Number.isInteger(standId) || standId <= 0) return Response.json({ error: "Stand fehlt." }, { status: 400 });
  const st = await standGoogleId(n.sb, standId);
  if (!st) return Response.json({ error: "Dieser Stand ist keinem Google-Standort zugeordnet (Vertrieb → Google)." }, { status: 404 });
  try {
    const token = await zugriffstoken(n.sb);
    const fotos = await fotosLesen(token, st.google_id);
    return Response.json({
      fotos: fotos
        .map((m) => ({
          name: m.name,
          kategorie: KATEGORIE[m.locationAssociation?.category ?? ""] ?? null,
          vorschau: m.thumbnailUrl ?? m.googleUrl!,
          erstellt: m.createTime ?? null,
          breite: m.dimensions?.widthPixels ?? null,
          hoehe: m.dimensions?.heightPixels ?? null,
        }))
        // Titelbild zuerst, dann neueste
        .sort((a, b) => Number(b.kategorie === "Titelbild") - Number(a.kategorie === "Titelbild") || (b.erstellt ?? "").localeCompare(a.erstellt ?? "")),
    });
  } catch (e) {
    return Response.json({ error: freundlich(e) }, { status: 502 });
  }
}

// Nur Bilder von Google-Servern laden (kein Abruf beliebiger Adressen)
function googleBildUrl(u: string): URL | null {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:") return null;
    if (!/(^|\.)googleusercontent\.com$|(^|\.)ggpht\.com$/.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const n = await nutzerClient(request, ["vertrieb.planung:S"]);
  if (n instanceof Response) return n;
  const body = (await request.json().catch(() => null)) as { stand_id?: unknown; media_name?: unknown } | null;
  const standId = Number(body?.stand_id);
  const mediaName = typeof body?.media_name === "string" ? body.media_name : "";
  if (!Number.isInteger(standId) || standId <= 0) return Response.json({ error: "Stand fehlt." }, { status: 400 });
  const m = mediaName.match(/^accounts\/[0-9]+\/locations\/([0-9]+)\/media\/[A-Za-z0-9_-]+$/);
  if (!m) return Response.json({ error: "Ungültiges Foto." }, { status: 400 });
  const st = await standGoogleId(n.sb, standId);
  if (!st) return Response.json({ error: "Dieser Stand ist keinem Google-Standort zugeordnet." }, { status: 404 });
  if (m[1] !== st.google_id) return Response.json({ error: "Das Foto gehört nicht zu diesem Stand." }, { status: 400 });
  try {
    const token = await zugriffstoken(n.sb);
    const item = await googleAufruf<MediaItem>(token, `${V4}/${mediaName}`);
    const url = item.googleUrl ? googleBildUrl(item.googleUrl) : null;
    if (!url) return Response.json({ error: "Google liefert für dieses Foto keine Bildadresse." }, { status: 502 });
    // nicht unnötig groß: Google-Bildserver verkleinert auf Wunsch (=w1600)
    const klein = new URL(url.toString().replace(/=[a-z0-9-]+$/i, "") + "=w1600-h1600");
    let res = await fetch(klein, { redirect: "follow" });
    if (!res.ok) res = await fetch(url, { redirect: "follow" });
    const typ = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    const endung = typ === "image/png" ? "png" : typ === "image/webp" ? "webp" : typ === "image/jpeg" ? "jpg" : null;
    if (!res.ok || !endung) return Response.json({ error: `Foto konnte nicht geladen werden (${res.status} ${typ || "?"}).` }, { status: 502 });
    const daten = new Uint8Array(await res.arrayBuffer());
    if (daten.byteLength > MAX_BYTES) return Response.json({ error: "Foto zu groß." }, { status: 413 });
    return Response.json(await standbildSpeichern(n.sb, st, daten, typ, endung, "google", mediaName));
  } catch (e) {
    return Response.json({ error: freundlich(e) }, { status: 502 });
  }
}

async function standbildSpeichern(
  sb: SupabaseClient,
  st: { id: number; bild_pfad: string | null },
  daten: Uint8Array,
  typ: string,
  endung: string,
  quelle: "google",
  googleName: string
) {
  const pfad = `staende/${st.id}/${Date.now()}.${endung}`;
  const up = await sb.storage.from("vertrieb-fotos").upload(pfad, daten, { contentType: typ, upsert: false });
  if (up.error) throw new Error(`Speichern fehlgeschlagen: ${up.error.message}`);
  const { error } = await sb
    .from("vt_stand")
    .update({ bild_pfad: pfad, bild_quelle: quelle, bild_google_name: googleName, bild_am: new Date().toISOString() })
    .eq("id", st.id);
  if (error) {
    await sb.storage.from("vertrieb-fotos").remove([pfad]);
    throw new Error(error.message);
  }
  if (st.bild_pfad && st.bild_pfad !== pfad) await sb.storage.from("vertrieb-fotos").remove([st.bild_pfad]);
  return { ok: true, bild_pfad: pfad };
}
