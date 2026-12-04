"use client";

// Regenradar-Film (DWD RV-Produkt) über den Feldpunkten: ein Bild je
// 15 Minuten von 30 min vor bis 2 h nach der letzten Messung, abspielbar
// oder per Regler. Grundkarte grau, damit die Radarfarben lesbar bleiben.

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Pause, Play } from "lucide-react";
import { RADAR_LEGENDE, radarBildUrl, radarPufferLaden, type PunktFeld, type RadarPuffer } from "@/lib/dwdLive";

const RAND_LAT = 0.5;
const RAND_LNG = 0.75;

// kompakt: für die Startseiten-Kachel (Karte füllt die Kachel, kurze
// Zeitangabe, ohne Legende).
export default function RegenRadarKarte({ felder, referenz, kompakt = false }: { felder: PunktFeld[]; referenz: string | null; kompakt?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // Karte, deren "load" schon durch ist (Ebenen radar0..10 existieren)
  const geladenRef = useRef<maplibregl.Map | null>(null);
  const [bereit, setBereit] = useState(false);
  const [geladen, setGeladen] = useState<boolean[]>([]);
  const [bild, setBild] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  // Radar-Puffer vom Hetzner-Server: undefined = wird noch gefragt (kurz),
  // null = keiner/veraltet -> Bilder direkt beim DWD
  const [puffer, setPuffer] = useState<RadarPuffer | null | undefined>(undefined);
  useEffect(() => {
    let aktiv = true;
    radarPufferLaden().then((p) => aktiv && setPuffer(p));
    return () => {
      aktiv = false;
    };
  }, []);

  // Nur neu aufbauen, wenn sich die Felder wirklich ändern (nicht bei jedem
  // Neuladen der Startseite mit neuem, aber gleichem Array).
  const feldSchluessel = felder.map((f) => `${f.feld_id}:${f.lat}:${f.lng}`).join("|");
  const punkte = useMemo(
    () => felder.filter((f) => f.lat !== null && f.lng !== null) as (PunktFeld & { lat: number; lng: number })[],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feldSchluessel]
  );
  const rahmen = useMemo(() => {
    if (punkte.length === 0) return null;
    const lats = punkte.map((p) => Number(p.lat));
    const lngs = punkte.map((p) => Number(p.lng));
    return {
      west: Math.min(...lngs),
      sued: Math.min(...lats),
      ost: Math.max(...lngs),
      nord: Math.max(...lats),
    };
  }, [punkte]);

  // Zeitschritte (15 min, Nutzer-Vorgabe 2026-11-29 - weniger Bilder, der DWD
  // braucht ~10 s je Bild): letzte Messung (oder jetzt abgerundet) -30 ... +120 min
  const zeiten = useMemo(() => {
    if (puffer) return puffer.bilder.map((b) => b.zeit);
    const basis = referenz
      ? new Date(referenz).getTime()
      : Math.floor((Date.now() - 5 * 60e3) / 300e3) * 300e3;
    return Array.from({ length: 11 }, (_, i) => new Date(basis + (i - 2) * 900e3).toISOString().replace(".000Z", "Z"));
  }, [referenz, puffer]);
  const jetztIndex = 2;

  useEffect(() => {
    setBild(jetztIndex);
  }, [zeiten]);

  useEffect(() => {
    if (!container.current || !rahmen || puffer === undefined) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "© OpenStreetMap-Mitwirkende · Radar: Deutscher Wetterdienst",
          },
        },
        layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.9, "raster-opacity": 0.8 } }],
      },
      bounds: [
        [rahmen.west - 0.15, rahmen.sued - 0.1],
        [rahmen.ost + 0.15, rahmen.nord + 0.1],
      ],
      fitBoundsOptions: { padding: kompakt ? 8 : 20 },
      maxBounds: [
        [rahmen.west - RAND_LNG * 1.6, rahmen.sued - RAND_LAT * 1.6],
        [rahmen.ost + RAND_LNG * 1.6, rahmen.nord + RAND_LAT * 1.6],
      ],
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    if (!kompakt) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("load", () => {
      // Bildausschnitt: der des Puffers (vom Server aus denselben Feldern
      // berechnet), sonst wie bisher aus den Feldpunkten
      const w = puffer ? puffer.rahmen.west : rahmen.west - RAND_LNG;
      const s = puffer ? puffer.rahmen.sued : rahmen.sued - RAND_LAT;
      const o = puffer ? puffer.rahmen.ost : rahmen.ost + RAND_LNG;
      const n = puffer ? puffer.rahmen.nord : rahmen.nord + RAND_LAT;
      // Reihenfolge des Ladens: ab "jetzt" in die Zukunft, die Vergangenheit
      // zuletzt - der DWD braucht ~10 s je Bild, der Browser holt 6 parallel.
      const ladeFolge = [...zeiten.keys()].sort((a, b) => (a < jetztIndex ? a + 100 : a) - (b < jetztIndex ? b + 100 : b));
      ladeFolge.forEach((i) => {
        const z = zeiten[i];
        map.addSource(`radar${i}`, {
          type: "image",
          url: puffer ? puffer.bilder[i].url : radarBildUrl(z, w, s, o, n, 640),
          coordinates: [
            [w, n],
            [o, n],
            [o, s],
            [w, s],
          ],
        });
        map.addLayer({
          id: `radar${i}`,
          type: "raster",
          source: `radar${i}`,
          paint: { "raster-opacity": i === jetztIndex ? 0.75 : 0, "raster-fade-duration": 0 },
        });
      });
      map.addSource("felder", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: punkte.map((p) => ({
            type: "Feature",
            properties: { name: p.bezeichnung },
            geometry: { type: "Point", coordinates: [Number(p.lng), Number(p.lat)] },
          })),
        },
      });
      map.addLayer({
        id: "felder",
        type: "circle",
        source: "felder",
        paint: {
          "circle-radius": 4,
          "circle-color": "#1f2937",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
      map.on("mouseenter", "felder", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        map.getCanvas().style.cursor = "pointer";
        popup
          .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
          .setText(String(f.properties?.name ?? ""))
          .addTo(map);
      });
      map.on("mouseleave", "felder", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });
      // Ladefortschritt je Radarbild (Anzeige + Abspielen wartet aufs nächste)
      const zaehlen = () => {
        setGeladen(
          zeiten.map((_, i) => {
            try {
              return !!map.getSource(`radar${i}`) && map.isSourceLoaded(`radar${i}`);
            } catch {
              return false;
            }
          })
        );
      };
      map.on("sourcedata", (e) => {
        if (e.sourceId?.startsWith("radar")) zaehlen();
      });
      map.on("idle", zaehlen);
      zaehlen();
      geladenRef.current = map;
      // Kachel: Quellenhinweis eingeklappt (über das i weiter erreichbar)
      if (kompakt) container.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      setBereit(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      geladenRef.current = null;
      setBereit(false);
      setGeladen([]);
    };
  }, [rahmen, punkte, zeiten, kompakt, puffer]);

  // sichtbares Bild umschalten - nur auf einer Karte, deren "load" durch ist.
  // (Nicht map.isStyleLoaded(): das ist auch false, solange irgendein Bild
  // oder eine Kachel nachlädt - dann blieb der Film stehen, 2026-11-29.)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bereit || geladenRef.current !== map) return;
    try {
      zeiten.forEach((_, i) => {
        if (map.getLayer(`radar${i}`)) map.setPaintProperty(`radar${i}`, "raster-opacity", i === bild ? 0.75 : 0);
      });
    } catch {
      /* Karte wird gerade neu aufgebaut - nach "load" läuft dieser Effekt erneut */
    }
  }, [bild, bereit, zeiten]);

  // abspielen: 0,8 s je Bild, am Ende kurz stehen bleiben. Ist das nächste
  // Bild noch nicht geladen, wird gewartet (sonst wäre es leer).
  const bilderDa = geladen.filter(Boolean).length;
  const alleDa = bilderDa >= zeiten.length;
  const naechstesDa = geladen[(bild + 1) % zeiten.length] ?? false;
  useEffect(() => {
    if (!laeuft || !naechstesDa) return;
    const t = setTimeout(() => setBild((b) => (b + 1) % zeiten.length), bild === zeiten.length - 1 ? 2000 : 800);
    return () => clearTimeout(t);
  }, [laeuft, naechstesDa, bild, zeiten.length]);

  if (!rahmen) return <p className="text-sm text-neutral-500">Keine Feldkoordinaten für die Karte.</p>;

  const zeit = new Date(zeiten[bild]);
  const diffMin = Math.round((zeit.getTime() - new Date(zeiten[jetztIndex]).getTime()) / 60e3);

  return (
    <div className={kompakt ? "flex h-full min-h-0 flex-col gap-1.5" : "flex flex-col gap-2"}>
      <div ref={container} className={`w-full overflow-hidden rounded-lg border border-linie ${kompakt ? "min-h-[150px] flex-1" : "h-[55vh] min-h-[320px]"}`} />
      <div className={`flex items-center ${kompakt ? "gap-2 text-xs" : "flex-wrap gap-3 text-sm"}`}>
        <button
          type="button"
          className={`btn-secondary flex shrink-0 items-center gap-1 ${kompakt ? "!px-2 !py-1" : ""}`}
          onClick={() => setLaeuft((x) => !x)}
          aria-label={laeuft ? "Anhalten" : "Abspielen"}
        >
          {laeuft ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {!kompakt && (laeuft ? "Anhalten" : "Abspielen")}
        </button>
        <input
          type="range"
          min={0}
          max={zeiten.length - 1}
          value={bild}
          onChange={(e) => {
            setLaeuft(false);
            setBild(Number(e.target.value));
          }}
          className={`flex-1 ${kompakt ? "min-w-[60px]" : "min-w-[160px]"}`}
          aria-label="Zeitpunkt"
        />
        {!alleDa && bereit && (
          <span className="shrink-0 text-xs text-neutral-500" title="Die Radarbilder kommen vom DWD-Server, der für jedes Bild einige Sekunden braucht.">
            Radar lädt {bilderDa}/{zeiten.length}
          </span>
        )}
        <span className={`shrink-0 tabular-nums ${kompakt ? "" : "w-40"} ${diffMin > 0 ? "text-blue-800" : "text-neutral-700"}`}>
          {zeit.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })}{" "}
          {kompakt
            ? diffMin === 0
              ? "(gemessen)"
              : diffMin < 0
                ? `(${diffMin} min)`
                : `(+${diffMin} min)`
            : diffMin === 0
              ? "(letzte Messung)"
              : diffMin < 0
                ? `(${diffMin} min)`
                : `(Vorhersage +${diffMin} min)`}
        </span>
      </div>
      <div className={`flex flex-wrap items-center gap-1 text-[11px] text-neutral-600 ${kompakt ? "hidden" : ""}`}>
        <span className="mr-1">mm/h</span>
        {RADAR_LEGENDE.filter((_, i) => i % 2 === 0 || i < 4).map(([ab, farbe]) => (
          <span key={ab} className="flex items-center gap-0.5">
            <span className="inline-block h-3 w-4 rounded-sm border border-black/10" style={{ background: farbe }} />
            {ab.toLocaleString("de-DE")}
          </span>
        ))}
      </div>
    </div>
  );
}
