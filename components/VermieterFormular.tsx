"use client";

// Vermieter anlegen / bearbeiten (Standmieten, docs/standmieten-plan.md).
// Genutzt auf /vertrieb/vermieter und am Stand (Reiter „Vermieter & Miete“).
import { useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { ibanGueltig, ibanSauber } from "@/lib/standmieten";
import type { VtVermieter } from "@/lib/types";

type Form = Record<
  "firma" | "ansprechpartner" | "telefon" | "mobil" | "email" | "anschrift" | "kontoinhaber" | "iban" | "bic" | "notiz",
  string
> & { aktiv: boolean };

function ausVermieter(v: VtVermieter | null): Form {
  return {
    firma: v?.firma ?? "",
    ansprechpartner: v?.ansprechpartner ?? "",
    telefon: v?.telefon ?? "",
    mobil: v?.mobil ?? "",
    email: v?.email ?? "",
    anschrift: v?.anschrift ?? "",
    kontoinhaber: v?.kontoinhaber ?? "",
    iban: v?.iban ?? "",
    bic: v?.bic ?? "",
    notiz: v?.notiz ?? "",
    aktiv: v?.aktiv ?? true,
  };
}

export default function VermieterFormular({
  vermieter,
  onGespeichert,
  onAbbrechen,
  onLoeschen,
}: {
  vermieter: VtVermieter | null; // null = neu
  onGespeichert: (v: VtVermieter) => void;
  onAbbrechen: () => void;
  onLoeschen?: () => void;
}) {
  const [f, setF] = useState<Form>(() => ausVermieter(vermieter));
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const feld = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });

  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    if (speichert) return;
    setFehler(null);
    if (!f.firma.trim() && !f.ansprechpartner.trim()) return setFehler("Bitte Firma oder Ansprechpartner eintragen.");
    const iban = ibanSauber(f.iban);
    if (iban && !ibanGueltig(iban)) return setFehler("Die IBAN ist nicht gültig (Prüfziffer stimmt nicht).");
    const bic = ibanSauber(f.bic);
    if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) return setFehler("Die BIC ist nicht gültig (8 oder 11 Zeichen).");
    const t = (x: string) => x.trim() || null;
    const daten = {
      firma: t(f.firma),
      ansprechpartner: t(f.ansprechpartner),
      telefon: t(f.telefon),
      mobil: t(f.mobil),
      email: t(f.email),
      anschrift: t(f.anschrift),
      kontoinhaber: t(f.kontoinhaber),
      iban: iban || null,
      bic: bic || null,
      notiz: t(f.notiz),
      aktiv: f.aktiv,
    };
    setSpeichert(true);
    const sb = getSupabaseClient();
    const res = vermieter
      ? await sb.from("vt_vermieter").update(daten).eq("id", vermieter.id).select("*").single()
      : await sb.from("vt_vermieter").insert(daten).select("*").single();
    setSpeichert(false);
    if (res.error) return setFehler(res.error.message);
    onGespeichert(res.data as VtVermieter);
  }

  return (
    <form onSubmit={speichern} className="card flex flex-col gap-3">
      <h3 className="font-semibold text-emerald-900">{vermieter ? "Vermieter bearbeiten" : "Neuer Vermieter"}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Firma / Markt
          <input value={f.firma} onChange={feld("firma")} maxLength={200} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Ansprechpartner
          <input value={f.ansprechpartner} onChange={feld("ansprechpartner")} maxLength={200} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Telefon
          <input type="tel" value={f.telefon} onChange={feld("telefon")} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Mobil
          <input type="tel" value={f.mobil} onChange={feld("mobil")} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          E-Mail
          <input type="email" value={f.email} onChange={feld("email")} maxLength={200} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Postanschrift
          <textarea rows={2} value={f.anschrift} onChange={feld("anschrift")} />
        </label>
      </div>
      <fieldset className="grid grid-cols-1 gap-3 rounded-lg border border-linie p-3 sm:grid-cols-3">
        <legend className="px-1 text-xs text-neutral-500">Bankverbindung (für Überweisungen)</legend>
        <label className="flex flex-col gap-1 text-sm">
          Kontoinhaber
          <input value={f.kontoinhaber} onChange={feld("kontoinhaber")} placeholder="wenn abweichend" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          IBAN
          <input value={f.iban} onChange={feld("iban")} autoComplete="off" spellCheck={false} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          BIC (optional)
          <input value={f.bic} onChange={feld("bic")} autoComplete="off" spellCheck={false} />
        </label>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        Notiz
        <textarea rows={2} value={f.notiz} onChange={feld("notiz")} maxLength={4000} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.aktiv} onChange={(e) => setF({ ...f, aktiv: e.target.checked })} />
        aktiv (inaktive erscheinen nicht mehr in der Auswahl am Stand)
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn" disabled={speichert}>
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        <button type="button" className="btn-secondary" onClick={onAbbrechen}>
          Abbrechen
        </button>
        {vermieter && onLoeschen && (
          <button type="button" className="btn-danger ml-auto" onClick={onLoeschen}>
            Löschen
          </button>
        )}
        {fehler && <span className="text-sm text-beere-600">{fehler}</span>}
      </div>
    </form>
  );
}
