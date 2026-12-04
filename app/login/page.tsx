"use client";

import { Suspense, useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase/client";

function LoginFormular() {
  const router = useRouter();
  // Nutzer-Vorgabe 2026-08-28 (automatische Abmeldung nach 60 Min.
  // Inaktivität, siehe components/InaktivitaetsAbmeldung.tsx): zeigt einen
  // erklärenden Hinweis statt die Person einfach kommentarlos wieder vor
  // dem Anmeldeformular stehen zu lassen.
  const wegenInaktivitaet = useSearchParams().get("grund") === "inaktivitaet";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await getSupabaseClient().auth.signInWithPassword({
      email,
      password,
    });
    setBusy(false);
    if (error) {
      setError(error.message === "Invalid login credentials" ? "E-Mail oder Passwort ist falsch." : "Anmeldung fehlgeschlagen: " + error.message);
      return;
    }
    // Auf die Startseite - die verteilt rollenabhängig weiter (zeiterfassung
    // → /erfassung, hausmeister → /unterkunft/reparaturen, waage → /erntewirtschaft/
    // waage/kiosk, sonst → /dashboard), siehe app/page.tsx. Früher stand
    // hier fix /erfassung, dadurch landete jede Rolle in der
    // Stundenerfassung.
    router.replace("/");
  }

  // Gestaltung wie die QM2026-Anmeldung (Nutzer 2026-12-04 "sehr schön"):
  // dezente Markenflächen im Hintergrund, eine einzige weiße Karte mit viel
  // Luft. Das Banner (Nutzer-Vorgabe 2026-08-28: so breit wie das
  // Anmeldefeld) ist jetzt der Kopf dieser Karte. next/image, damit Vercel
  // die 2,4-MB-Datei beim Ausliefern verkleinert; priority = erstes Bild.
  return (
    <div className="relative -mx-4 -my-6 flex min-h-[100dvh] items-center justify-center overflow-hidden px-4 py-10">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-emerald-100/70 to-transparent" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-beere-100/50 blur-3xl" />

      <div className="relative w-full max-w-md">
        <div className="overflow-hidden rounded-2xl border border-linie bg-white shadow-card-hover">
          <Image
            src="/mommel-banner.png"
            alt="Mömmel Lohn & Personal"
            width={1672}
            height={941}
            priority
            className="h-auto w-full"
          />
          <div className="px-8 pb-8 pt-6">
            <div className="text-center">
              <h1 className="text-xl font-semibold text-neutral-900">Spargar</h1>
              <p className="mt-1 text-sm text-neutral-500">Lohn, Personal &amp; Betrieb – bitte melde dich an.</p>
            </div>

            {wegenInaktivitaet && (
              <p className="mt-6 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Du wurdest wegen 60 Minuten Inaktivität automatisch abgemeldet. Bitte erneut anmelden.
              </p>
            )}
            {error && (
              <p className="mt-6 rounded-lg border border-beere-200 bg-beere-50 px-3 py-2 text-sm text-beere-800">{error}</p>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="email" className="mb-1 block text-sm font-medium text-neutral-700">
                  E-Mail
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="password" className="mb-1 block text-sm font-medium text-neutral-700">
                  Passwort
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg px-3 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-emerald-700 px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 disabled:opacity-60"
              >
                {busy ? "Anmelden…" : "Anmelden"}
              </button>
            </form>
          </div>
        </div>
        <p className="mt-6 text-center text-xs text-neutral-400">
          Mömmel Agrar · Spargelhof Mönich
          <br />
          Zugänge legt der Administrator an (Einstellungen → Nutzer &amp; Rollen).
        </p>
      </div>
    </div>
  );
}

// useSearchParams() (für den Inaktivitäts-Hinweis, siehe LoginFormular)
// verlangt einen Suspense-Rand, sonst schlägt das statische Prerendering
// dieser Seite beim Build fehl ("should be wrapped in a suspense boundary").
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginFormular />
    </Suspense>
  );
}
