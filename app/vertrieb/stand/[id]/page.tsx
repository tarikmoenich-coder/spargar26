"use client";

// Vertrieb → Stand (Standmieten Paket 2, docs/standmieten-plan.md):
// Reiter „Aufbau“ (Hütten-Team, Planung, Mietrecht) und
// „Vermieter & Miete“ (nur Recht vertrieb.mieten).
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Store } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import VertriebTabs from "@/components/VertriebTabs";
import StandAufbau from "@/components/StandAufbau";
import StandMiete from "@/components/StandMiete";
import { vermieterName } from "@/lib/standmieten";
import type { VtStand, VtVermieter } from "@/lib/types";

type Reiter = "aufbau" | "miete";

export default function StandSeite() {
  const params = useParams<{ id: string }>();
  const standId = Number(params.id);
  const { profile, userId, loading: profilLaedt } = useProfile();
  const darfMieten = darf(profile, "vertrieb.mieten:L");
  const darfMietenS = darf(profile, "vertrieb.mieten:S");
  const darfPlanung = darf(profile, "vertrieb.planung:L");
  const darfAufbauLesen = darfPlanung || darfMieten || darf(profile, "vertrieb.huetten:L", "vertrieb.kontrolle:L");
  const darfAufbauPflegen = darf(profile, "vertrieb.planung:S") || darfMietenS;

  const [stand, setStand] = useState<VtStand | null>(null);
  const [vermieter, setVermieter] = useState<VtVermieter | null>(null);
  // ohne Mietrecht: nur Name + Telefon (vt_aufbau_vermieter_kontakte, Paket 4)
  const [kontakt, setKontakt] = useState<{ name: string; telefon: string | null } | null>(null);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<Reiter>("aufbau");

  // ?reiter=miete (Link aus der Vermieter-Liste) - ohne useSearchParams
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("reiter") === "miete") setReiter("miete");
  }, []);

  const load = useCallback(async () => {
    if (!Number.isInteger(standId)) return;
    const sb = getSupabaseClient();
    const s = await sb.from("vt_stand").select("*").eq("id", standId).maybeSingle();
    setFehler(s.error?.message ?? null);
    const st = (s.data as VtStand | null) ?? null;
    setStand(st);
    if (st?.vermieter_id && darfMieten) {
      const v = await sb.from("vt_vermieter").select("*").eq("id", st.vermieter_id).maybeSingle();
      setVermieter((v.data as VtVermieter | null) ?? null);
    } else setVermieter(null);
    if (st?.aufbau_an === "vermieter" && !darfMieten) {
      const k = await sb.rpc("vt_aufbau_vermieter_kontakte");
      const z = ((k.error ? [] : k.data) as { stand_id: number; name: string | null; telefon: string | null }[] | null ?? []).find((x) => x.stand_id === st.id);
      setKontakt(z ? { name: z.name ?? "Vermieter", telefon: z.telefon } : null);
    } else setKontakt(null);
    setLaedt(false);
  }, [standId, darfMieten]);

  useEffect(() => {
    if (!profilLaedt) load();
  }, [profilLaedt, load]);

  if (!profilLaedt && !darfAufbauLesen) {
    return (
      <div className="flex flex-col gap-6">
        <VertriebTabs />
        <p className="text-sm text-neutral-600">Keine Berechtigung für Stände.</p>
      </div>
    );
  }

  const aktiverReiter: Reiter = reiter === "miete" && darfMieten ? "miete" : "aufbau";
  const reiterKnopf = (r: Reiter, label: string) => (
    <button
      key={r}
      onClick={() => setReiter(r)}
      className={`-mb-px whitespace-nowrap border-b-2 pb-2 text-sm ${
        aktiverReiter === r ? "border-emerald-700 font-semibold text-emerald-800" : "border-transparent text-neutral-600 hover:text-emerald-800"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-6">
      <VertriebTabs />
      {darfPlanung && (
        <Link href="/vertrieb" className="text-sm text-emerald-700 hover:underline">
          ← alle Stände
        </Link>
      )}
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {!laedt && !stand && !fehler && <p className="text-sm text-neutral-600">Stand nicht gefunden.</p>}
      {stand && (
        <>
          <PageHeader
            icon={Store}
            titel={`Stand ${stand.nummer} · ${stand.name}`}
            beschreibung={[stand.adresse, stand.region ? `Region ${stand.region}` : null, stand.aktiv ? null : "inaktiv"].filter(Boolean).join(" · ") || undefined}
          />
          <div className="flex gap-4 border-b border-linie">
            {reiterKnopf("aufbau", "Aufbau")}
            {darfMieten && reiterKnopf("miete", "Vermieter & Miete")}
          </div>
          {aktiverReiter === "aufbau" ? (
            <StandAufbau
              key={`a${stand.id}`}
              stand={stand}
              darfPflegen={darfAufbauPflegen}
              vermieterKontakt={vermieter ? { name: vermieterName(vermieter), telefon: vermieter.mobil || vermieter.telefon } : kontakt}
              onGespeichert={load}
            />
          ) : (
            <StandMiete key={`m${stand.id}`} stand={stand} darfPflegen={darfMietenS} userId={userId ?? null} onStandGeaendert={load} />
          )}
        </>
      )}
    </div>
  );
}
