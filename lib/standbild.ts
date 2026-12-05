"use client";

// Standbild (Migration 2026-12-05e, Nutzer 2026-12-05): Kopie im privaten
// Bucket vertrieb-fotos/staende/<stand>/..., angezeigt über kurzlebige
// signierte Links. Quelle: Google-Foto (über /api/google/fotos) oder selbst
// hochgeladen.
import type { SupabaseClient } from "@supabase/supabase-js";

export const STANDBILD_BUCKET = "vertrieb-fotos";

export async function standbildUrls(sb: SupabaseClient, pfade: (string | null | undefined)[], sekunden = 3600): Promise<Map<string, string>> {
  const liste = [...new Set(pfade.filter((p): p is string => !!p))];
  const m = new Map<string, string>();
  if (!liste.length) return m;
  const { data } = await sb.storage.from(STANDBILD_BUCKET).createSignedUrls(liste, sekunden);
  for (const d of data ?? []) if (d.path && d.signedUrl) m.set(d.path, d.signedUrl);
  return m;
}

// Eigenes Foto: auf max. 1600 px verkleinern (JPEG), hochladen, am Stand eintragen
async function verkleinern(datei: File): Promise<Blob> {
  const bitmap = await createImageBitmap(datei);
  const skala = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * skala));
  c.height = Math.max(1, Math.round(bitmap.height * skala));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Bild kann nicht verarbeitet werden.");
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("Bild konnte nicht gespeichert werden.");
  return blob;
}

export async function eigenesStandbild(sb: SupabaseClient, stand: { id: number; bild_pfad?: string | null }, datei: File): Promise<void> {
  const blob = await verkleinern(datei);
  const pfad = `staende/${stand.id}/${Date.now()}.jpg`;
  const up = await sb.storage.from(STANDBILD_BUCKET).upload(pfad, blob, { contentType: "image/jpeg", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const { error } = await sb
    .from("vt_stand")
    .update({ bild_pfad: pfad, bild_quelle: "upload", bild_google_name: null, bild_am: new Date().toISOString() })
    .eq("id", stand.id);
  if (error) {
    await sb.storage.from(STANDBILD_BUCKET).remove([pfad]);
    throw new Error(error.message);
  }
  if (stand.bild_pfad) await sb.storage.from(STANDBILD_BUCKET).remove([stand.bild_pfad]);
}

export async function standbildEntfernen(sb: SupabaseClient, stand: { id: number; bild_pfad?: string | null }): Promise<void> {
  const { error } = await sb.from("vt_stand").update({ bild_pfad: null, bild_quelle: null, bild_google_name: null, bild_am: null }).eq("id", stand.id);
  if (error) throw new Error(error.message);
  if (stand.bild_pfad) await sb.storage.from(STANDBILD_BUCKET).remove([stand.bild_pfad]);
}
