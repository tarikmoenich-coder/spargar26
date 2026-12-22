"use client";

// Vertrieb → Vermieter (Standmieten Paket 2, docs/standmieten-plan.md).
// Nur mit Recht vertrieb.mieten (Bankverbindung!). Je Vermieter seine Stände.
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useProfile } from "@/lib/useProfile";
import { darf } from "@/lib/rollen";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import VertriebTabs from "@/components/VertriebTabs";
import VermieterFormular from "@/components/VermieterFormular";
import { ibanAnzeige, telLink, vermieterName } from "@/lib/standmieten";
import { sucheNormal } from "@/lib/suche";
import type { VtStand, VtVermieter } from "@/lib/types";

type StandKurz = Pick<VtStand, "id" | "nummer" | "name" | "aktiv" | "vermieter_id" | "region">;

export default function VermieterPage() {
  const { profile, loading: profilLaedt } = useProfile();
  const darfLesen = darf(profile, "vertrieb.mieten:L");
  const darfPflegen = darf(profile, "vertrieb.mieten:S");

  const [vermieter, setVermieter] = useState<VtVermieter[]>([]);
  const [staende, setStaende] = useState<StandKurz[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [nurAktive, setNurAktive] = useState(true);
  const [bearbeite, setBearbeite] = useState<number | "neu" | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    const [v, s] = await Promise.all([
      sb.from("vt_vermieter").select("*").order("firma", { nullsFirst: false }).order("ansprechpartner"),
      sb.from("vt_stand").select("id, nummer, name, aktiv, vermieter_id, region").order("nummer"),
    ]);
    setFehler(v.error?.message ?? s.error?.message ?? null);
    setVermieter((v.data as VtVermieter[]) ?? []);
    setStaende((s.data as StandKurz[]) ?? []);
    setLaedt(false);
  }, []);

  useEffect(() => {
    if (darfLesen) load();
  }, [darfLesen, load]);

  const staendeJe = useMemo(() => {
    const m = new Map<number, StandKurz[]>();
    for (const s of staende) {
      if (s.vermieter_id == null) continue;
      if (!m.has(s.vermieter_id)) m.set(s.vermieter_id, []);
      m.get(s.vermieter_id)!.push(s);
    }
    return m;
  }, [staende]);

  const sichtbar = useMemo(() => {
    const q = sucheNormal(suche);
    return vermieter.filter((v) => {
      if (nurAktive && !v.aktiv) return false;
      if (!q) return true;
      const text = [v.firma, v.ansprechpartner, v.anschrift, v.email, v.telefon, v.mobil, ...(staendeJe.get(v.id) ?? []).map((s) => `${s.nummer} ${s.name}`)]
        .filter(Boolean)
        .join(" ");
      return sucheNormal(text).includes(q);
    });
  }, [vermieter, suche, nurAktive, staendeJe]);

  const ohneVermieter = staende.filter((s) => s.aktiv && s.vermieter_id == null).length;

  async function loeschen(v: VtVermieter) {
    const n = staendeJe.get(v.id)?.length ?? 0;
    if (!window.confirm(`Vermieter „${vermieterName(v)}“ löschen?${n ? ` ${n} Stand/Stände verlieren dabei die Zuordnung.` : ""} (Besser: auf inaktiv setzen.)`)) return;
    const { error } = await getSupabaseClient().from("vt_vermieter").delete().eq("id", v.id);
    if (error) return setFehler(error.message);
    setBearbeite(null);
    load();
  }

  if (!profilLaedt && !darfLesen) {
    return (
      <div className="flex flex-col gap-6">
        <VertriebTabs />
        <p className="text-sm text-neutral-600">Für Vermieter und Standmieten fehlt das Recht „Standmieten &amp; Vermieter“.</p>
      </div>
    );
  }

  const formular = (v: VtVermieter | null) => (
    <VermieterFormular
      vermieter={v}
      onAbbrechen={() => setBearbeite(null)}
      onGespeichert={() => {
        setBearbeite(null);
        load();
      }}
      onLoeschen={v ? () => loeschen(v) : undefined}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <VertriebTabs />
      <PageHeader
        icon={KeyRound}
        titel="Vermieter"
        beschreibung="Vermieter der Standplätze mit Kontakt und Bankverbindung. Die Miete je Saison steht am Stand."
        aktionen={
          darfPflegen && (
            <button className="btn" onClick={() => setBearbeite("neu")}>
              Neuer Vermieter
            </button>
          )
        }
      />
      {fehler && <p className="text-sm text-beere-600">{fehler}</p>}
      {bearbeite === "neu" && formular(null)}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <input placeholder="Suchen (Name, Ort, Stand)" value={suche} onChange={(e) => setSuche(e.target.value)} />
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={nurAktive} onChange={(e) => setNurAktive(e.target.checked)} />
          nur aktive
        </label>
        <span className="text-neutral-500">
          {sichtbar.length} von {vermieter.length} Vermietern
        </span>
        {ohneVermieter > 0 && (
          <span className="text-neutral-500" title="Aktive Stände ohne zugeordneten Vermieter - Zuordnung am Stand, Reiter „Vermieter & Miete“">
            · {ohneVermieter} aktive Stände ohne Vermieter
          </span>
        )}
      </div>

      {!laedt && vermieter.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          text="Noch keine Vermieter angelegt."
          hinweis={darfPflegen ? "Vermieter hier anlegen oder direkt am Stand im Reiter „Vermieter & Miete“." : undefined}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th>Vermieter</th>
                <th>Kontakt</th>
                <th>Stände</th>
                <th>Bankverbindung</th>
              </tr>
            </thead>
            <tbody>
              {sichtbar.map((v) => {
                const st = staendeJe.get(v.id) ?? [];
                return (
                  <Fragment key={v.id}>
                    <tr className={v.aktiv ? "" : "opacity-50"}>
                      <td>
                        {darfPflegen ? (
                          <button className="text-left font-medium text-emerald-800 hover:underline" onClick={() => setBearbeite(bearbeite === v.id ? null : v.id)}>
                            {vermieterName(v)}
                          </button>
                        ) : (
                          <span className="font-medium">{vermieterName(v)}</span>
                        )}
                        {v.anschrift && <div className="whitespace-pre-line text-xs text-neutral-500">{v.anschrift}</div>}
                      </td>
                      <td className="text-xs">
                        {[v.telefon, v.mobil].filter(Boolean).map((n) => (
                          <div key={n}>
                            <a href={telLink(n!)} className="text-emerald-700 hover:underline">
                              {n}
                            </a>
                          </div>
                        ))}
                        {v.email && (
                          <div>
                            <a href={`mailto:${v.email}`} className="text-emerald-700 hover:underline">
                              {v.email}
                            </a>
                          </div>
                        )}
                        {!v.telefon && !v.mobil && !v.email && <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="text-xs">
                        {st.length === 0 ? (
                          <span className="text-neutral-400">—</span>
                        ) : (
                          st.map((s) => (
                            <div key={s.id} className={s.aktiv ? "" : "text-neutral-400"}>
                              <Link href={`/vertrieb/stand/${s.id}?reiter=miete`} className="hover:underline">
                                {s.nummer} {s.name}
                              </Link>
                            </div>
                          ))
                        )}
                      </td>
                      <td className="whitespace-nowrap text-xs tabular-nums">
                        {v.iban ? (
                          <>
                            <div>{ibanAnzeige(v.iban)}</div>
                            {v.kontoinhaber && <div className="text-neutral-500">{v.kontoinhaber}</div>}
                          </>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                    </tr>
                    {bearbeite === v.id && (
                      <tr>
                        <td colSpan={4}>{formular(v)}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
