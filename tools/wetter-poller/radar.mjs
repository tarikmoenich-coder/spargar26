// Radar-Puffer: holt alle 5 Minuten die Regenradar-Bilder (DWD-RV-Produkt,
// 15-Minuten-Schritte von -30 bis +120 min) für den Kartenausschnitt der
// Felder und legt sie in den öffentlichen Supabase-Speicher "wetter-radar".
// Die App lädt die Karte dann von dort sofort, statt beim DWD-Geoserver
// 5-35 s je Bild zu warten (Nutzer 2026-12-04, "Variante B").
//
// Läuft als eigener systemd-Timer neben dem Wetter-Poller und nutzt dessen
// Env-Datei (/etc/wetter-poller.env) - kein zusätzlicher Schlüssel.
// Im Puffer liegen nur DWD-Bilder und der Kartenausschnitt (keine Personen-
// oder Betriebsdaten); geschrieben wird nur mit dem Service-Key (für diesen
// Bucket gibt es keine Schreib-Policy).
//
// Ablauf je Aufruf (Type=oneshot):
//   1. letzte Radarmessung (REFERENCE_TIME) beim DWD abfragen
//   2. hat index.json schon diese Messung vollständig -> fertig
//   3. 11 Bilder holen (4 parallel, je bis zu 2 Versuche); fehlt eins,
//      wird für schon gemessene Zeiten das Bild aus dem letzten Lauf
//      weiterverwendet, sonst bleibt der Eintrag leer (App holt es dann
//      direkt beim DWD)
//   4. index.json schreiben, Ordner älter als 1 h löschen
//
// Quelle: Deutscher Wetterdienst (Open Data, GeoNutzV) - die Karte nennt sie.
// DRY_RUN=1 TEST_LAT=.. TEST_LNG=..: nur Bilder holen und Größen ausgeben.

const {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  STANDORT_LAT,
  STANDORT_LNG,
  DRY_RUN,
  TEST_LAT,
  TEST_LNG,
} = process.env;

const DWD = "https://maps.dwd.de/geoserver/dwd";
const RADAR_LAYER = "dwd:Niederschlagsradar";
const BUCKET = "wetter-radar";
// gleich wie components/RegenRadarKarte.tsx
const RAND_LAT = 0.5;
const RAND_LNG = 0.75;
const PX = 640;
const SCHRITTE = 11;
const JETZT_INDEX = 2;
const AUFHEBEN_MS = 60 * 60e3;
const UA = { "User-Agent": "spargar-radar-puffer/1.0" };

const trocken = DRY_RUN === "1";
let supa = null;
if (!trocken || !TEST_LAT) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY fehlen.");
    process.exit(1);
  }
  const { createClient } = await import("@supabase/supabase-js");
  supa = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function holen(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal });
    if (!r.ok) throw new Error(`DWD ${r.status}`);
    return r;
  } catch (e) {
    if (e.name === "AbortError") throw new Error(`DWD antwortet nicht (${ms / 1000} s)`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

function mercator(lng, lat) {
  const x = (lng * 20037508.34) / 180;
  const y = (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 20037508.34) / Math.PI;
  return [x, y];
}

// gleich wie radarBildUrl() in lib/dwdLive.ts
function bildUrl(zeit, b) {
  const [x1, y1] = mercator(b.west, b.sued);
  const [x2, y2] = mercator(b.ost, b.nord);
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: RADAR_LAYER,
    styles: "",
    crs: "EPSG:3857",
    bbox: `${x1},${y1},${x2},${y2}`,
    width: String(PX),
    height: String(Math.round((PX * (y2 - y1)) / (x2 - x1))),
    format: "image/png",
    transparent: "true",
    time: zeit,
  });
  return `${DWD}/wms?${q}`;
}

async function letzteMessung(lat, lng) {
  const d = 0.005;
  const von = new Date(Math.floor((Date.now() - 35 * 60e3) / 300e3) * 300e3).toISOString();
  const bis = new Date(Date.now() + 3 * 3600e3).toISOString();
  const q = new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetFeatureInfo",
    layers: RADAR_LAYER,
    query_layers: RADAR_LAYER,
    crs: "EPSG:4326",
    bbox: `${lat - d},${lng - d},${lat + d},${lng + d}`,
    width: "3",
    height: "3",
    i: "1",
    j: "1",
    info_format: "application/json",
    feature_count: "1",
    time: `${von}/${bis}`,
  });
  // Der DWD-Geoserver antwortet ab und zu mit einer XML-Fehlermeldung
  // ("Could not read coverage data") - dann kurz warten und nochmal.
  let fehler = "";
  for (let versuch = 1; versuch <= 4; versuch++) {
    try {
      const text = await (await holen(`${DWD}/wms?${q}`, 60e3)).text();
      const ref = JSON.parse(text).features?.[0]?.properties?.REFERENCE_TIME;
      if (ref) return new Date(ref).toISOString().replace(".000Z", "Z");
      fehler = "keine Referenzzeit";
    } catch (e) {
      fehler = e.message.slice(0, 120);
    }
    await new Promise((r) => setTimeout(r, 3000 * versuch));
  }
  throw new Error(`DWD liefert keine Radar-Referenzzeit (${fehler}).`);
}

async function mitHoechstens(liste, n, f) {
  const erg = new Array(liste.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, liste.length) }, async () => {
      while (i < liste.length) {
        const k = i++;
        erg[k] = await f(liste[k], k);
      }
    })
  );
  return erg;
}

// ---------------------------------------------------------------------------

// Kartenausschnitt: Feldpunkte wie in der App (wetter_feld, vom Wetter-Poller)
let punkte = [];
if (trocken && TEST_LAT) {
  punkte = [{ lat: Number(TEST_LAT), lng: Number(TEST_LNG) }];
} else {
  const { data, error } = await supa.from("wetter_feld").select("lat, lng");
  if (error) throw new Error(`wetter_feld: ${error.message}`);
  punkte = (data ?? []).filter((p) => p.lat !== null && p.lng !== null).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
  if (punkte.length === 0 && STANDORT_LAT && STANDORT_LNG) punkte = [{ lat: Number(STANDORT_LAT), lng: Number(STANDORT_LNG) }];
}
if (punkte.length === 0) {
  console.log("Keine Feldpunkte - nichts zu tun.");
  process.exit(0);
}
const rund = (x) => Math.round(x * 1e5) / 1e5;
const rahmen = {
  west: rund(Math.min(...punkte.map((p) => p.lng)) - RAND_LNG),
  sued: rund(Math.min(...punkte.map((p) => p.lat)) - RAND_LAT),
  ost: rund(Math.max(...punkte.map((p) => p.lng)) + RAND_LNG),
  nord: rund(Math.max(...punkte.map((p) => p.lat)) + RAND_LAT),
};
const mitte = { lat: (rahmen.sued + rahmen.nord) / 2, lng: (rahmen.west + rahmen.ost) / 2 };

const referenz = await letzteMessung(mitte.lat, mitte.lng);
const basis = new Date(referenz).getTime();
const zeiten = Array.from({ length: SCHRITTE }, (_, i) => new Date(basis + (i - JETZT_INDEX) * 900e3).toISOString().replace(".000Z", "Z"));
const rahmenText = JSON.stringify(rahmen);

// bisheriger Stand
let alt = null;
if (supa) {
  const { data } = await supa.storage.from(BUCKET).download("index.json");
  if (data) {
    try {
      alt = JSON.parse(await data.text());
    } catch {}
  } else {
    // Bucket beim ersten Lauf anlegen (öffentlich lesbar, nur PNG/JSON)
    const { error } = await supa.storage.getBucket(BUCKET);
    if (error) {
      const { error: e2 } = await supa.storage.createBucket(BUCKET, {
        public: true,
        allowedMimeTypes: ["image/png", "application/json"],
        fileSizeLimit: "1MB",
      });
      if (e2) throw new Error(`Bucket anlegen: ${e2.message}`);
      console.log(`Bucket ${BUCKET} angelegt.`);
    }
  }
}
const gleicherRahmen = alt && JSON.stringify(alt.rahmen) === rahmenText;
if (gleicherRahmen && alt.referenz === referenz && alt.bilder?.every((b) => b.pfad)) {
  console.log(`Radar ${referenz} schon vollständig im Puffer.`);
  process.exit(0);
}

const ordner = `r/${referenz.replace(/[-:]/g, "")}`;
const start = Date.now();
// Gleiche Messung wie beim letzten Lauf: vorhandene Bilder behalten, nur die
// fehlenden nachladen (schont den DWD-Server).
const gleicheMessung = gleicherRahmen && alt.referenz === referenz;
const bilder = await mitHoechstens(zeiten, 4, async (zeit, i) => {
  const schonDa = gleicheMessung ? alt.bilder?.find((b) => b.zeit === zeit && b.pfad) : null;
  if (schonDa) return { zeit, pfad: schonDa.pfad };
  for (let versuch = 1; versuch <= 3; versuch++) {
    if (versuch > 1) await new Promise((r) => setTimeout(r, 2000 * versuch));
    try {
      const r = await holen(bildUrl(zeit, rahmen), 60e3);
      const typ = r.headers.get("content-type") ?? "";
      const buf = Buffer.from(await r.arrayBuffer());
      if (!typ.startsWith("image/png")) throw new Error(`kein PNG (${typ}): ${buf.toString("utf8", 0, 120)}`);
      if (!supa) return { zeit, pfad: `(trocken ${buf.length} B)` };
      const pfad = `${ordner}/${i}.png`;
      const { error } = await supa.storage.from(BUCKET).upload(pfad, buf, { contentType: "image/png", cacheControl: "3600", upsert: true });
      if (error) throw new Error(`Hochladen: ${error.message}`);
      return { zeit, pfad };
    } catch (e) {
      console.warn(`Bild ${zeit} Versuch ${versuch}: ${e.message}`);
    }
  }
  // Ersatz: gemessene Zeitpunkte ändern sich nicht -> Bild vom letzten Lauf
  const frueher = gleicherRahmen && zeit <= referenz ? alt.bilder?.find((b) => b.zeit === zeit && b.pfad) : null;
  return { zeit, pfad: frueher?.pfad ?? null };
});
const anzahl = bilder.filter((b) => b.pfad).length;
const nachgeladen = gleicheMessung ? ` (${anzahl - (alt.bilder?.filter((b) => b.pfad).length ?? 0)} nachgeladen)` : "";
console.log(`Radar ${referenz}: ${anzahl}/${SCHRITTE} Bilder${nachgeladen} in ${Math.round((Date.now() - start) / 1000)} s`);

if (!supa) {
  console.log(JSON.stringify({ rahmen, bilder }, null, 1));
  process.exit(0);
}

// Neuer Stand nur, wenn er mindestens so gut ist wie der alte für dieselbe Messung
if (anzahl === 0 || (gleicheMessung && anzahl <= (alt.bilder?.filter((b) => b.pfad).length ?? 0))) {
  console.log("Puffer bleibt unverändert.");
} else {
  const index = { version: 1, erstellt: new Date().toISOString(), referenz, rahmen, px: PX, jetzt_index: JETZT_INDEX, bilder };
  const { error } = await supa.storage
    .from(BUCKET)
    .upload("index.json", Buffer.from(JSON.stringify(index)), { contentType: "application/json", cacheControl: "30", upsert: true });
  if (error) throw new Error(`index.json: ${error.message}`);
}

// Aufräumen: Ordner älter als 1 h (nach Referenzzeit im Namen), außer noch verwendeten
const { data: liste } = await supa.storage.from(BUCKET).list("r", { limit: 1000 });
const inBenutzung = new Set(bilder.map((b) => b.pfad?.split("/")[1]).filter(Boolean));
for (const o of liste ?? []) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(o.name);
  if (!m || inBenutzung.has(o.name)) continue;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (Date.now() - t < AUFHEBEN_MS) continue;
  const { data: dateien } = await supa.storage.from(BUCKET).list(`r/${o.name}`, { limit: 100 });
  const pfade = (dateien ?? []).map((d) => `r/${o.name}/${d.name}`);
  if (pfade.length) await supa.storage.from(BUCKET).remove(pfade);
}
