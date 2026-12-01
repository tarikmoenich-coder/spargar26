// Einmalige Datenübernahme Erdbeerprämien 2026 aus der Excel
// "ErdbeerprämienBestand2026.xlsx" (Nutzer 2026-11-30).
//
// Aufruf (im Projektordner):
//   node supabase/erdbeeren/daten_2026_erzeugen.js <excel> pruefen
//   node supabase/erdbeeren/daten_2026_erzeugen.js <excel> > supabase/erdbeeren/daten/erdbeeren_2026_daten.sql
//
// Quelle: Tagesblätter "21.04." bis "21.06.", je Feld ein Block aus 6 Spalten
// ab L (Sati/Std, Sut, Steigen, Steig/Std, über Norm, Summe), Zeile 3 =
// Feldname (L3, R3, ...) und Norm (P3, V3, ...), K3 = €/Steige über Norm,
// Personen in Zeile 5-150 (Spalte A = Pers.-Nr.). Gelesen werden nur die von
// Hand eingetragenen Werte, keine Excel-Summen (die sind teils fehlerhaft,
// siehe docs). Felder über feld_zuordnung_2026.csv.
//
// Die Ausgabe enthält Leistungsdaten je Personalnummer -> nicht ins
// Repository (daten/ ist ignoriert). Alle Zeilen: lohnwirksam = false
// (2026 über die Excel abgerechnet).

const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");

const [datei, modus] = process.argv.slice(2);
if (!datei) {
  console.error("Aufruf: node daten_2026_erzeugen.js <excel> [pruefen]");
  process.exit(1);
}
const JAHR = 2026;
const E = (r, c) => XLSX.utils.encode_cell({ r, c });
const zahl = (ws, r, c) => {
  const x = ws[E(r, c)];
  return x && typeof x.v === "number" ? x.v : 0;
};
const text = (ws, r, c) => {
  const x = ws[E(r, c)];
  return x && x.v !== undefined && x.v !== null ? String(x.v).trim() : "";
};

const zuordnung = {};
for (const z of fs.readFileSync(path.join(__dirname, "feld_zuordnung_2026.csv"), "utf8").trim().split(/\r?\n/).slice(1)) {
  const [excel, id, app] = z.split(";");
  zuordnung[excel] = { id: id ? Number(id) : null, app };
}

const wb = XLSX.readFile(datei);
const zeilen = new Map(); // pnr|feld|datum -> {std, sut, stg, n}
const saetze = new Map(); // feld|datum -> {norm, bonus}
const warnungen = [];
let excelPraemie = 0;

for (const blatt of wb.SheetNames) {
  const m = /^(\d\d)\.(\d\d)\.$/.exec(blatt);
  if (!m) continue;
  const datum = `${JAHR}-${m[2]}-${m[1]}`;
  const ws = wb.Sheets[blatt];
  const bonus = zahl(ws, 2, 10);
  for (let b = 0; b < 16; b++) {
    const c = 11 + 6 * b;
    const feld = text(ws, 2, c);
    const norm = zahl(ws, 2, c + 4);
    let genutzt = false;
    for (let r = 4; r < 150; r++) {
      const std = zahl(ws, r, c), sut = zahl(ws, r, c + 1), stg = zahl(ws, r, c + 2);
      if (!std && !sut && !stg) continue;
      const pnr = text(ws, r, 0);
      if (!pnr || pnr === "0") {
        warnungen.push(`${blatt} Zeile ${r + 1} ${feld}: Werte ohne Pers.-Nr. – übersprungen`);
        continue;
      }
      if (!std) warnungen.push(`${blatt} Zeile ${r + 1} Pers. ${pnr} ${feld}: ${stg} Steigen/${sut} Sut ohne Stunden (Excel: keine Prämie)`);
      genutzt = true;
      excelPraemie += std ? Math.max(0, (sut + stg) / std - norm) * std * bonus : 0;
      const k = `${pnr}|${feld}|${datum}`;
      const z = zeilen.get(k) || { pnr, feld, datum, std: 0, sut: 0, stg: 0, n: 0 };
      z.std += std; z.sut += sut; z.stg += stg; z.n++;
      zeilen.set(k, z);
    }
    if (genutzt) {
      if (!feld || feld === "0") warnungen.push(`${blatt}: Werte in Block ${b + 1} ohne Feldname`);
      if (!norm) warnungen.push(`${blatt} ${feld}: keine Norm`);
      saetze.set(`${feld}|${datum}`, { feld, datum, norm, bonus });
    }
  }
}

for (const z of zeilen.values()) if (z.n > 1) warnungen.push(`${z.datum} Pers. ${z.pnr} ${z.feld}: ${z.n} Zeilen zusammengefasst`);

const felder = [...new Set([...saetze.values()].map((s) => s.feld))].sort();
const fehlend = felder.filter((f) => !zuordnung[f] || !zuordnung[f].id);
const summe = (k) => [...zeilen.values()].reduce((a, z) => a + z[k], 0);

if (modus === "pruefen" || fehlend.length) {
  console.log(`Zeilen ${zeilen.size}, Sätze ${saetze.size}, Personen ${new Set([...zeilen.values()].map((z) => z.pnr)).size}`);
  console.log(`Std ${summe("std")}, Sut ${summe("sut")}, Steigen ${summe("stg")}, Prämie (Excel-Formel) ${excelPraemie.toFixed(2)} €`);
  console.log("Felder:", felder.map((f) => `${f} -> ${zuordnung[f]?.id ?? "FEHLT"}`).join(", "));
  for (const w of warnungen) console.log("Hinweis:", w);
  if (fehlend.length) {
    console.error(`Feld-Zuordnung fehlt für: ${fehlend.join(", ")}`);
    process.exit(2);
  }
  process.exit(0);
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const n = (x) => String(Math.round(x * 100) / 100);
const out = [];
out.push(`-- Datenübernahme Erdbeerprämien ${JAHR} aus der Excel (erzeugt ${new Date().toISOString().slice(0, 10)})`);
out.push(`-- ${zeilen.size} Zeilen, ${saetze.size} Sätze. Erwartete Prämie (Excel-Formel): ${excelPraemie.toFixed(2)} €`);
out.push(`-- Voraussetzung: migration_2026-11-30b_erdbeeren_sut_import.sql`);
out.push(`-- Alles in EINEM do-Block: bei einem Fehler wird nichts übernommen.`);
out.push(`do $$`);
out.push(`declare`);
out.push(`  v_fehlt text;`);
out.push(`  v_anzahl int;`);
out.push(`begin`);
out.push(`  if exists (select 1 from public.erdbeeren_rohdaten where extract(year from datum) = ${JAHR}) then`);
out.push(`    raise exception 'Es gibt schon Erdbeer-Zeilen ${JAHR} - Import abgebrochen';`);
out.push(`  end if;`);
out.push(`  -- Personen über die Personalnummer`);
out.push(`  with p(pnr) as (values ${[...new Set([...zeilen.values()].map((z) => z.pnr))].sort().map((p) => `(${q(p)})`).join(", ")})`);
out.push(`  select string_agg(p.pnr, ', ') into v_fehlt from p`);
out.push(`   where (select count(*) from public.employees e where e.personal_nr::text = p.pnr) <> 1;`);
out.push(`  if v_fehlt is not null then`);
out.push(`    raise exception 'Personalnummer nicht (eindeutig) gefunden: %', v_fehlt;`);
out.push(`  end if;`);
out.push(`  -- Felder`);
out.push(`  select string_agg(x::text, ', ') into v_fehlt from unnest(array[${[...new Set(felder.map((f) => zuordnung[f].id))].join(", ")}]::bigint[]) x`);
out.push(`   where not exists (select 1 from public.feld f where f.id = x);`);
out.push(`  if v_fehlt is not null then`);
out.push(`    raise exception 'Feld-ID nicht gefunden: %', v_fehlt;`);
out.push(`  end if;`);
out.push(``);
out.push(`  -- Sätze je Feld und Tag (Norm aus der Excel, 2,20 €/Steige)`);
out.push(`  insert into public.erdbeeren_parzellen_saetze (feld_id, gueltig_ab, norm_steigen_pro_stunde, bonus_pro_steige)`);
out.push(`  values`);
out.push([...saetze.values()].map((s) => `    (${zuordnung[s.feld].id}, '${s.datum}', ${n(s.norm)}, ${s.bonus})`).join(",\n"));
out.push(`  on conflict (feld_id, gueltig_ab) do update`);
out.push(`    set norm_steigen_pro_stunde = excluded.norm_steigen_pro_stunde, bonus_pro_steige = excluded.bonus_pro_steige;`);
out.push(``);
out.push(`  -- Zeilen je Person, Feld und Tag (nicht lohnwirksam)`);
out.push(`  insert into public.erdbeeren_rohdaten (employee_id, feld_id, datum, stunden, sut, steigen, lohnwirksam)`);
out.push(`  select e.id, d.feld_id, d.datum::date, d.stunden, d.sut, d.steigen, false`);
out.push(`    from (values`);
out.push([...zeilen.values()].map((z) => `      (${q(z.pnr)}, ${zuordnung[z.feld].id}, '${z.datum}', ${n(z.std)}, ${n(z.sut)}, ${n(z.stg)})`).join(",\n"));
out.push(`    ) d(pnr, feld_id, datum, stunden, sut, steigen)`);
out.push(`    join public.employees e on e.personal_nr::text = d.pnr;`);
out.push(`  get diagnostics v_anzahl = row_count;`);
out.push(`  if v_anzahl <> ${zeilen.size} then`);
out.push(`    raise exception 'Erwartet ${zeilen.size} Zeilen, eingefügt %', v_anzahl;`);
out.push(`  end if;`);
out.push(`end $$;`);
out.push(``);
out.push(`-- Kontrolle: soll ${zeilen.size} Zeilen, Prämie ≈ ${excelPraemie.toFixed(2)} €, im Lohn 0 €`);
out.push(`select count(*) as zeilen, sum(stunden) as stunden, sum(steigen) as steigen, sum(sut) as sut,`);
out.push(`       round(sum(praemie_berechnet), 2) as praemie_berechnet, round(sum(praemie), 2) as praemie_im_lohn`);
out.push(`  from public.erdbeeren_praemie_tag where extract(year from datum) = ${JAHR};`);
process.stdout.write(out.join("\n") + "\n");
