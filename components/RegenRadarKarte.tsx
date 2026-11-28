"use client";

// Regenradar-Film (DWD RV-Produkt) über den Feldpunkten: ein Bild je
// 10 Minuten von 30 min vor bis 2 h nach der letzten Messung, abspielbar
// oder per Regler. Grundkarte grau, damit die Radarfarben lesbar bleiben.

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Pause, Play } from "lucide-react";
import { RADAR_LEGENDE, radarBildUrl, type PunktFeld } from "@/lib/dwdLive";

const RAND_LAT = 0.5;
const RAND_LNG = 0.75;

export default function RegenRadarKarte({ felder, referenz }: { felder: PunktFeld[]; referenz: string | null }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [bereit, setBereit] = useState(false);
  const [bild, setBild] = useState(0);
  const [laeuft, setLaeuft] = useState(false);

  const punkte = useMemo(
    () => felder.filter((f) => f.lat !== null && f.lng !== null) as (PunktFeld & { lat: number; lng: number })[],
    [felder]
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

  // Zeitschritte: letzte Messung (oder jetzt abgerundet) -30 min ... +120 min
  const zeiten = useMemo(() => {
    const basis = referenz
      ? new Date(referenz).getTime()
      : Math.floor((Date.now() - 5 * 60e3) / 300e3) * 300e3;
    return Array.from({ length: 16 }, (_, i) => new Date(basis + (i - 3) * 600e3).toISOString().replace(".000Z", "Z"));
  }, [referenz]);
  const jetztIndex = 3;

  useEffect(() => {
    setBild(jetztIndex);
  }, [zeiten]);

  useEffect(() => {
    if (!container.current || !rahmen) return;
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
      maxBounds: [
        [rahmen.west - RAND_LNG * 1.6, rahmen.sued - RAND_LAT * 1.6],
        [rahmen.ost + RAND_LNG * 1.6, rahmen.nord + RAND_LAT * 1.6],
      ],
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("load", () => {
      const w = rahmen.west - RAND_LNG;
      const s = rahmen.sued - RAND_LAT;
      const o = rahmen.ost + RAND_LNG;
      const n = rahmen.nord + RAND_LAT;
      zeiten.forEach((z, i) => {
        map.addSource(`radar${i}`, {
          type: "image",
          url: radarBildUrl(z, w, s, o, n, 640),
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
      setBereit(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      setBereit(false);
    };
  }, [rahmen, punkte, zeiten]);

  // sichtbares Bild umschalten
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bereit) return;
    zeiten.forEach((_, i) => map.setPaintProperty(`radar${i}`, "raster-opacity", i === bild ? 0.75 : 0));
  }, [bild, bereit, zeiten]);

  // abspielen: 0,8 s je Bild, am Ende kurz stehen bleiben
  useEffect(() => {
    if (!laeuft) return;
    const t = setTimeout(() => setBild((b) => (b + 1) % zeiten.length), bild === zeiten.length - 1 ? 2000 : 800);
    return () => clearTimeout(t);
  }, [laeuft, bild, zeiten.length]);

  if (!rahmen) return <p className="text-sm text-neutral-500">Keine Feldkoordinaten für die Karte.</p>;

  const zeit = new Date(zeiten[bild]);
  const diffMin = Math.round((zeit.getTime() - new Date(zeiten[jetztIndex]).getTime()) / 60e3);

  return (
    <div className="flex flex-col gap-2">
      <div ref={container} className="h-[55vh] min-h-[320px] w-full overflow-hidden rounded-lg border border-linie" />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          className="btn-secondary flex items-center gap-1"
          onClick={() => setLaeuft((x) => !x)}
          aria-label={laeuft ? "Anhalten" : "Abspielen"}
        >
          {laeuft ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {laeuft ? "Anhalten" : "Abspielen"}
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
          className="min-w-[160px] flex-1"
          aria-label="Zeitpunkt"
        />
        <span className={`w-40 tabular-nums ${diffMin > 0 ? "text-blue-800" : "text-neutral-700"}`}>
          {zeit.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })}{" "}
          {diffMin === 0 ? "(letzte Messung)" : diffMin < 0 ? `(${diffMin} min)` : `(Vorhersage +${diffMin} min)`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-[11px] text-neutral-600">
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
