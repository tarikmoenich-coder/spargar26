// NUR SERVER (app/api/google/*): Google-Anmeldung und Aufrufe der Google
// Business Profile API für den Google-Abgleich der Stände.
//
// Sicherheit (Nutzer-Vorgabe: Google-Schlüssel nur in der Vercel-Umgebung,
// nie im Chat, auf GitHub oder im Browser):
//  - GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET nur als Server-Umgebungsvariablen.
//  - Der dauerhafte Zugang (refresh token) wird AES-256-GCM-verschlüsselt in
//    google_zugang gespeichert; der Schlüssel wird aus dem Client-Geheimnis
//    abgeleitet (HKDF) und existiert nur auf dem Server.
//  - Der Anmelde-"state" ist signiert und läuft nach 10 Minuten ab.
//  - Alle Datenbankzugriffe laufen mit dem Token des angemeldeten Nutzers
//    (RLS wie in der App), es gibt keinen Supabase-Dienstschlüssel.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/business.manage";
const BI = "https://mybusinessbusinessinformation.googleapis.com/v1";
const AM = "https://mybusinessaccountmanagement.googleapis.com/v1";
export const LESE_MASKE = "name,title,storefrontAddress,regularHours,specialHours,openInfo";

export function redirectUri(): string {
  return process.env.GOOGLE_REDIRECT_URI || "https://lohn.spargelhof-moenich.de/api/google/rueckruf";
}

function geheimnis(): { id: string; secret: string } {
  const id = process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Google-Zugangsdaten fehlen in der Server-Umgebung (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).");
  return { id, secret };
}
function schluessel(zweck: string): Buffer {
  return Buffer.from(hkdfSync("sha256", geheimnis().secret, "spargar-google", zweck, 32));
}

// --- Verschlüsseln -------------------------------------------------------------
export function verschluesseln(daten: object): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", schluessel("token"), iv);
  const inhalt = Buffer.concat([c.update(JSON.stringify(daten), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), inhalt].map((b) => b.toString("base64url")).join(".");
}
export function entschluesseln<T>(text: string): T | null {
  try {
    const [iv, tag, inhalt] = text.split(".").map((t) => Buffer.from(t, "base64url"));
    const d = createDecipheriv("aes-256-gcm", schluessel("token"), iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(inhalt), d.final()]).toString("utf8")) as T;
  } catch {
    return null;
  }
}

// --- signierter state für die Anmeldung ------------------------------------------
export function stateErzeugen(userId: string): string {
  const daten = Buffer.from(JSON.stringify({ u: userId, exp: Date.now() + 10 * 60_000, n: randomBytes(8).toString("hex") })).toString("base64url");
  const sig = createHmac("sha256", schluessel("state")).update(daten).digest("base64url");
  return `${daten}.${sig}`;
}
export function statePruefen(state: string): { u: string } | null {
  const [daten, sig] = state.split(".");
  if (!daten || !sig) return null;
  const soll = createHmac("sha256", schluessel("state")).update(daten).digest();
  const ist = Buffer.from(sig, "base64url");
  if (ist.length !== soll.length || !timingSafeEqual(ist, soll)) return null;
  const j = JSON.parse(Buffer.from(daten, "base64url").toString("utf8")) as { u: string; exp: number };
  return j.exp > Date.now() ? { u: j.u } : null;
}

export function anmeldeUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: geheimnis().id,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: `${GOOGLE_SCOPE} openid email`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function codeEinloesen(code: string): Promise<{ refresh_token?: string; id_token?: string; scope?: string; error?: string }> {
  const { id, secret } = geheimnis();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirectUri(), grant_type: "authorization_code" }),
  });
  return res.json();
}

// E-Mail aus dem id_token (kommt direkt vom Google-Token-Endpunkt über TLS)
export function emailAusIdToken(idToken: string | undefined): string | null {
  try {
    return (JSON.parse(Buffer.from((idToken ?? "").split(".")[1], "base64url").toString("utf8")) as { email?: string }).email ?? null;
  } catch {
    return null;
  }
}

// --- angemeldeter Nutzer ------------------------------------------------------------
export async function nutzerClient(
  request: Request,
  rechte: string[],
  nurAdmin = false
): Promise<{ sb: SupabaseClient; userId: string } | Response> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!url || !anonKey) return Response.json({ error: "Supabase-Konfiguration fehlt." }, { status: 500 });
  if (!token) return Response.json({ error: "Nicht angemeldet." }, { status: 401 });
  const sb = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: nutzer, error } = await sb.auth.getUser(token);
  if (error || !nutzer.user) return Response.json({ error: "Nicht angemeldet." }, { status: 401 });
  const [admin, recht] = await Promise.all([sb.rpc("is_admin"), rechte.length ? sb.rpc("darf_any", { p_rechte: rechte }) : Promise.resolve({ data: false })]);
  const ok = admin.data === true || (!nurAdmin && recht.data === true);
  if (!ok) return Response.json({ error: "Keine Berechtigung." }, { status: 403 });
  return { sb, userId: nutzer.user.id };
}

// --- Google-Aufrufe ------------------------------------------------------------------
export async function zugriffstoken(sb: SupabaseClient): Promise<string> {
  const { data, error } = await sb.from("google_zugang").select("token_verschluesselt").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Die App ist noch nicht mit Google verbunden.");
  const z = entschluesseln<{ rt: string }>(data.token_verschluesselt);
  if (!z?.rt) throw new Error("Google-Zugang nicht lesbar - bitte neu verbinden.");
  return zugriffstokenAus(z.rt);
}

// Kurzlebiges Zugriffstoken aus dem dauerhaften Zugang (refresh token)
export async function zugriffstokenAus(refreshToken: string): Promise<string> {
  const { id, secret } = geheimnis();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  const j = (await res.json()) as { access_token?: string; error?: string };
  if (!j.access_token) throw new Error(j.error === "invalid_grant" ? "Google-Zugang abgelaufen oder widerrufen - bitte neu verbinden." : `Google-Anmeldung fehlgeschlagen (${j.error ?? res.status}).`);
  return j.access_token;
}

export async function googleAufruf<T>(token: string, url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  const text = await res.text();
  const j = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const e = j as { error?: { message?: string; status?: string; details?: unknown[] } };
    throw new Error(`Google ${res.status}: ${e.error?.message ?? text.slice(0, 300)}`);
  }
  return j as T;
}

// Alle Standorte aller Konten (Inhaber- und Standortgruppen-Konten)
export async function alleStandorte<L extends { name: string }>(token: string): Promise<L[]> {
  const konten: { name: string }[] = [];
  let seite = "";
  do {
    const j = await googleAufruf<{ accounts?: { name: string }[]; nextPageToken?: string }>(token, `${AM}/accounts?pageSize=20${seite ? `&pageToken=${seite}` : ""}`);
    konten.push(...(j.accounts ?? []));
    seite = j.nextPageToken ?? "";
  } while (seite);
  const orte = new Map<string, L>();
  for (const k of konten) {
    let s = "";
    do {
      const j = await googleAufruf<{ locations?: L[]; nextPageToken?: string }>(
        token,
        `${BI}/${k.name}/locations?readMask=${LESE_MASKE}&pageSize=100${s ? `&pageToken=${s}` : ""}`
      );
      for (const l of j.locations ?? []) orte.set(l.name, l);
      s = j.nextPageToken ?? "";
    } while (s);
  }
  return [...orte.values()];
}

export async function standortLesen<L>(token: string, id: string): Promise<L> {
  return googleAufruf<L>(token, `${BI}/locations/${encodeURIComponent(id)}?readMask=${LESE_MASKE}`);
}

export async function standortAendern(token: string, id: string, maske: string, body: object, probelauf: boolean) {
  const q = new URLSearchParams({ updateMask: maske });
  if (probelauf) q.set("validateOnly", "true");
  return googleAufruf(token, `${BI}/locations/${encodeURIComponent(id)}?${q}`, { method: "PATCH", body: JSON.stringify(body) });
}

export function heuteBerlin(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
}
