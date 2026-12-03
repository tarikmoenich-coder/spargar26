// Vertrieb Paket 4 (docs/vertrieb-anregungen-plan.md): eigenes Nextcloud-
// Adressbuch "Vertrieb" mit allen Ständen (Firmenhandy) und den PRIVATEN
// Nummern der Verkäufer der Saison. Nutzer-Vorgabe 2026-12-02/03: private
// Nummern NICHT ins allgemeine Firmenhandy-Adressbuch - dieses Adressbuch
// wird in Nextcloud nur mit den Vertriebs-/Logistik-Handys geteilt.
//
// Der Inhalt kommt aus der Datenbankfunktion vt_adressbuch(), aufgerufen mit
// dem Token des angemeldeten Nutzers (Rechteprüfung in der Datenbank). Die
// Nextcloud-Zugangsdaten kennt nur der Server (nie NEXT_PUBLIC_).
//
// Jeder Lauf schreibt alle Kontakte neu und LÖSCHT Kontakte dieses
// Adressbuchs (nur mit Präfix "vertrieb-"), die nicht mehr dazugehören -
// z.B. ausgeschiedene Verkäufer, damit ihre Privatnummer nicht auf den
// Handys liegen bleibt.

import { createClient } from "@supabase/supabase-js";
import { apiRechtPruefen } from "@/lib/apiAuth";

const URL_VERTRIEB = process.env.NEXTCLOUD_CARDDAV_VERTRIEB_URL;
const URL_ALLGEMEIN = process.env.NEXTCLOUD_CARDDAV_BASE_URL;
const USER = process.env.NEXTCLOUD_CARDDAV_VERTRIEB_USER || process.env.NEXTCLOUD_CARDDAV_USER;
const PASSWORD = process.env.NEXTCLOUD_CARDDAV_VERTRIEB_PASSWORD || process.env.NEXTCLOUD_CARDDAV_PASSWORD;
const PRAEFIX = "vertrieb-";
const FIRMA = "Mömmel";

type Zeile = { art: "stand" | "person"; schluessel: string; name: string | null; telefon: string | null; zusatz: string | null };

// vCard-Text: Steuerzeichen raus, Sonderzeichen nach RFC 6350 maskieren
// (auch Zeilenumbrüche - sonst ließen sich eigene vCard-Zeilen einschleusen)
function text(wert: string): string {
  return wert
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([,;])/g, "\\$1")
    .replace(/\r?\n/g, "\\n")
    .trim();
}
function nummer(wert: string): string {
  return wert.replace(/[^0-9+ /()-]/g, "").trim();
}
function uidTeil(wert: string): string {
  return wert.replace(/[^a-zA-Z0-9-]/g, "");
}

function vcard(z: Zeile): { uid: string; inhalt: string } | null {
  const tel = nummer(z.telefon ?? "");
  if (!tel || !z.name) return null;
  const uid = `${PRAEFIX}${z.art}-${uidTeil(z.schluessel)}`;
  const anzeige = z.art === "stand" ? `Stand ${z.name} (${FIRMA})` : `${z.name} (Verkauf ${FIRMA})`;
  const zeilen = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `UID:${uid}`,
    `FN:${text(anzeige)}`,
    `ORG:${text(`${FIRMA} Vertrieb`)}`,
    `TEL;TYPE=CELL:${tel}`,
    "CATEGORIES:Vertrieb",
  ];
  if (z.art === "stand") zeilen.push(`TITLE:${text("Verkaufsstand")}`);
  if (z.zusatz) zeilen.push(`NOTE:${text(z.zusatz)}`);
  zeilen.push("END:VCARD", "");
  return { uid, inhalt: zeilen.join("\r\n") };
}

function basisUrl(): string {
  return URL_VERTRIEB!.endsWith("/") ? URL_VERTRIEB! : `${URL_VERTRIEB}/`;
}

// Vorhandene Kontakte (Dateinamen) dieses Adressbuchs
async function vorhandene(auth: string): Promise<string[] | string> {
  const res = await fetch(basisUrl(), {
    method: "PROPFIND",
    headers: { Authorization: auth, Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
    body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>',
  });
  if (!res.ok) return `Liste HTTP ${res.status}`;
  const xml = await res.text();
  const namen: string[] = [];
  for (const m of xml.matchAll(/<(?:[a-zA-Z0-9]+:)?href>([^<]+)<\/(?:[a-zA-Z0-9]+:)?href>/g)) {
    const datei = decodeURIComponent(m[1].split("/").filter(Boolean).pop() ?? "");
    if (datei.endsWith(".vcf")) namen.push(datei);
  }
  return namen;
}

export async function POST(request: Request) {
  const verweigert = await apiRechtPruefen(request, ["vertrieb.planung:S"]);
  if (verweigert) return verweigert;

  if (!URL_VERTRIEB || !USER || !PASSWORD) {
    return Response.json({ error: "Adressbuch „Vertrieb“ ist noch nicht eingerichtet (NEXTCLOUD_CARDDAV_VERTRIEB_URL fehlt)." }, { status: 503 });
  }
  // Schutz: niemals ins allgemeine Firmenhandy-Adressbuch schreiben
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  if (URL_ALLGEMEIN && norm(URL_ALLGEMEIN) === norm(URL_VERTRIEB)) {
    return Response.json({ error: "Das Vertriebs-Adressbuch darf nicht das allgemeine Firmenhandy-Adressbuch sein." }, { status: 500 });
  }

  let saison: number;
  try {
    const body = await request.json();
    saison = Number(body?.saison);
  } catch {
    return Response.json({ error: "Ungültiger Request-Body." }, { status: 400 });
  }
  if (!Number.isInteger(saison) || saison < 2000 || saison > 2100) {
    return Response.json({ error: "Ungültige Saison." }, { status: 400 });
  }

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.rpc("vt_adressbuch", { p_saison: saison });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const karten = ((data as Zeile[] | null) ?? []).map(vcard).filter((x): x is { uid: string; inhalt: string } => !!x);
  if (karten.length > 1000) return Response.json({ error: "Zu viele Einträge (max. 1000)." }, { status: 400 });
  const auth = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`;

  let fehler = 0;
  const erster: string[] = [];
  for (let i = 0; i < karten.length; i += 10) {
    const teil = karten.slice(i, i + 10);
    const erg = await Promise.all(
      teil.map(async (k) => {
        try {
          const r = await fetch(`${basisUrl()}${k.uid}.vcf`, {
            method: "PUT",
            headers: { Authorization: auth, "Content-Type": "text/vcard; charset=utf-8" },
            body: k.inhalt,
          });
          return r.ok ? null : `Schreiben HTTP ${r.status}`;
        } catch (e) {
          return e instanceof Error ? e.message : "Fehler";
        }
      })
    );
    for (const e of erg)
      if (e) {
        fehler++;
        if (erster.length < 3) erster.push(e);
      }
  }

  // Alte Kontakte entfernen (nur eigene, Präfix "vertrieb-")
  let geloescht = 0;
  const soll = new Set(karten.map((k) => `${k.uid}.vcf`));
  const da = await vorhandene(auth);
  if (typeof da === "string") {
    fehler++;
    erster.push(`${da} - alte Kontakte nicht entfernt`);
  } else {
    for (const datei of da) {
      if (!datei.startsWith(PRAEFIX) || soll.has(datei)) continue;
      try {
        const r = await fetch(`${basisUrl()}${encodeURIComponent(datei)}`, { method: "DELETE", headers: { Authorization: auth } });
        if (r.ok || r.status === 404) geloescht++;
        else fehler++;
      } catch {
        fehler++;
      }
    }
  }

  const staende = karten.filter((k) => k.uid.startsWith(`${PRAEFIX}stand-`)).length;
  return Response.json({ staende, personen: karten.length - staende, geloescht, fehler, fehlerText: erster });
}
