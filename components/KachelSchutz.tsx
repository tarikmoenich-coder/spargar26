"use client";

// Fehlergrenze je Startseiten-Kachel: Wirft eine Kachel einen Fehler, zeigt
// nur sie einen Hinweis - die übrige Startseite läuft weiter (statt
// "Application error" für die ganze Seite, Vorfall Radar-Kachel 2026-11-29).

import { Component, type ReactNode } from "react";

export default class KachelSchutz extends Component<{ titel: string; children: ReactNode }, { fehler: string | null }> {
  state = { fehler: null as string | null };

  static getDerivedStateFromError(e: unknown) {
    return { fehler: e instanceof Error ? e.message : String(e) };
  }

  componentDidCatch(e: unknown) {
    console.error(`Kachel "${this.props.titel}":`, e);
  }

  render() {
    if (this.state.fehler)
      return (
        <div className="flex h-full min-w-0 flex-col gap-2 rounded-xl border border-beere-200 bg-white p-5 text-sm shadow-card">
          <p className="font-semibold text-neutral-900">{this.props.titel}</p>
          <p className="text-beere-700" title={this.state.fehler}>
            Diese Kachel konnte nicht angezeigt werden.
          </p>
          <button
            type="button"
            className="btn-secondary self-start"
            onClick={() => {
              try {
                localStorage.removeItem("wetter7-modus");
                localStorage.removeItem("wetter7-tage");
              } catch {
                /* egal */
              }
              this.setState({ fehler: null });
            }}
          >
            Neu versuchen
          </button>
        </div>
      );
    return this.props.children;
  }
}
