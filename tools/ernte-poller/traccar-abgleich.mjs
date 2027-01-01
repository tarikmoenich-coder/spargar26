// Traccar-Abgleich der Spinnen (seit 2027-01-01): legt fuer jede Maschine aus
// spargar26 (ernte_maschine, Erntewirtschaft -> Stammdaten) mit IMEI ein
// Traccar-Geraet an, falls es dort noch fehlt. Quelle der Wahrheit sind die
// Stammdaten - Traccar wird nur nachgezogen, nie umgekehrt.
//
// Standard ist ein TROCKENLAUF (zeigt nur, was fehlt). Erst mit --anlegen
// werden Geraete in Traccar erzeugt. Bestehende Geraete werden nie geaendert
// oder geloescht.
//
// Aufruf auf dem Server (Zugangsdaten aus derselben Datei wie der Poller,
// die Datei gehoert root - deshalb sudo):
//   sudo bash -c 'set -a; . /etc/ernte-poller.env; set +a; cd /home/tarik/projekte/spargar26/tools/ernte-poller && node traccar-abgleich.mjs'
//   ... node traccar-abgleich.mjs --anlegen
//   ... node traccar-abgleich.mjs --csv /home/tarik/spinnen-import.csv
//       (Router, die nur in Traccar stehen, als Importdatei fuer die Stammdaten)
//
// Zum Anlegen braucht das Traccar-Konto Schreibrechte auf Geraete (Admin
// oder Benutzer ohne "readonly"/"deviceReadonly").

import { createClient } from "@supabase/supabase-js";

const {
  TRACCAR_URL = "http://localhost:8082",
  TRACCAR_TOKEN,
  TRACCAR_USER,
  TRACCAR_PASSWORD,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
} = process.env;

const ANLEGEN = process.argv.includes("--anlegen");

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY fehlen (Env-Datei geladen?).");
  process.exit(1);
}
const authHeader = TRACCAR_TOKEN
  ? `Bearer ${TRACCAR_TOKEN}`
  : TRACCAR_USER
    ? `Basic ${Buffer.from(`${TRACCAR_USER}:${TRACCAR_PASSWORD ?? ""}`).toString("base64")}`
    : null;
if (!authHeader) {
  console.error("Weder TRACCAR_TOKEN noch TRACCAR_USER/TRACCAR_PASSWORD gesetzt.");
  process.exit(1);
}

const supa = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function traccar(pfad, init = {}) {
  const res = await fetch(`${TRACCAR_URL}${pfad}`, {
    ...init,
    headers: {
      Authorization: authHeader,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Traccar ${init.method ?? "GET"} ${pfad} -> HTTP ${res.status} ${await res.text()}`);
  }
  return res.json();
}

// IMEI = genau 15 Ziffern. Die Stammdaten fuehren sie in traccar_unique_id;
// aeltere Importe hatten sie teils in box_seriennummer.
const istImei = (s) => typeof s === "string" && /^\d{15}$/.test(s.trim());

function imeiVon(m) {
  if (istImei(m.traccar_unique_id)) return m.traccar_unique_id.trim();
  if (istImei(m.box_seriennummer)) return m.box_seriennummer.trim();
  return null;
}

function nameVon(m) {
  const b = (m.bezeichnung ?? "").trim();
  return b || `SPINNE-${String(m.nummer).padStart(3, "0")}`;
}

const { data: maschinen, error } = await supa
  .from("ernte_maschine")
  .select("id, nummer, bezeichnung, box_seriennummer, traccar_unique_id, aktiv")
  .order("nummer");
if (error) {
  console.error("Stammdaten nicht lesbar:", error.message);
  process.exit(1);
}

const geraete = await traccar("/api/devices");
const inTraccar = new Map(geraete.map((g) => [String(g.uniqueId).trim(), g]));

const ohneImei = [];
const vorhanden = [];
const fehlt = [];
const doppelt = new Map();
for (const m of maschinen) {
  const imei = imeiVon(m);
  if (!imei) {
    ohneImei.push(m);
    continue;
  }
  doppelt.set(imei, [...(doppelt.get(imei) ?? []), m.nummer]);
  if (inTraccar.has(imei)) vorhanden.push(m);
  else fehlt.push({ m, imei });
}

console.log(`Stammdaten: ${maschinen.length} Maschinen, davon ${maschinen.length - ohneImei.length} mit IMEI.`);
console.log(`Traccar: ${geraete.length} Geraete insgesamt (inkl. Fahrzeuge).`);
console.log(`Schon in Traccar: ${vorhanden.length}`);
console.log(`Fehlen in Traccar: ${fehlt.length}`);
if (ohneImei.length) {
  console.log(`Ohne gueltige IMEI in den Stammdaten (${ohneImei.length}): ${ohneImei.map((m) => m.nummer).join(", ")}`);
}
const mehrfach = [...doppelt].filter(([, n]) => n.length > 1);
if (mehrfach.length) {
  console.log("ACHTUNG, dieselbe IMEI bei mehreren Maschinen - diese werden NICHT angelegt:");
  for (const [imei, n] of mehrfach) console.log(`  ${imei}: Maschinen ${n.join(", ")}`);
}
const mehrfachImeis = new Set(mehrfach.map(([imei]) => imei));

const namenInTraccar = new Set(geraete.map((g) => g.name));
const anzulegen = fehlt.filter(({ imei }) => !mehrfachImeis.has(imei));
for (const { m, imei } of anzulegen) {
  const name = nameVon(m);
  const hinweis = namenInTraccar.has(name) ? "  (Name gibt es in Traccar schon mit anderer IMEI - pruefen!)" : "";
  console.log(`  fehlt: ${name}  IMEI ${imei}${m.aktiv ? "" : "  [inaktiv]"}${hinweis}`);
}

// Gegenrichtung: Router, die in Traccar stehen, aber (noch) nicht in den
// Stammdaten. Erkannt am Typschluessel der IMEI (erste 8 Ziffern = TAC =
// Geraetemodell) - so werden die Fahrzeug-Tracker (anderes Modell) nicht
// mitgezaehlt.
const tacs = new Set(
  maschinen.map(imeiVon).filter(Boolean).map((i) => i.slice(0, 8)),
);
const imeisStammdaten = new Set(maschinen.map(imeiVon).filter(Boolean));
const nurInTraccar = geraete
  .filter((g) => istImei(String(g.uniqueId)))
  .filter((g) => tacs.has(String(g.uniqueId).trim().slice(0, 8)))
  .filter((g) => !imeisStammdaten.has(String(g.uniqueId).trim()))
  .sort((a, b) => String(a.name).localeCompare(String(b.name), "de", { numeric: true }));
console.log(
  `\nRouter gleichen Typs in Traccar, aber NICHT in den Stammdaten: ${nurInTraccar.length}` +
    (tacs.size ? ` (Typschluessel ${[...tacs].join(", ")})` : ""),
);
for (const g of nurInTraccar) console.log(`  ${g.name}  IMEI ${g.uniqueId}`);

// --csv <datei>: diese Router als Importdatei fuer Erntewirtschaft ->
// Stammdaten (Spalten wie die Vorlage dort). Nummer = Ziffern aus dem
// Traccar-Namen, falls vorhanden - bitte vor dem Import pruefen.
const csvIndex = process.argv.indexOf("--csv");
if (csvIndex > 0 && process.argv[csvIndex + 1] && nurInTraccar.length) {
  const { writeFileSync, chmodSync } = await import("node:fs");
  const feld = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const zeilen = [["Nummer", "Bezeichnung", "Box-Seriennummer", "IMEI"].map(feld).join(",")];
  for (const g of nurInTraccar) {
    const nummer = (String(g.name).match(/(\d+)\s*$/) ?? [])[1] ?? "";
    zeilen.push([nummer ? String(Number(nummer)) : "", g.name, "", g.uniqueId].map(feld).join(","));
  }
  const datei = process.argv[csvIndex + 1];
  writeFileSync(datei, zeilen.join("\n") + "\n");
  chmodSync(datei, 0o644);
  console.log(`\nImportdatei geschrieben: ${datei} (${nurInTraccar.length} Zeilen) - vor dem Import Nummer/Bezeichnung pruefen.`);
}

if (!ANLEGEN) {
  console.log("\nTrockenlauf - nichts angelegt. Zum Anlegen mit --anlegen erneut aufrufen.");
  process.exit(0);
}

let ok = 0;
for (const { m, imei } of anzulegen) {
  try {
    await traccar("/api/devices", {
      method: "POST",
      body: JSON.stringify({ name: nameVon(m), uniqueId: imei, category: "tractor" }),
    });
    ok++;
    console.log(`angelegt: ${nameVon(m)} (${imei})`);
  } catch (e) {
    console.error(`FEHLER bei ${nameVon(m)} (${imei}): ${e.message}`);
  }
}
console.log(`\nFertig: ${ok} von ${anzulegen.length} angelegt.`);
