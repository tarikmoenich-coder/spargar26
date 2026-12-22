import { test } from "node:test";
import assert from "node:assert/strict";
import { ampelVon, bescheidAmpel, bescheidFrist, isoWochentag, mietSummen, mietZeilen, offeneFaelligkeiten } from "./standmietenListe";
import type { VtStandMiete, VtStandMieteRate } from "./types";

const heute = "2026-05-10";
const stand = (id: number, aktiv = true, vermieter_id: number | null = null) => ({ id, nummer: id, name: `S${id}`, region: null, aktiv, vermieter_id });
const miete = (id: number, stand_id: number, p: Partial<VtStandMiete> = {}): VtStandMiete => ({
  id, stand_id, saison_jahr: 2026, betrag: 1000, einheit: "saison", zusatzkosten: null, kaution: null, zahlungsart: "ueberweisung",
  bar_rhythmus: null, verwendungszweck: null, gegenleistung_ware: null, vertrag_status: "bestaetigt", vertrag_am: null,
  vertrag_kanal: null, vertrag_von: null, dauervertrag: false, rechnung_erhalten_am: null, notiz: null, ...p,
});
const rate = (id: number, miete_id: number, faellig_am: string, betrag: number, bezahlt_am: string | null = null): VtStandMieteRate =>
  ({ id, miete_id, faellig_am, betrag, bezahlt_am, bezahlt_von: null, notiz: null });

test("Ampel", () => {
  assert.equal(ampelVon("2026-05-09", heute), "ueberfaellig");
  assert.equal(ampelVon("2026-05-10", heute), "woche");
  assert.equal(ampelVon("2026-05-17", heute), "woche");
  assert.equal(ampelVon("2026-05-18", heute), "spaeter");
});

test("Zeilen und Summen", () => {
  const z = mietZeilen({
    staende: [stand(1), stand(2), stand(3), stand(4), stand(5, false), stand(6), stand(7)],
    vermieter: [],
    mieten: [
      miete(11, 1),                                            // Raten: 500 bezahlt + 500 offen (überfällig)
      miete(12, 2, { einheit: "saison", betrag: 800 }),        // ohne Raten -> 800 offen
      miete(13, 3, { einheit: "monat", betrag: 200 }),         // nicht summierbar
      miete(14, 4, { zahlungsart: "ware", betrag: null }),     // Ware
      miete(16, 6, { vertrag_status: "abgesagt" }),            // abgesagt: zählt nicht
      miete(17, 7, { zahlungsart: "rechnung", vertrag_status: "angefragt" }),
    ],
    raten: [rate(1, 11, "2026-04-01", 500, "2026-04-02"), rate(2, 11, "2026-05-01", 500), rate(3, 17, "2026-06-01", 1000)],
    standSaison: [],
    heute,
  });
  assert.equal(z.length, 6, "inaktiver Stand ohne Miete fällt weg");
  assert.equal(z[0].naechste?.id, 2);
  assert.equal(z[0].ampel, "ueberfaellig");
  assert.equal(z[0].soll, 1000);
  assert.equal(z[0].bezahlt, 500);
  const s7 = z.find((x) => x.stand.id === 7)!;
  assert.equal(s7.vertragOffen, true);
  assert.equal(s7.rechnungFehlt, true);
  assert.equal(z.find((x) => x.stand.id === 6)!.vertragOffen, false);
  const s = mietSummen(z);
  assert.deepEqual(s, { gesamt: 2800, bezahlt: 500, offen: 2300, ohneFaelligkeiten: 1, nichtSummierbar: 1, inWare: 1 });
  assert.deepEqual(offeneFaelligkeiten(z, heute).map((o) => o.rate.id), [2, 3]);
});

test("Bescheid-Frist", () => {
  assert.equal(bescheidFrist("2026-03-20", 3), "2026-03-17");
  assert.equal(bescheidFrist("2026-03-20", null), null);
  assert.equal(bescheidAmpel("2026-05-09", heute), "vorbei");
  assert.equal(bescheidAmpel("2026-05-12", heute), "bald");
  assert.equal(bescheidAmpel("2026-05-13", heute), "spaeter");
  assert.equal(isoWochentag("2026-12-21"), 1);
  assert.equal(isoWochentag("2026-12-27"), 7);
});
