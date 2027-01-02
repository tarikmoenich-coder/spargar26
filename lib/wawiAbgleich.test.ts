import { test } from "node:test";
import assert from "node:assert/strict";
import { distanzM, oeffnungApp, oeffnungWawi, unterschiede, vorschlag, type WawiStand } from "./wawiAbgleich";

// Erfundene Stände, keine echten Daten.
const w = (p: Partial<WawiStand> & { wawi_id: number }): WawiStand => ({
  nr: p.wawi_id,
  name: `Stand ${p.wawi_id}`,
  status: null,
  lat: null,
  lng: null,
  adresse: null,
  oeffnung: null,
  preisgruppe: null,
  sortiment: null,
  erstmals_am: "2027-01-02T00:00:00Z",
  zuletzt_am: "2027-01-02T00:00:00Z",
  ...p,
});

test("distanzM: 0,001° Breite ~ 111 m", () => {
  const d = distanzM({ lat: 50, lng: 8 }, { lat: 50.001, lng: 8 });
  assert.ok(d > 105 && d < 117, String(d));
});

test("oeffnungWawi: Tag mit false = zu, ohne drittes Feld = offen, fehlend = zu", () => {
  const m = oeffnungWawi({ mon: ["8:00", "18:00", true], tue: ["09:00", "12:00"], wed: ["08:00", "18:00", false] });
  assert.deepEqual(m.get(1), { von: "08:00", bis: "18:00" });
  assert.deepEqual(m.get(2), { von: "09:00", bis: "12:00" });
  assert.equal(m.get(3), null);
  assert.equal(m.get(7), null);
});

test("oeffnungApp: VM+NM werden zu einer Spanne", () => {
  const m = oeffnungApp([
    { wochentag: 1, von: "08:00:00", bis: "13:00:00" },
    { wochentag: 1, von: "13:00:00", bis: "18:30:00" },
  ]);
  assert.deepEqual(m.get(1), { von: "08:00", bis: "18:30" });
  assert.equal(m.get(2), null);
});

test("unterschiede: gleich = leer; Lage, Name, Zeiten werden gemeldet", () => {
  const s = { name: "Musterstadt Markt", lat: 50, lng: 8 };
  const zeiten = [{ wochentag: 1, von: "08:00:00", bis: "18:00:00" }];
  const gleich = w({ wawi_id: 1, name: "Musterstadt Markt", lat: 50.0001, lng: 8, oeffnung: { mon: ["08:00", "18:00", true] } });
  assert.deepEqual(unterschiede(s, zeiten, gleich), []);

  const anders = w({ wawi_id: 2, name: "Anderswo", lat: 50.01, lng: 8, oeffnung: { mon: ["09:00", "18:00", true], tue: ["09:00", "18:00", true] } });
  const u = unterschiede(s, zeiten, anders);
  assert.ok(u.some((x) => x.startsWith("Name")));
  assert.ok(u.some((x) => x.startsWith("Lage")));
  assert.ok(u.includes("Mo: 08:00–18:00 / WaWi 09:00–18:00"));
  assert.ok(u.includes("Di: zu / WaWi 09:00–18:00"));
});

test("unterschiede: keine Zeiten in spargar26 = eine Sammelmeldung", () => {
  const u = unterschiede({ name: "A", lat: null, lng: null }, [], w({ wawi_id: 1, name: "A", oeffnung: { mon: ["08:00", "18:00"] } }));
  assert.deepEqual(u, ["Öffnungszeiten: in spargar26 nicht gepflegt"]);
});

test("vorschlag: Name + Nähe = sicher; nur Nummer = kein Vorschlag; Gleichstand = kein Vorschlag", () => {
  const s = { nummer: 5, name: "Musterdorf", lat: 50, lng: 8 };
  const treffer = w({ wawi_id: 10, nr: 99, name: "Musterdorf", lat: 50.0005, lng: 8 });
  const nurNummer = w({ wawi_id: 11, nr: 5, name: "Ganz anders", lat: 51, lng: 9 });
  const v = vorschlag(s, [treffer, nurNummer]);
  assert.equal(v?.wawi.wawi_id, 10);
  assert.equal(v?.sicher, true);

  assert.equal(vorschlag(s, [nurNummer]), null);

  const a = w({ wawi_id: 20, name: "Musterdorf" });
  const b = w({ wawi_id: 21, name: "Musterdorf" });
  assert.equal(vorschlag(s, [a, b]), null);

  const nurName = vorschlag(s, [a]);
  assert.equal(nurName?.sicher, false);
});
