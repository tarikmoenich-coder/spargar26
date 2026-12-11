// Google-Abgleich: Soll eines oder mehrerer Stände an Google senden.
// Das Soll rechnet der SERVER selbst aus den Tabellen (mit den Rechten des
// Nutzers) - der Browser schickt nur Stand-IDs. probelauf = Google prüft nur
// (validateOnly), ändert nichts. Jeder Versuch landet im Protokoll.
// Recht: Vertriebsplanung schreiben.
import { heuteBerlin, nutzerClient, standortAendern, zugriffstoken } from "@/lib/googleServer";
import { googleSollBerechnen, sollZuGoogle } from "@/lib/googleAbgleich";
import { ladeAlleMitFehler } from "@/lib/ladeAlle";
import type { VtFeiertag, VtStand, VtStandSaison, VtStandZeit, VtTagAenderung } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const n = await nutzerClient(request, ["vertrieb.planung:S"]);
  if (n instanceof Response) return n;
  const body = (await request.json().catch(() => ({}))) as { stand_ids?: unknown; probelauf?: unknown };
  const ids = Array.isArray(body.stand_ids) ? body.stand_ids.filter((x): x is number => Number.isInteger(x)).slice(0, 200) : [];
  const probelauf = body.probelauf !== false;
  if (!ids.length) return Response.json({ error: "Keine Stände gewählt." }, { status: 400 });

  const heute = heuteBerlin();
  const jahr = Number(heute.slice(0, 4));
  const sb = n.sb;
  const [s, z, ss, f, a] = await Promise.all([
    sb.from("vt_stand").select("*").in("id", ids),
    // seitenweise: PostgREST liefert je Abfrage höchstens 1000 Zeilen - sonst
    // fehlen bei vielen Ständen Wochentage und Google bekäme falsche Zeiten
    ladeAlleMitFehler<VtStandZeit>((von, bis) => sb.from("vt_stand_zeit").select("*").in("stand_id", ids).order("id").range(von, bis)),
    sb.from("vt_stand_saison").select("*").in("stand_id", ids).in("saison_jahr", [jahr, jahr + 1]),
    sb.from("vt_feiertag").select("*").gte("datum", heute),
    ladeAlleMitFehler<VtTagAenderung>((von, bis) => sb.from("vt_tag_aenderung").select("*").in("stand_id", ids).gte("datum", heute).order("id").range(von, bis)),
  ]);
  const err = s.error ?? z.error ?? ss.error ?? f.error ?? a.error;
  if (err) return Response.json({ error: err.message }, { status: 500 });

  let token: string;
  try {
    token = await zugriffstoken(sb);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }

  const ergebnisse: { stand_id: number; ok: boolean; meldung: string }[] = [];
  for (const stand of (s.data as VtStand[]) ?? []) {
    if (!stand.google_id) {
      ergebnisse.push({ stand_id: stand.id, ok: false, meldung: "Kein Google-Standort zugeordnet." });
      continue;
    }
    const zeiten = ((z.data as VtStandZeit[]) ?? []).filter((x) => x.stand_id === stand.id);
    const info = googleSollBerechnen({
      heute,
      zeiten,
      standSaison: ((ss.data as VtStandSaison[]) ?? []).filter((x) => x.stand_id === stand.id),
      feiertage: (f.data as VtFeiertag[]) ?? [],
      aenderungen: ((a.data as VtTagAenderung[]) ?? []).filter((x) => x.stand_id === stand.id),
    });
    const felder = sollZuGoogle(info.soll, heute);
    let ok = true;
    let meldung = probelauf ? "Probelauf: Google hat die Daten geprüft und angenommen." : "Gesendet.";
    try {
      if (zeiten.length === 0) throw new Error("Keine Öffnungszeiten eingetragen - nichts gesendet.");
      // Zeiten und Status getrennt (Google erlaubt openInfo nicht zusammen mit anderen Feldern)
      await standortAendern(token, stand.google_id, "regularHours,specialHours", felder, probelauf);
      await standortAendern(token, stand.google_id, "openInfo.status", { openInfo: { status: info.soll.status } }, probelauf);
    } catch (e) {
      ok = false;
      meldung = (e as Error).message.slice(0, 500);
    }
    await sb.from("vt_google_protokoll").insert({ stand_id: stand.id, probelauf, ok, meldung, gesendet: { ...felder, openInfo: { status: info.soll.status } } });
    if (ok && !probelauf) {
      await sb
        .from("vt_google_abgleich")
        .upsert({ stand_id: stand.id, soll: info.soll, art: "api", uebertragen_am: new Date().toISOString(), uebertragen_von: n.userId }, { onConflict: "stand_id" });
      // Google hat angenommen -> das ist jetzt der Stand dort (ohne Migration 2026-12-04e still übersprungen)
      await sb
        .from("vt_google_ist")
        .upsert({ stand_id: stand.id, google_id: stand.google_id, ist: info.soll, geprueft_am: new Date().toISOString() }, { onConflict: "stand_id" });
    }
    ergebnisse.push({ stand_id: stand.id, ok, meldung });
  }
  return Response.json({ ergebnisse });
}
