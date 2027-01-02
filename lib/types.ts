// Zentrale Typdefinitionen für die Spargar-App.
// Spiegeln das Supabase-Schema aus supabase/schema.sql.

// Rollen-Schlüssel aus der Tabelle rolle (seit dem Rechte-Umbau 2026-11-28
// frei anlegbar, z.B. 'admin', 'hr', 'geschaeftsfuehrer').
export type UserRole = string;

export type Abrechnungsart =
  | 'pauschal'
  | 'lohnsteuerklasse_1'
  | 'sozialversicherungspflichtig'
  // Stufe 3c (2026-11-25): keine App-Lohnsteuer, Netto aus HSC (netto_extern)
  | 'minijob'
  // Stufe 4 (2026-11-25): kurzfristig Beschäftigte im Vertrieb - wie Minijob
  // keine App-Lohnsteuer (die 5,275 % von 'pauschal' gelten nur für
  // Aushilfen in der Landwirtschaft), Netto aus HSC
  | 'kurzfristig';

// Kurzform wie im Altsystem (Nutzer-Vorgabe 2026-08-06) - wirkt sich
// automatisch überall aus, wo diese Labels genutzt werden (Auswahl-Listen,
// Tabellen). Der interne Wert (Abrechnungsart) bleibt unverändert, nur die
// Anzeige wird kürzer.
export const ABRECHNUNGSART_LABELS: Record<Abrechnungsart, string> = {
  pauschal: 'PA',
  lohnsteuerklasse_1: 'StKl 1',
  sozialversicherungspflichtig: 'SV-Pfl.',
  minijob: 'Minijob',
  kurzfristig: 'Kurzfr.',
};

export interface ProfilRechte {
  // 'funktion:L' (lesen) / 'funktion:S' (lesen & schreiben)
  rechte: string[];
  // je Recht die Bereiche (LW/VT) der Rollen, die es geben (Stufe 2)
  rechte_bereich?: Record<string, string[]> | null;
  bereiche: string[];
  admin: boolean;
  angemeldet: boolean;
  buero: boolean;
}

// Rolle als Datensatz (Tabelle rolle, Rechte-Umbau 2026-11-28)
export interface Rolle {
  id: string;
  bezeichnung: string;
  beschreibung: string;
  // Funktion -> 'L' (lesen) / 'S' (lesen & schreiben)
  rechte: Record<string, "L" | "S">;
  alle_rechte: boolean;
  system_admin: boolean;
  bereiche: string[];
  sortierung: number;
}

export interface RechtKatalogEintrag {
  id: string;
  modul: string;
  titel: string;
  unter: string;
  sensibel: boolean;
  nur_lesen: boolean;
  sortierung: number;
}

export interface Profile {
  id: string;
  full_name: string;
  // Hauptrolle (Anzeige). Rechte ergeben sich aus ALLEN Rollen in `rollen`
  // - für Prüfungen immer darf()/istAdmin() aus lib/rollen.ts verwenden,
  // nie Rollennamen vergleichen.
  role: UserRole;
  rollen: UserRole[];
  // Freigegebene Geschäftsbereiche (nur admin änderbar) und die selbst
  // gewählte Ansicht (null = alle freigegebenen), Stufe 2 2026-11-24.
  bereiche?: string[] | null;
  bereich_ansicht?: string | null;
  // Selbst ausgeblendete Menüpunkte (href), reine Anzeige - kein Recht
  // (Nutzer-Vorgabe 2026-11-27).
  menue_ausgeblendet?: string[] | null;
  // Startseite: Größe je Kachel ("G" | "M" | "K" | "aus"), fehlend = Mittel
  // Kachelgrößen {"kasse": "G", ...} + optional "_reihenfolge": [Kachel-IDs]
  startseite?: Record<string, unknown> | null;
  // Vorberechnete Rechte (Tabelle profil_rechte, Rechte-Umbau 2026-11-28),
  // von useProfile() mitgeladen.
  profil_rechte?: ProfilRechte | null;
  aktiv: boolean;
  // UI-Sprache je Nutzer (nicht je Rolle) - siehe lib/i18n.ts. Betrifft
  // nur die Bedienoberfläche, keine Dokumente/Formulare.
  sprache: "de" | "hr";
}

// Feste Kategorie-Liste für Mitarbeiter-Dokumente (Nutzer-Vorgabe) - muss
// synchron mit dem CHECK-Constraint in supabase/schema.sql gehalten werden.
export const DOKUMENT_KATEGORIEN = [
  'Hochzeitsurkunde',
  'Ausweiskopie',
  'Führerschein Kopie',
  'Arbeitsvertrag',
  'Werks- und Mietvertrag',
  'Doppelte Haushaltsführung Bescheinigung',
  'Sonstiges',
] as const;
// Formular "Doppelte Haushaltsführung" und Formular zur Feststellung der
// Versicherungspflicht wurden 2026-08-11 als Upload entfernt: für die
// Anreiseliste-Checkliste werden beide ausschließlich über die jeweilige
// Eingabemaske erfasst (Personal → Lohnsteuer bzw. Sozialversicherung) -
// die erfassten Angaben sind dafür der Nachweis, nicht der Scan.
// "Doppelte Haushaltsführung Bescheinigung" kam 2026-09-17 als eigene, NEUE
// Kategorie zurück (Nutzer-Vorgabe: der Lohnsteuerabzug-Sammelantrag ans
// Finanzamt Bensheim braucht das unterschriebene Original als Anlage) -
// betrifft NICHT die Anreiseliste-Checkliste oben.

export type DokumentKategorie = (typeof DOKUMENT_KATEGORIEN)[number];

// Führerschein-Klassen - nur relevant bei kategorie "Führerschein Kopie".
export const FUEHRERSCHEIN_KATEGORIEN = ['B', 'BE', 'C', 'CE'] as const;
export type FuehrerscheinKategorie = (typeof FUEHRERSCHEIN_KATEGORIEN)[number];

// Verweis auf eine im Storage-Bucket "mitarbeiter-dokumente" abgelegte
// Datei (z.B. Hochzeitsurkunde, Ausweiskopie) - Zugriff nur admin/hr.
export interface EmployeeDocument {
  id: number;
  employee_id: string;
  kategorie: string;
  dateiname: string;
  storage_path: string;
  hochgeladen_von: string | null;
  hochgeladen_am: string;
  fuehrerschein_kategorien: string[] | null;
}

// Schmale, breit zugängliche Sicht (employee_fuehrerschein_kategorien) -
// zeigt nur, DASS und WOFÜR jemand einen Führerschein hat, nicht das
// Dokument selbst (das bleibt admin/hr-only).
export interface FuehrerscheinEintrag {
  employee_id: string;
  fuehrerschein_kategorien: string[];
  hochgeladen_am: string;
}

export interface Employee {
  id: string;
  personal_nr: string;
  // Geschäftsbereich = Rechte-Grenze (Stufe 2, 2026-11-24): 'LW'
  // Landwirtschaft, 'VT' Vertrieb (Personalnummer beginnt mit "V-").
  bereich: string;
  // Minijob (Stufe 3c): von der Rentenversicherungspflicht befreit - nur
  // Dokumentation, das Netto rechnet HSC.
  minijob_rv_befreit?: boolean;
  // Springer (Migration 2026-12-05b): Landwirtschaft, darf im Vertrieb
  // eingeplant werden (nur Einsatzplanung, Lohn bleibt in der Landwirtschaft)
  springer?: boolean;
  gruppe_nr: string | null;
  herkunft: string | null;
  nationalitaet: string | null;
  name: string;
  vorname: string;
  geburtsdatum: string | null;
  ort: string | null;
  land: string | null;
  // Weitere Stammdaten-Felder (in der DB vorhanden, hier optional, da nicht
  // jede select-Abfrage sie mitlädt) - u.a. für die Personalstammkarte.
  strasse?: string | null;
  hausnummer?: string | null;
  plz?: string | null;
  staatsangehoerigkeit?: string | null;
  geschlecht?: "M" | "F" | null;
  familienstand?: Familienstand | null;
  geburtsname?: string | null;
  geburtsort?: string | null;
  hochzeitsdatum?: string | null;
  fuehrerschein_b?: boolean;
  fuehrerschein_c?: boolean;
  notiz?: string | null;
  sozialversicherungsnummer?: string | null;
  steuer_id?: string | null;
  iban?: string | null;
  bic?: string | null;
  zahlungsempfaenger?: string | null;
  stundenlohn: number | null;
  abrechnungsart: Abrechnungsart;
  saison_beginn: string | null;
  saison_ende: string | null;
  aktiv: boolean;
  // Zugehörigkeit zu den Prämien-Erfassungen (Nutzer-Vorgabe 2026-08-09) -
  // unabhängig von gruppe_nr, gepflegt über "Prämien → Gruppenaufteilung".
  praemien_zuckermais: boolean;
  praemien_erdbeeren: boolean;
  praemien_spargel: boolean;
  // Schwarze Liste: dauerhaftes "nicht mehr erwünscht"-Flag, unabhängig vom
  // aktiv-Status. Nur admin/hr sehen diese Felder (siehe grant select in
  // schema.sql).
  schwarze_liste?: boolean;
  schwarze_liste_grund?: string | null;
  schwarze_liste_von?: string | null;
  schwarze_liste_am?: string | null;
  // Bei einem Statuswechsel (z.B. sozialversicherungsfrei ->
  // sozialversicherungspflichtig): Verweis auf die "Vorgänger"-Person
  // (alte Personalnummer), aus der diese Zeile entstanden ist.
  vorgaenger_employee_id?: string | null;
  version?: number;
  // Migration 2026-09-18: private Kontaktdaten + Funktion/Abteilung.
  // "funktion" fließt zusätzlich in den Firmenhandy-Kontakt-Sync ein (vCard
  // TITLE), damit sich ein Kontakt auf dem Handy leichter finden lässt.
  telefon_privat?: string | null;
  email_privat?: string | null;
  funktion?: string | null;
  // Profilbild im privaten Storage-Bucket "mitarbeiter-fotos"
  // (migration_2026-10-22_mitarbeiter_foto.sql) - bisher nur für den
  // Ausweis-Druck genutzt, jetzt auch auf der Personalstammkarte.
  foto_pfad?: string | null;
}

// Jahreshistorie ohne Details: eine Zeile je (Person, Saison-Jahr), gesetzt
// vom Historie-Import. min/max = erste/letzte Saison.
export interface EmployeeSaisonPraesenz {
  employee_id: string;
  saison_jahr: number;
  quelle: string;
  erfasst_am: string;
}

// Detailsicht employee_saison_jahre: eine Zeile je (Person, Saison-Jahr).
export interface EmployeeSaisonJahr {
  employee_id: string;
  saison_jahr: number;
  aus_kartei: boolean;
  aus_erfassung: boolean;
  stunden_gesamt: number | null;
  tage_erfasst: number | null;
}

// Kurzfassung employee_saison_historie_agg für Listen.
export interface EmployeeSaisonHistorieAgg {
  employee_id: string;
  erste_saison: number;
  letzte_saison: number;
  anzahl_saisons: number;
  saisons: number[];
}

// Eintrag der Abschnitts-Historie (saison_abrechnungen) - jeder Eintrag
// setzt die 105-Tage-Uhr der SV-Prüfung zurück. auszahlungsbeleg_id
// gesetzt = echte "Jetzt Abrechnen"-Aktion in der App, NULL = manuell
// nachgetragener historischer Abschnitt (Nutzer-Vorgabe 2026-08-13, siehe
// saison_abrechnung_nachtragen in schema.sql).
export interface SaisonAbrechnung {
  id: number;
  employee_id: string;
  saison_jahr: number;
  abgerechnet_am: string;
  abgerechnet_von: string | null;
  auszahlungsbeleg_id: number | null;
}

// Expliziter Beschäftigungsabschnitt (migration_2026-11-04_beschaeftigungs
// abschnitte.sql) - Anmeldedatum/Abmeldedatum (NULL = läuft noch), einzige
// Quelle der Wahrheit für employee_sv_abschnitte UND für Ersteintritt/
// Austrittsdatum auf der Personalstammkarte. "quelle" sagt, wie der
// Abschnitt entstanden ist (Aktivierung, Reaktivierung, Statuswechsel,
// manuell nachgetragen, oder einmalig aus der alten Ableitung migriert).
export interface EmployeeBeschaeftigungsabschnitt {
  id: number;
  employee_id: string;
  anmeldedatum: string;
  abmeldedatum: string | null;
  quelle: "aktivierung" | "reaktivierung" | "manuell" | "migriert" | "statuswechsel";
  erzeugt_von: string | null;
  erzeugt_am: string;
}

// 90-Tage-/15-Wochen-Prüfung (SV-Freiheit landwirtschaftliche Saisonarbeit,
// OI-004). Reine Tage-/Wochen-Zählung - ersetzt nicht die rechtliche Prüfung
// selbst (eigenes Formular nötig).
export interface SvPruefung {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  abrechnungsart: Abrechnungsart;
  aktiv: boolean;
  saison_jahr: number;
  erster_arbeitstag: string;
  letzter_arbeitstag: string;
  // Summe der Kalendertage ALLER Beschäftigungsabschnitte dieses
  // Kalenderjahres - nicht die Spanne vom ersten bis zum letzten Tag
  // (Nutzer-Recherche 2026-08-11: die 15 Wochen müssen nicht am Stück
  // laufen, alle kurzfristigen Beschäftigungen eines Kalenderjahres werden
  // zusammengerechnet). Ein Abschnitt endet mit einer Abrechnung, siehe
  // employee_sv_pruefung in schema.sql.
  beschaeftigungstage: number;
  // Anzahl der getrennten Beschäftigungsabschnitte (1 = durchgehend).
  anzahl_abschnitte: number;
  // Bisherige Beschäftigungstage in Deutschland laut SV-Fragebogen (bei
  // anderen Arbeitgebern, dieses Kalenderjahr) - rechtlich zählt das
  // Kalenderjahr über ALLE deutschen Arbeitgeber zusammen.
  vorbeschaeftigung_deutschland_tage: number;
  kombinierte_tage: number;
  rest_bis_105_tage: number;
  ueberschritten_105_tage: boolean;
  // Letzter Tag, an dem die Person nach der 15-Wochen-Regel (105
  // Kalendertage) noch SV-frei beschäftigt sein darf.
  austrittsdatum_105_tage: string;
  // Das frühere von austrittsdatum_105_tage und dem Ende des SV-freien
  // Zeitraums laut Angaben.
  austrittsdatum_empfohlen: string | null;
  kritisch: boolean;
  // Sozialversicherungsfreier Zeitraum laut SV-Fragebogen-Angaben
  // (Nutzer-Vorgabe 2026-08-10) - siehe ausführlichen Kommentar in
  // schema.sql bei den sv_freier_zeitraum_*-Funktionen. sv_frei_bis ist
  // null bei offenen Zeiträumen (Rente/Hausmann/Selbstständigkeit).
  sv_frei_von: string | null;
  sv_frei_bis: string | null;
  sv_frei_luecke: boolean;
  sv_frei_luecke_von: string | null;
  sv_frei_luecke_bis: string | null;
  // "Offener Zustand" (Hausfrau/Hausmann, Rente, Selbstständigkeit): dann
  // ist sv_frei_von oben bereits der tatsächliche Arbeitsbeginn statt des
  // reinen Nachweis-Datums aus dem Formular (Nutzer-Korrektur 2026-08-11).
  sv_frei_offen: boolean;
  ueberschritten_sv_frei_beginn: boolean;
  ueberschritten_sv_frei_ende: boolean;
  // Beginn des gerade laufenden (letzten) Abschnitts - anders als
  // erster_arbeitstag (allererster Tag der ganzen Saison, über alle
  // Abschnitte) maßgeblich für die 105-Tage-Berechnung des AKTUELLEN
  // Abschnitts (Nutzer-Vorgabe 2026-08-14: "Die verschiedenen Abschnitte
  // müssen transparent benannt und gerechnet werden").
  aktueller_abschnitt_seit: string;
  // Bugfix 2026-08-15: ob TATSÄCHLICH ein Beschäftigungsabschnitt die
  // deklarierte Lücke (sv_frei_luecke_von/bis) überschneidet - anders als
  // sv_frei_luecke, das nur aussagt, DASS die Angaben eine Lücke enthalten
  // (unabhängig davon, ob je gearbeitet wurde). Ersetzt die frühere,
  // fehleranfällige Prüfung gegen erster_arbeitstag/letzter_arbeitstag
  // (die Spanne über ALLE Abschnitte hinweg, fälschlich "kritisch" bei
  // einer Lücke ZWISCHEN zwei echten Abschnitten ohne tatsächliche
  // Überschneidung).
  ueberschritten_sv_frei_luecke: boolean;
}

// Aus der Sicht employee_sv_abschnitte - ein Beschäftigungsabschnitt
// (getrennt durch je eine Abrechnung, echt oder nachgetragen) je
// Mitarbeiter/Saisonjahr. Bisher nur intern in employee_sv_pruefung
// berechnet, jetzt eigenständig abfragbar für die Tage-Aufschlüsselung
// (Nutzer-Vorgabe 2026-08-15: "Wie sähe das aus?").
export interface SvAbschnitt {
  employee_id: string;
  saison_jahr: number;
  abschnitt_nr: number;
  von: string;
  bis: string;
  tage: number;
}

// Aus der Sicht employee_status_chain (Nutzer-Vorgabe 2026-08-24) -
// verknüpft eine Personalnummer mit ihrer Vorgänger-/Nachfolge-Nummer aus
// einem Statuswechsel (employees.vorgaenger_employee_id), damit z.B. auf
// der Sozialversicherung-Seite sichtbar wird, dass eine als "Überschritten"
// markierte, inzwischen inaktive Nummer per Statuswechsel korrekt auf
// sozialversicherungspflichtig umgestellt wurde, statt wie ein weiterhin
// offenes Problem zu wirken.
export interface EmployeeStatusChain {
  employee_id: string;
  vorheriger_status: string | null;
  aktueller_status_seit: string | null;
  nachfolger_personal_nr: string | null;
  nachfolger_status: string | null;
  nachfolger_seit: string | null;
  // Eigener Beschäftigungsbeginn dieser Personalnummer, unabhängig davon,
  // ob sie selbst eine Nachfolge-Nummer ist - für die "von...bis"-Anzeige
  // auf einer per Statuswechsel abgelösten Nummer (Nutzer-Vorgabe
  // 2026-08-24).
  eigener_erster_arbeitstag: string | null;
}

// Aus der Sicht audit_log_ansicht (Änderungsprotokoll) - siehe schema.sql.
// before_data/after_data enthalten den kompletten Datensatz vorher/nachher;
// die geänderten Felder werden erst in der Anzeige daraus ermittelt.
export interface AuditLogEintrag {
  id: number;
  occurred_at: string;
  actor_id: string | null;
  actor_name: string | null;
  entity: string;
  entity_id: string;
  action: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  betroffene_employee_id: string | null;
}

// Aus der Sicht anreiseliste_offen_arbeitend: Personen, die bereits
// arbeiten, obwohl ihr Anreiselisten-Status noch offen ist
// (Nutzer-Vorgabe 2026-08-11). Siehe schema.sql.
export interface AnreiselisteOffenArbeitend {
  kandidat_id: string;
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  herkunft: string | null;
  aktiv: boolean;
  erster_arbeitstag: string;
  letzter_arbeitstag: string;
  tage_seit_arbeitsbeginn: number;
  arbeitsvertrag_fehlt: boolean;
  sv_fragebogen_offen: boolean;
  buskosten_fehlen: boolean;
  ausweiskopie_fehlt: boolean;
  fuehrerschein_fehlt: boolean;
  hochzeitsurkunde_fehlt: boolean;
  dhh_angaben_fehlen: boolean;
  schulungsliste_fehlt: boolean;
}

// Aus der Sicht employee_urlaubstage - Urlaubstage-Anspruch (2 je vollem
// Kalendermonat der Beschäftigung) vs. tatsächlich genommene "U"-Tage,
// siehe ausführlichen Kommentar in schema.sql.
export interface EmployeeUrlaubstage {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  aktiv: boolean;
  saison_jahr: number;
  erster_eintrag: string;
  letzter_eintrag: string;
  u_tage: number;
  volle_kalendermonate: number;
  urlaubsanspruch_tage: number;
  ueberzogen: boolean;
  // Umgekehrte Richtung (2026-08-20) - offener Resturlaub, bei einer
  // bereits inaktiven Person praktisch eine Abgeltungspflicht.
  resturlaub_tage: number;
  zu_wenig_genommen: boolean;
}

// arbeitstage_serie_uebersicht - eine Zeile je zusammenhängender Arbeits-
// serie (>= 7 Tage) einer aktiven Person; siehe
// supabase/migration_2026-09-19_arbeitstage_serie.sql +
// migration_2026-10-14_arbeitstage_serie_ersatzausgleich.sql.
export interface ArbeitstageSerie {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  aktiv: boolean;
  serie_von: string;
  serie_bis: string;
  serie_tage: number;
  laeuft_noch: boolean;
  // Reine Schwere-Einstufung nach Seriendauer (>=14 'rot', sonst 'gelb') -
  // NICHT, ob noch Handlungsbedarf besteht (siehe arbeitsserieGesamtstatus
  // in lib/controlling.ts, das zusätzlich ersatzausgleich einbezieht).
  ampel: "gruen" | "gelb" | "rot";
  // ab 7 Tagen gesetzt (bis 20; ab 21 kein legaler Ausgleich mehr möglich):
  ersatz_fenster_bis: string | null;
  ersatz_freie_tage: number | null;
  // Soll: 7-13 Tage -> >=1 freier Tag, 14-20 Tage -> >=2 freie Tage, jeweils
  // in den 7 Kalendertagen nach serie_bis. "kein_ausgleich" = ab 21 Tagen am
  // Stück, kein legaler Ersatzausgleich mehr möglich (nicht heilbarer
  // Verstoß).
  ersatzausgleich:
    | "erfuellt"
    | "offen"
    | "fehlt"
    | "kein_ausgleich"
    | null;
}

// arbeitstage_bearbeitung_lock - Beratungssperre für das Controlling-
// Wochenraster ("Arbeitstage am Stück" -> Bearbeiten). Siehe
// supabase/migration_2026-09-22_arbeitstage_bearbeitung_lock.sql.
export interface ArbeitstageBearbeitungLock {
  employee_id: string;
  gesperrt_von: string;
  gesperrt_am: string;
  zuletzt_gesehen: string;
}

// Ein Frageblock 8 - Zeile ("Bisherige Beschäftigungen im laufenden
// Kalenderjahr") - rein dokumentierend, siehe schema.sql.
export interface SvFragebogenVorbeschaeftigung {
  id?: number;
  von: string;
  bis: string;
  wochenstunden: number | null;
  taetigkeit: string;
  arbeitgeber: string;
}

// Ein SV-Fragebogen-Datensatz - ein Datensatz je Person UND Saison-Jahr
// (siehe schema.sql, Nutzer-Vorgabe 2026-08-08: Vorjahresvergleich nötig).
export interface SvFragebogen {
  id: number;
  employee_id: string;
  saison_jahr: number;

  beschaeftigt_heimatland: boolean | null;
  beschaeftigt_firma: string | null;
  beschaeftigt_taetigkeit: string | null;
  bezahlter_urlaub: boolean | null;
  bezahlter_urlaub_von: string | null;
  bezahlter_urlaub_bis: string | null;
  unbezahlter_urlaub: boolean | null;
  unbezahlter_urlaub_von: string | null;
  unbezahlter_urlaub_bis: string | null;
  freistellung: boolean | null;
  freistellung_von: string | null;
  freistellung_bis: string | null;
  freistellung_grund: string | null;

  selbststaendig: boolean | null;
  selbststaendig_seit: string | null;
  selbststaendig_taetigkeit: string | null;

  arbeitslos: boolean | null;
  arbeitslos_seit: string | null;
  arbeitsamt_name: string | null;
  arbeitsamt_aktenzeichen: string | null;

  schule_studium: boolean | null;
  schule_seit: string | null;
  schule_name: string | null;
  schule_ende: string | null;
  schulferien_waehrend_beschaeftigung: boolean | null;
  schulferien_von: string | null;
  schulferien_bis: string | null;

  rente: boolean | null;
  rente_seit: string | null;
  rente_art: string | null;
  rente_traeger: string | null;

  hausmann: boolean | null;
  hausmann_seit: string | null;

  lebensunterhalt_sonstiges: string | null;

  // Wahlweise als Tage-Zahl ODER als Zeitraum erfassbar (Nutzer-Vorgabe
  // 2026-08-11) - bei vollständigem Zeitraum hat dieser Vorrang, die Tage
  // werden daraus berechnet (siehe vorbeschaeftigung_deutschland_tage_
  // effektiv in SvFragebogenAuswertung).
  vorbeschaeftigung_deutschland_tage: number | null;
  vorbeschaeftigung_deutschland_von: string | null;
  vorbeschaeftigung_deutschland_bis: string | null;
  vorbeschaeftigung_deutschland_arbeitgeber: string | null;
  ausgeloest_durch_lohnprogramm_hinweis: boolean;

  // Bogen wurde bereits geprüft, ist aber nicht verwertbar (fehlende
  // Angaben, unleserlich, fehlende Bestätigung) - zählt automatisch als
  // "nicht bestanden", siehe sv_fragebogen_auswertung.
  unvollstaendig_fehlerhaft: boolean;
  unvollstaendig_fehlerhaft_grund: string | null;

  ausgefuellt_am: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Aus der Sicht sv_fragebogen_auswertung (fügt "bestanden" und den
// abgeleiteten SV-freien Zeitraum hinzu, siehe schema.sql).
export interface SvFragebogenAuswertung extends SvFragebogen {
  bestanden: boolean;
  sv_frei_von: string | null;
  sv_frei_bis: string | null;
  sv_frei_luecke: boolean;
  sv_frei_luecke_von: string | null;
  sv_frei_luecke_bis: string | null;
  // "Offener Zustand" (Hausfrau/Hausmann, Rente, Selbstständigkeit): dann
  // ist sv_frei_von hier nur das Nachweis-Datum aus dem Formular, NICHT der
  // Beginn des SV-freien Zeitraums - der ist der tatsächliche
  // Arbeitsbeginn (siehe SvPruefung.sv_frei_von, dort korrekt eingesetzt).
  sv_frei_offen: boolean;
  // Effektive Tage-Zahl der Vorbeschäftigung: bevorzugt aus dem Zeitraum
  // von/bis berechnet, sonst die direkt eingetragene Zahl (0, wenn beides
  // leer ist). Das ist der Wert, der in die 15-Wochen-Grenze einfließt.
  vorbeschaeftigung_deutschland_tage_effektiv: number;
}

// "Bestätigung für den Nachweis der doppelten Haushaltsführung" - analog
// zum SV-Fragebogen ein Datensatz je Person UND Saison-Jahr. Name/
// Geburtsdatum/Adresse stehen schon auf Employee, bewusst nicht dupliziert.
export type Familienstand =
  | 'verheiratet'
  | 'ledig'
  | 'verwitwet'
  | 'geschieden_getrennt';

export const FAMILIENSTAND_LABELS: Record<Familienstand, string> = {
  verheiratet: 'Verheiratet',
  ledig: 'Ledig',
  verwitwet: 'Verwitwet',
  geschieden_getrennt: 'Geschieden/getrennt lebend',
};

// Nur relevant, wenn Familienstand ungleich "verheiratet" ist (siehe
// Formular).
export type Wohnsituation =
  | 'eigentuemer_mieter'
  | 'lebenspartner'
  | 'andere_verwandte'
  | 'keine_angabe';

export const WOHNSITUATION_LABELS: Record<Wohnsituation, string> = {
  eigentuemer_mieter: 'Eigentümer/Mieter der Wohnung',
  lebenspartner: 'Wohnt bei Lebenspartner(in)',
  andere_verwandte: 'Wohnt bei anderen Verwandten',
  keine_angabe: 'Keine Angabe möglich',
};

// Verfahrensstand des Lohnsteuerabzug-Antrags beim Finanzamt
// (Nutzer-Vorgabe 2026-08-11, ersetzt das frühere Ja/Nein "antrag_gestellt").
// WICHTIG: das Ausfüllen des Formulars "Doppelte Haushaltsführung" ist noch
// KEIN gestellter Antrag - dieser Status wird immer manuell gesetzt.
export type LohnsteuerStatus =
  | 'kein_antrag'
  | 'antrag_gestellt'
  | 'freibetrag_erteilt'
  | 'kein_freibetrag';

export const LOHNSTEUER_STATUS_LABELS: Record<LohnsteuerStatus, string> = {
  kein_antrag: 'Kein Antrag',
  antrag_gestellt: 'Antrag gestellt',
  freibetrag_erteilt: 'Freibetrag erteilt',
  kein_freibetrag: 'Kein Freibetrag',
};

export interface DoppelteHaushaltsfuehrung {
  id: number;
  employee_id: string;
  saison_jahr: number;
  familienstand: Familienstand | null;
  wohnsituation: Wohnsituation | null;
  lohnsteuer_status: LohnsteuerStatus;
  antrag_gestellt_am: string | null;
  ausgefuellt_am: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Lohnsteuerabzug-Sammelantrag (Nutzer-Vorgabe 2026-09-17): erzeugt die vom
// Finanzamt Bensheim vorgegebene Excel-Vorlage aus den Personaldaten. Ein
// Antrag bündelt mehrere Personen (Positionen) für ein Steuerjahr, siehe
// lohnsteuerantrag/lohnsteuerantrag_position in schema.sql.
export type LohnsteuerantragStatus = 'entwurf' | 'bereit' | 'verschickt';

export const LOHNSTEUERANTRAG_STATUS_LABELS: Record<
  LohnsteuerantragStatus,
  string
> = {
  entwurf: 'Entwurf',
  bereit: 'Bereit zum Versand',
  verschickt: 'Verschickt',
};

export type LohnsteuerantragErgebnis = 'offen' | 'genehmigt' | 'abgelehnt';

export const LOHNSTEUERANTRAG_ERGEBNIS_LABELS: Record<
  LohnsteuerantragErgebnis,
  string
> = {
  offen: 'Offen',
  genehmigt: 'Genehmigt',
  abgelehnt: 'Abgelehnt',
};

export interface Lohnsteuerantrag {
  id: number;
  jahr: number;
  // Antragstellende Firma (Stufe 3a) - eigene Steuernummer je Firma
  firma: string | null;
  status: LohnsteuerantragStatus;
  erstellt_von: string | null;
  erstellt_am: string;
  verschickt_von: string | null;
  verschickt_am: string | null;
  notiz: string | null;
  version: number;
  updated_at: string;
}

export interface LohnsteuerantragPosition {
  id: number;
  antrag_id: number;
  employee_id: string;
  aufenthalt_von: string;
  aufenthalt_bis: string;
  an_abreisetage: number;
  eigener_hausstand: boolean;
  gefahrene_km: number;
  unterkunftskosten: number;
  sonstige_werbungskosten: number;
  vorherige_zeitraeume: string | null;
  tage: number;
  verpflegungsmehraufwand: number;
  fahrtkosten_absetzbar: number;
  werbungskosten_gesamt: number;
  pauschbetrag_anteilig: number;
  freibetrag_beantragt: number;
  ergebnis: LohnsteuerantragErgebnis;
  bescheid_freibetrag: number | null;
  bescheid_gueltig_von: string | null;
  bescheid_gueltig_bis: string | null;
  bescheid_datum: string | null;
  bescheid_notiz: string | null;
  erstellt_am: string;
}

export interface WorkEntry {
  id: number;
  employee_id: string;
  datum: string;
  stunden: number | null;
  markierung: string | null;
  notiz: string | null;
  // Arbeitszeiten "HH:MM:SS" (optional, migration_2026-10-15)
  vm_von?: string | null;
  vm_bis?: string | null;
  nm_von?: string | null;
  nm_bis?: string | null;
  version: number;
}

export interface SeasonSummaryRow {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  gruppe_nr: string | null;
  abrechnungsart: Abrechnungsart;
  aktiv: boolean;
  abgerechnet_am: string | null;
  // Eingefrorener Stand von season_summary zum Zeitpunkt des Abrechnens
  // (dieselben Feldnamen wie diese Zeile selbst) - null, solange nicht
  // abgerechnet.
  snapshot: Record<string, number | string | null> | null;
  saison_jahr: number;
  gesamt_stunden: number;
  anwesenheitstage: number;
  praemien_summe: number;
  basis_brutto: number;
  bruttolohn: number;
  abzug_verpflegung: number;
  abzug_wohnen: number;
  vorschuss_summe: number;
  // Vorfinanzierte Heimreise (bus_hin + bus_rueck aus season_bonuses) -
  // wird wie ein Vorschuss abgezogen, aber separat ausgewiesen.
  bus_kosten: number;
  // Kautionen bei bevorstehender Abreise, ebenfalls wie ein Vorschuss
  // abgezogen, aber separat ausgewiesen. Rückzahlung nach Kontrolle läuft
  // außerhalb der App (bar).
  fahrer_kaution: number;
  zimmer_kaution: number;
  auszahlungsbeleg_id: number | null;
  lohnsteuer_pauschal: number;
  // Nur bei abrechnungsart 'lohnsteuerklasse_1'/'sozialversicherungspflichtig'
  // - von Hand eingetragener Netto-Betrag aus dem externen Lohnprogramm
  // (entspricht Sheet "Summen", Spalte BA "Netto-Summe (HSC)").
  netto_extern: number | null;
  // netto = Bruttolohn - Lohnsteuer (bei 'pauschal') bzw. = netto_extern.
  // auszahlungsbetrag = netto - Verpflegung - Unterkunft - Vorschüsse.
  // Beide NULL, solange netto_extern bei nicht-pauschalen Fällen fehlt.
  netto: number | null;
  auszahlungsbetrag: number | null;
  // Arbeitskleidung (Hose/Jacke/Stiefel, Anzahl × Satz aus
  // verpflegungssaetze) - wie Buskosten/Kautionen abgezogen, aber separat
  // ausgewiesen.
  kleidung_betrag: number;
  // Anzahl Tage ohne Verpflegungsabzug innerhalb der Saison (2026-08-19,
  // z.B. Kantine noch nicht geöffnet) - reduziert nur abzug_verpflegung,
  // nicht anwesenheitstage/abzug_wohnen.
  verpflegungsfreie_tage: number;
  // "Zulage €" aus dem Zulagenkonto - bereits in bruttolohn enthalten, hier
  // nur zur separaten Anzeige. Seit 2026-11-16 ("Zulagenkonto ist immer
  // Lohn"): bereits eingefrorene Beträge PLUS der noch offene Saldo ×
  // hinterlegter Stundenlohn.
  stundenkonto_auszahlung_betrag: number;
}

// Zulagenkonto (2026-08-20): laufendes Konto je Mitarbeiter/Saison-Jahr für
// Überstunden & Co., unabhängig vom gewählten Datum auf der
// Stundenerfassung pflegbar. Bewegungs-Log statt Einzelfeld, siehe
// schema.sql.
// Zulagenkonto - feste Euro-Beträge (Vorschlag #13, Migration 2026-12-11e).
// Zählen 1:1 zur Zulage im Monat des Datums; nur über zulagenkonto_euro_buchen.
export interface ZulagenkontoEuro {
  id: number;
  employee_id: string;
  saison_jahr: number;
  datum: string;
  betrag: number;
  grund: string;
  erstellt_von: string | null;
  erstellt_am: string;
}

export interface StundenkontoBewegung {
  id: number;
  employee_id: string;
  saison_jahr: number;
  datum: string;
  stunden: number;
  art: "Gutschrift" | "Korrektur" | "Freizeitausgleich" | "Auszahlung";
  notiz: string | null;
  erstellt_von: string | null;
  erstellt_am: string;
  // Nutzer-Vorgabe 2026-08-28: nur bei art "Auszahlung" befüllt - der bei
  // der Umwandlung tatsächlich berechnete Betrag, nötig für eine exakte
  // Stornierung (stundenkonto_auszahlung_stornieren).
  betrag: number | null;
  storniert: boolean;
  // 2026-11-16: false nur bei Buchungen von VOR der Pflichtdatum-
  // Umstellung - ihr Datum muss spätestens beim Abrechnen bestätigt oder
  // nachgetragen werden (stundenkonto_datum_setzen).
  datum_bestaetigt: boolean;
  // true bei der Rückbuchungs-"Korrektur" einer stornierten Umwandlung -
  // reine Umbuchung, zählt nicht in der Monatszuordnung.
  ist_storno: boolean;
}

// Aus der Sicht employee_stundenkonto_saldo - aktueller Kontostand.
export interface EmployeeStundenkontoSaldo {
  employee_id: string;
  saison_jahr: number;
  saldo: number;
}

// Monats-Ansicht für den Monatsfilter auf der Lohnübersicht (Monats-
// abschluss-Kontrolle) - bewusst getrennt von SeasonSummaryRow: enthält
// KEINE Saison-Prämien (Akkord/Fahrer-Zulage/Erdbeer-/Spargel-Prämie), da
// diese nur einmal pro Saison erfasst werden, nicht pro Monat.
// basis_brutto = nur Stunden × Stundenlohn für den jeweiligen Monat.
export interface SeasonSummaryMonatRow {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  gruppe_nr: string | null;
  aktiv: boolean;
  saison_jahr: number;
  monat: number;
  gesamt_stunden: number;
  anwesenheitstage: number;
  // Letzter Tag im Monat mit Eintrag (Stunden oder Markierung) - für die
  // "möglicherweise unvollständig"-Warnung. null, wenn die Person in dem
  // Monat nur eine Zulagenkonto-Buchung hat, aber keinen Stundeneintrag.
  letzter_eintrag: string | null;
  basis_brutto: number;
  abzug_verpflegung: number;
  abzug_wohnen: number;
  // Für die druckbare Monatsliste der Buchhaltung (Herkunft statt Gruppe).
  herkunft: string | null;
  // Zulagenkonto-Buchungen mit Datum in diesem Monat (2026-11-16) - Stunden
  // und Stunden × Stundenlohn ("Zulage €"). Kann negativ sein
  // (Freizeitausgleich/Korrektur).
  stundenkonto_stunden: number;
  stundenkonto_betrag: number;
  // Tagesprämien mit Datum in diesem Monat (Sicht praemie_monat, 2026-11-28),
  // im Client dazugemischt. Spargel nur freigegebene Tage.
  spargel_praemie?: number;
  erdbeeren_praemie?: number;
  zuckermais_praemie?: number;
}

// Monatsabschluss (periods-Tabelle): sperrt/entsperrt die Stundenerfassung
// für einen Saison-Monat. Wiederöffnen braucht einen Pflichtgrund (wie
// Storno/Vorschuss-Korrektur).
export interface Period {
  saison_jahr: number;
  monat: number;
  // Seit 2026-12-11 (Vorschlag #27): Abschluss je Geschäftsbereich (LW/VT)
  bereich: string;
  gesperrt: boolean;
  gesperrt_von: string | null;
  gesperrt_am: string | null;
  entsperrt_von: string | null;
  entsperrt_am: string | null;
  entsperrt_grund: string | null;
}

export interface AuszahlungsbelegSummary {
  id: number;
  belegnummer: string;
  saison_jahr: number;
  zahlungsart: string;
  erstellt_am: string;
  erstellt_von: string | null;
  anzahl_personen: number;
  summe_auszahlungsbetrag: number | null;
  // Ersetzt das frühere "weicht_ab" (2026-08-21): ein historischer Beleg
  // ist jetzt unveränderlich (siehe auszahlungsbeleg_zeilen in
  // schema.sql), ein "weicht von der Live-Berechnung ab"-Vergleich ergibt
  // dafür keinen Sinn mehr. Zeigt stattdessen, ob mindestens eine Zeile
  // dieses Belegs ein Differenzbeleg ist (Person war für diese Saison
  // schon einmal abgerechnet).
  enthaelt_differenz: boolean;
}

// Eine Zeile aus auszahlungsbeleg_zeilen (Auszahlungen-Seite) - inhaltlich
// wie SeasonSummaryRow (zeile hat dieselben Feldnamen und wird 1:1 als
// "snapshot" durchgereicht, damit anzeige() unverändert funktioniert),
// zusätzlich ist_differenz: true, wenn diese Zeile nicht den vollen
// Saison-Betrag zeigt, sondern nur die Differenz seit einer früheren
// Abrechnung derselben Person/Saison (siehe schema.sql).
export interface AuszahlungsbelegZeile extends SeasonSummaryRow {
  ist_differenz: boolean;
}

// Log-Eintrag für eine nachträgliche Korrektur eines bestätigten
// Vorschuss-Betrags (wer/wann/Differenz/Grund) - beeinflusst den
// Kassenbestand, da advances.betrag live in die Saldo-Berechnung einfließt.
export interface Kassenbewegung {
  id: number;
  zeitstempel: string;
  art: string;
  belegnummer: string;
  delta: number;
  zahlungsart: string | null;
  bearbeiter_id: string | null;
  hinweis: string | null;
}

// Aus der schmalen, breit zugänglichen Sicht "profile_namen" - zeigt nur
// den Namen, nicht role/aktiv (profiles selbst lässt jeden nur die eigene
// Zeile lesen).
export interface ProfilName {
  id: string;
  full_name: string;
}

// Ein Vorschuss-Eintrag für die "Suche"-Seite (schmale, breit zugängliche
// Sicht - kein Bearbeiter/keine Belegnummer wie in der vollen
// advances-Tabelle, Begründung aber bewusst mit dabei).
export interface VorschussHistorieEintrag {
  employee_id: string;
  datum: string;
  betrag: number;
  zahlungsart: string;
  begruendung: string | null;
  storniert: boolean;
  // Vorschussart (2026-08-18) - 'Vorschuss' oder 'Strafe/Rechnung'.
  art: string;
  // Nur für Rollen mit Vorschuss-Rechten befüllt, siehe
  // employee_vorschuss_historie in schema.sql.
  beleg_storage_path: string | null;
  beleg_dateiname: string | null;
}

// Bus/Kaution(en)/Arbeitskleidung je Mitarbeiter+Saison-Jahr - für die
// "Suche"-Seite, dort als "Auslage"-Positionen unter Vorschüsse aufgeführt
// (2026-08-18). Aus der schmalen Sicht employee_auslagen_historie
// (season_bonuses/verpflegungssaetze selbst sind per RLS eingeschränkt).
export interface EmployeeAuslagenHistorie {
  employee_id: string;
  saison_jahr: number;
  bus_kosten: number;
  fahrer_kaution: number;
  zimmer_kaution: number;
  kleidung_hose_betrag: number;
  kleidung_jacke_betrag: number;
  kleidung_stiefel_betrag: number;
}

export interface VerpflegungsSatz {
  saison_jahr: number;
  verpflegung: number;
  wohnen: number;
  mindestlohn: number | null;
  // Arbeitskleidung-Preise je Stück - nur Hose/Jacke/Stiefel werden
  // berechnet, siehe schema.sql.
  kleidung_hose: number | null;
  kleidung_jacke: number | null;
  kleidung_stiefel: number | null;
  // Minijob-Grenze €/Monat (Stufe 3c) - Warnung in der Lohnübersicht
  minijob_grenze?: number | null;
}

// Auftraggeber-Konto für den SEPA-Überweisungs-Export bei Vorschüssen
// (Nutzer-Vorgabe 2026-08-25) - Singleton-Zeile, siehe firmen_bankdaten in
// schema.sql.
// Firma (Stufe 3a, 2026-11-24): Mömmel Agrar (MA, Standard Landwirtschaft),
// Mönich Landwirtschaft (ML), Mönich Direkt (MD, Vertrieb). Ersetzt die
// Einzeile firmen_bankdaten (gleiche Felder) als SEPA-Auftraggeber und
// Absender des Lohnsteuer-Antrags.
export interface Firma {
  kuerzel: string;
  name: string;
  bereich: string;
  ist_standard: boolean;
  iban: string | null;
  bic: string | null;
  steuernummer: string | null;
  strasse: string | null;
  hausnummer: string | null;
  plz: string | null;
  ort: string | null;
  lohn_kassenbuch_id: number | null;
  reihenfolge: number;
  // false = historische Firma (z.B. Anita Mönich) - nicht für neue
  // Zuordnungen anbieten (Stufe 4)
  aktiv?: boolean;
}

// Firma einer Person in einer Saison (ohne Eintrag: Standard-Firma des
// Bereichs, siehe firma_fuer() in der Datenbank / lib/firmen.ts).
export interface EmployeeSaison {
  employee_id: string;
  saison_jahr: number;
  firma: string;
}

export interface FirmenBankdaten {
  id: number;
  name: string;
  iban: string | null;
  bic: string | null;
  // Steuernummer/Anschrift (Nutzer-Vorgabe 2026-09-17) - für den
  // Lohnsteuerabzug-Sammelantrag (Finanzamt Bensheim).
  steuernummer: string | null;
  strasse: string | null;
  hausnummer: string | null;
  plz: string | null;
  ort: string | null;
  updated_by: string | null;
  updated_at: string;
}

// Vermerk "SEPA-Datei schon erzeugt" je Vorschuss-/Auszahlungsbeleg
// (Migration 2026-10-07).
export interface SepaExport {
  art: "vorschuss" | "auszahlung";
  beleg_id: number;
  zuletzt_erzeugt_am: string;
  zuletzt_erzeugt_von: string | null;
  anzahl: number;
  summe: number;
}

export const KULTUREN = ["zuckermais", "erdbeeren", "spargel"] as const;
export type Kultur = (typeof KULTUREN)[number];
export const KULTUR_LABELS: Record<Kultur, string> = {
  zuckermais: "Zuckermais",
  erdbeeren: "Erdbeeren",
  spargel: "Spargel",
};

export interface Arbeitsgruppe {
  gruppe_nr: string;
  bereich: string;
  bezeichnung: string;
  reihenfolge: number;
  kultur: Kultur | null;
}

export interface Geschaeftsbereich {
  kuerzel: string;
  bezeichnung: string;
  personalnummer_praefix: string;
  reihenfolge: number;
}

// Sätze je Bereich (Stufe 3c) - nur für Bereiche außer Landwirtschaft;
// ohne Eintrag gelten die Sätze aus verpflegungssaetze.
export interface BereichSatz {
  saison_jahr: number;
  bereich: string;
  verpflegung: number | null;
  wohnen: number | null;
  kleidung_hose: number | null;
  kleidung_jacke: number | null;
  kleidung_stiefel: number | null;
}

// Zeitraum OHNE Verpflegung bzw. OHNE Unterkunft (Stufe 3c) - an diesen
// Anwesenheitstagen wird der jeweilige Abzug nicht berechnet.
export interface AbzugAusnahme {
  id: number;
  employee_id: string;
  art: 'verpflegung' | 'unterkunft';
  von: string;
  bis: string | null;
  notiz: string | null;
}

export interface Herkunft {
  wert: string;
  reihenfolge: number;
}

export interface Advance {
  id: number;
  belegnummer: string;
  datum: string;
  datum_kassenbuch: string;
  betrag: number;
  empfaenger_text: string | null;
  bearbeiter_id: string | null;
  begruendung: string | null;
  // Person (z.B. Gruppenleiter), der das Geld zur Verteilung übergeben
  // wird - erscheint auf dem separaten Übergabe-Beleg beim Drucken.
  uebergeben_an: string | null;
  zahlungsart: string;
  storniert: boolean;
  storno_grund: string | null;
  // Vorschussart (2026-08-18) - 'Vorschuss' oder 'Strafe/Rechnung'. Bei
  // Strafe/Rechnung ist zahlungsart immer 'N/A' (kein Geld fließt, siehe
  // schema.sql) und beleg_* enthält das hochgeladene Nachweis-Dokument.
  art: string;
  beleg_dateiname: string | null;
  beleg_storage_path: string | null;
}

// Ein Empfänger innerhalb eines Vorschusses, mit seinem individuellen Anteil
// (für die Auszahlungsliste zum Ausdrucken).
export interface AdvanceRecipientDetail {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  anteil: number;
  // Nur bei Zahlungsart "BÜ" (Überweisung) befüllt - Schnappschuss der
  // Kontodaten zum Zeitpunkt der Erfassung (Nutzer-Vorgabe 2026-08-14).
  zahlungsempfaenger?: string | null;
  iban?: string | null;
  bic?: string | null;
}

// Arbeitskleidung (Nutzer-Vorgabe 2026-08-24: Datumsstempel + Größen +
// "lebender" Lagerbestand statt einer überschreibbaren Gesamtzahl je
// Person/Saison). Ersetzt EmployeeKleidungAusgabe/employee_kleidung_ausgabe.
export type KleidungTyp = "Hose" | "Jacke" | "Stiefel";

// Ein Eintrag aus dem Ausgabe-Log kleidung_ausgaben - eine Zeile je
// tatsächlicher Ausgabe, storniert statt gelöscht (wie Vorschüsse).
export interface KleidungAusgabe {
  id: number;
  employee_id: string;
  saison_jahr: number;
  typ: KleidungTyp;
  groesse: string;
  anzahl: number;
  datum: string;
  bearbeiter_id: string | null;
  storniert: boolean;
  storno_grund: string | null;
}

// Anfangsbestand je Saison/Typ/Größe aus kleidung_lagerbestand - der
// aktuelle Bestand wird im Frontend live berechnet (Anfangsbestand minus
// Summe aller nicht stornierten kleidung_ausgaben), nie gespeichert.
export interface KleidungLagerbestand {
  saison_jahr: number;
  typ: KleidungTyp;
  groesse: string;
  anfangsbestand: number;
  updated_by: string | null;
  updated_at: string;
}

// Prämien (Nutzer-Vorgabe 2026-08-09) - Menüpunkt mit Untermenüs Spargel/
// Erdbeeren/Zuckermais, ersetzt schrittweise die bisherigen Excel-Dateien.
// Norm/Preis ändern sich im Saisonverlauf, daher mit "gültig ab"
// versioniert statt eines festen Werts pro Jahr.
export interface ZuckermaisSatz {
  id: number;
  gueltig_ab: string;
  norm_kolben_pro_stunde: number;
  kolben_pro_kiste: number;
  satz_pro_kolben: number;
  erstellt_von: string | null;
  erstellt_am: string;
}

export interface ZuckermaisRohdatenEintrag {
  id: number;
  employee_id: string;
  datum: string;
  kisten: number;
  stunden: number;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
  version: number;
  // Prämie stornieren (Nutzer-Vorgabe 2026-09-08) - Kisten/Stunden bleiben,
  // die Tagesprämie fällt auf 0. Grund ist Pflicht, erscheint in der Suche.
  praemie_storniert: boolean;
  storno_grund: string | null;
  storno_am: string | null;
  storno_von: string | null;
}

// Aus der Sicht zuckermais_praemie_tag - Rohdaten-Zeile plus dem am
// jeweiligen Tag gültigen Satz und der berechneten Tagesprämie.
export interface ZuckermaisPraemieTag {
  id: number;
  employee_id: string;
  datum: string;
  kisten: number;
  stunden: number;
  norm_kolben_pro_stunde: number | null;
  kolben_pro_kiste: number | null;
  satz_pro_kolben: number | null;
  kolben: number;
  praemie: number;
  // Spiegelbild der Prämie (Nutzer-Vorgabe 2026-08-23/25) - derselbe Satz,
  // nur wenn UNTER statt ÜBER der Norm gearbeitet wurde.
  negativpraemie: number;
  // Prämie storniert (Nutzer-Vorgabe 2026-09-08) - praemie ist dann 0, hier
  // der Grund für die Auskunft an den Mitarbeiter (Suche).
  praemie_storniert: boolean;
  storno_grund: string | null;
  storno_am: string | null;
}

// Aus der Sicht zuckermais_statistik_tag - Tagesstatistik über alle
// Mitarbeiter (Menüpunkt "Statistik", Nutzer-Vorgabe 2026-08-09).
export interface ZuckermaisStatistikTag {
  datum: string;
  summe_kisten: number;
  summe_kolben: number;
  summe_stunden: number;
  summe_praemie: number;
  // Summe Negativprämie für diesen Tag (Nutzer-Vorgabe 2026-08-25).
  summe_negativpraemie: number;
  kolben_pro_stunde: number | null;
  kosten_pro_kolben: number | null;
  // Stunden aus der allgemeinen Stundenerfassung der Zuckermais-Gruppen
  // (Einstellungen → Arbeitsgruppen), Nutzer-Vorgabe 2026-08-12.
  gruppen_stunden: number | null;
  kosten_pro_kolben_gruppen: number | null;
  mindestlohn: number | null;
}

// Vermerkt, dass die Zuckermais-Tagesliste für einen Tag schon gedruckt
// wurde (Nutzer-Vorgabe: Symbol in Prämien-Erfassung + Statistik).
export interface ZuckermaisDruck {
  datum: string;
  zuletzt_gedruckt_am: string;
  zuletzt_gedruckt_von: string | null;
}

// Qualitätskontrolle Halle (Nutzer-Vorgabe 2026-09-09) - Menüpunkt
// "Erntewirtschaft → Qualität". Eine Stichprobe von (i.d.R.) 20 Kolben aus
// einer fertigen Kiste, mit Foto, mehrmals pro Tag möglich.
export type QsKultur = "zuckermais" | "erdbeeren" | "spargel";
export type QsSchicht = "vormittag" | "nachmittag";

export interface QsKontrolle {
  id: number;
  kultur: QsKultur;
  datum: string;
  zeitpunkt: string;
  schicht: QsSchicht | null;
  kolben_gesamt: number;
  kolben_io: number;
  fehler_notiz: string | null;
  foto: string | null; // JPEG-data-URL, client-verkleinert
  erfasst_von: string | null;
  erfasst_am: string;
  updated_at: string;
}

// Digitale Strichliste Zuckermais-Halle (Nutzer-Vorgabe 2026-09-10, auf
// Tagesebene vereinfacht 2026-09-14): je Person und Tag die an der
// Kistenannahme in die Nacharbeit gegangenen Kisten. "i.O." wird NICHT
// erfasst, sondern aus den Prämien-Kisten des Tages abgeleitet (siehe
// ZuckermaisAnnahmeQuote) - vorher war das dieselbe Zahl zweimal von Hand
// eingetippt. Papierblatt bleibt nach Vormittag/Nachmittag getrennt das
// Arbeitsblatt, hier kommt am Tagesende nur die Nacharbeits-Summe rein.
// Erstmal reine Anzeige in /statistik/zuckermais.
export interface ZuckermaisAnnahme {
  id: number;
  datum: string;
  employee_id: string;
  kisten_nacharbeit: number;
  notiz: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_at: string;
}

// Aus der Sicht zuckermais_annahme_quote - eine Zeile je Person+Tag, "i.O."/
// "gesamt" aus den Prämien-Kisten des Tages abgeleitet. NULL, wenn für den
// Tag noch keine Prämien-Kisten erfasst sind (nicht 0, um das nicht mit
// "0 Kisten" oder "100 % Nacharbeit" zu verwechseln).
export interface ZuckermaisAnnahmeQuote {
  id: number;
  datum: string;
  employee_id: string;
  kisten_nacharbeit: number;
  notiz: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_at: string;
  kisten_praemie: number | null;
  kisten_io: number | null;
  kisten_gesamt: number | null;
  nacharbeit_prozent: number | null;
  employee_name: string;
  employee_vorname: string | null;
  personal_nr: string | null;
}

// ---------------------------------------------------------------------------
// Feld/Anbau (Migration 2026-10-19) - generisches, kulturübergreifendes
// Feld-Konzept mit echter Geometrie. Löst die Erdbeeren-spezifische Kette
// (ErdbeerenParzelle/Anbau/Tunnel/Bepflanzung) ab, bedient aber auch Spargel
// (aktuell nur ein manueller Saisonbetrag, app/praemien/spargel) und den
// Spatial-Join-Bedarf des Erntewirtschaft-Moduls (docs/erntewirtschaft-plan.md,
// dort vorher als eigenständiges "ernte_feld" skizziert - jetzt dasselbe
// "feld" statt einer zweiten Tabelle).
// ---------------------------------------------------------------------------
export const FELD_KULTUREN = [
  'erdbeeren',
  'spargel',
  'gruenspargel',
  'sonstiges',
] as const;
export type FeldKultur = (typeof FELD_KULTUREN)[number];
export const FELD_KULTUR_LABELS: Record<FeldKultur, string> = {
  erdbeeren: 'Erdbeeren',
  spargel: 'Spargel',
  gruenspargel: 'Grünspargel',
  sonstiges: 'Sonstiges',
};

// spargel_sorte (migration_2026-10-26_ernte_kiosk.sql) - eigene
// Stammdaten-Tabelle statt Freitext auf feld (Nutzer-Vorgabe 2026-10-26: soll
// spaeter feldbezogene Ernte-/Sortenauswertung tragen, dafuer muss die Sorte
// ein fester, wiederverwendbarer Baustein sein statt frei getippt).
export interface SpargelSorte {
  id: number;
  bezeichnung: string;
  aktiv: boolean;
}

export interface Feld {
  id: number;
  bezeichnung: string;
  // nullable: frisch importierte Felder (aus Pachtwesen2026) kennen ihre
  // Kultur noch nicht.
  kultur: FeldKultur | null;
  // Spargelsorte (2026-10-26, fuer den Waagen-Kiosk) - FK auf spargel_sorte,
  // siehe dort. Anders als feld_anbau_abschnitt.sorte (Erdbeeren, Freitext,
  // mehrere Sorten je Saison moeglich) bleibt das hier bewusst unveraendert.
  sorte_id: number | null;
  aktiv: boolean;
  // geometrie (PostGIS) fehlt bewusst hier, analog zur Lücke bei
  // Pachtwesen2026s database.types.ts - select("*") liefert sie trotzdem.
  pachtwesen_schlag_id: string | null;
  pachtwesen_geometrie_hash: string | null;
  pachtwesen_geometrie_hash_neu: string | null;
  pachtwesen_geometrie_geojson_neu: string | null;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_by: string | null;
  updated_at: string;
}

// ernte_kiosk_wiegung (migration_2026-10-26_ernte_kiosk.sql) - fuer die
// Touchscreen-Kiosk-Seite am Waagen-PC (app/erntewirtschaft/waage/kiosk).
export interface ErnteKioskWiegung {
  id: number;
  tag_uid: string;
  waage_id: number | null;
  gewogen_am: string | null;
  gewicht_brutto_kg: number | null;
  tara_kg: number | null;
  gewicht_netto_kg: number | null;
  status: "offen" | "gewogen" | "verworfen" | "ungeklaert";
  feld_id: number | null;
  feld_bezeichnung: string | null;
  feld_sorte: string | null;
  feld_kultur: FeldKultur | null;
  employee_id: string | null;
  mitarbeiter_name: string | null;
  mitarbeiter_vorname: string | null;
  mitarbeiter_personal_nr: string | null;
  mitarbeiter_foto_pfad: string | null;
}

export const PFLANZTYPEN = [
  'frigo',
  'gruenpflanze',
  'topfgruen',
  'warteboden',
  'sonstiges',
] as const;
export type Pflanztyp = (typeof PFLANZTYPEN)[number];

export const PFLANZTYP_LABELS: Record<Pflanztyp, string> = {
  frigo: 'Frigo',
  gruenpflanze: 'Grünpflanze',
  topfgruen: 'Topfgrün',
  warteboden: 'Warteboden',
  sonstiges: 'Sonstiges',
};

// Geplante Verfrühung/Verspätung der Ernte (Migration 2026-10-31) - relevant
// für die Erntefenster-Abdeckung in der Anbauübersicht.
export const VERFRUEHUNGEN = ['frueh', 'mittel', 'spaet'] as const;
export type Verfruehung = (typeof VERFRUEHUNGEN)[number];

export const VERFRUEHUNG_LABELS: Record<Verfruehung, string> = {
  frueh: 'Früh (Minitunnel + Folie)',
  mittel: 'Mittel (Folie, schwarze Seite oben)',
  spaet: 'Spät (Folie, weiße Seite oben)',
};

// Ein Feld + eine Saison, generalisiert ErdbeerenAnbau.
export interface FeldAnbau {
  id: number;
  feld_id: number;
  saison_jahr: number;
  erntefenster_von: string | null;
  erntefenster_bis: string | null;
  ertrag_erwartet: number | null;
  ertrag_einheit: string | null;
  rodung_geplant: string | null;
  notiz: string | null;
  // Reine Stückzahl-Planung (Migration 2026-10-31, Ernteplanung) - KEINE
  // Zuordnung zu einzelnen Maschinen (die erkennen ihr Feld später selbst
  // per GPS, siehe erntewirtschaft-plan.md).
  geplante_maschinen: number | null;
}

// Eine benannte, physisch zusammenhängende Pflanzreihe + ihre Sorte -
// kollabiert ErdbeerenTunnel + ErdbeerenBepflanzung zu einer Ebene. Spargel
// bekommt i.d.R. genau eine Zeile je Anbau-Jahrgang; Erdbeeren eine Zeile je
// Tunnel (zwei Zeilen mit gleicher bezeichnung bei geteilter Sorte im selben
// Tunnel).
export interface FeldAnbauAbschnitt {
  id: number;
  feld_anbau_id: number;
  bezeichnung: string;
  reihen_anzahl: number | null;
  reihenlaenge_m: number | null;
  reihenabstand_m: number | null;
  pflanzen_pro_lfm: number | null;
  sorte: string | null;
  pflanzdatum: string | null;
  // Tatsächliches Pflanzjahr (fester Kalenderjahrgang, z.B. 2023) - ändert
  // sich nie. Das Standjahr für eine Saison wird daraus abgeleitet
  // (saison_jahr - pflanzjahr + 1), siehe berechneStandjahr() in den
  // Anbau-Seiten (Migration 2026-10-31, vorher: standjahr als jährlich von
  // Hand hochgezählter Wert).
  pflanzjahr: number | null;
  pflanztyp: Pflanztyp | null;
  cotura_nr: string | null;
  position: number | null;
  notiz: string | null;
  // Geometrisch berechnete Reihen (Migration 2026-10-29, Klick-Auswahl aus
  // dem ganzen Streifen seit Migration 2026-10-31 statt pauschalem
  // Randabstand) - aus der echten Feldkontur + einer eingezeichneten
  // Richtungslinie. Bei rein manuell gepflegten Abschnitten bleiben alle
  // null.
  ausrichtungslinie_geojson: string | null;
  reihenlaenge_min_m: number | null;
  reihenlaenge_max_m: number | null;
  laufmeter_gesamt_m: number | null;
  // Seitlicher Versatz des ganzen Streifens relativ zur gezeichneten
  // Richtungslinie (Migration 2026-10-30, 10cm-Pfeiltasten-Feinjustierung
  // z.B. zum Nachbarn hin/weg) - 0, solange nicht nachjustiert wurde.
  reihen_versatz_m: number;
  // Per Klick gewählte erste/letzte echte Reihe (reihen_index aus
  // feld_reihen_aus_ausrichtung_berechnen, Migration 2026-10-31) - grenzen
  // den übers ganze Feld erzeugten Streifen auf die tatsächlichen Reihen
  // ein. Null, solange noch keine Auswahl getroffen/übernommen wurde.
  reihen_erster_index: number | null;
  reihen_letzter_index: number | null;
  // Anzahl unbepflanzter Fahrgassen innerhalb der Auswahl (Migration
  // 2026-10-31) - bereits von reihen_anzahl/laufmeter_gesamt_m abgezogen,
  // hier nur zur Anzeige/erneuten Bearbeitung gespeichert.
  reihen_fahrgassen: number;
  // Geplante Verfrühung/Verspätung (Migration 2026-10-31) - null = keine
  // Angabe.
  verfruehung: Verfruehung | null;
}

// Ein zusammenhängendes Reihen-Teilstück aus
// feld_reihen_aus_ausrichtung_berechnen() - eine Kerbe in der Feldkontur
// kann eine Reihe in mehrere Teile zerschneiden, die einzeln gezählt werden.
export interface FeldReihenTeilstueck {
  reihen_index: number;
  teil_index: number;
  laenge_m: number;
  geom_geojson: string;
}

// Aus der Sicht feld_anbau_abschnitt_berechnet - laufende Meter, Pflanzenzahl
// und Netto-Hektarfläche gerechnet statt getippt. Netto-Fläche ist bewusst
// etwas anderes als die Brutto-Geometriefläche des Feldes (Wege/Vorgewende
// zählen nicht mit).
export interface FeldAnbauAbschnittBerechnet extends FeldAnbauAbschnitt {
  feld_id: number;
  feld_bezeichnung: string;
  kultur: FeldKultur | null;
  saison_jahr: number;
  laufende_meter: number;
  anzahl_pflanzen: number;
  netto_flaeche_m2: number;
  netto_ha: number;
}

// Aus der Sicht feld_anbau_uebersicht - Kennzahlen je Feld und Saison.
export interface FeldAnbauUebersicht {
  anbau_id: number;
  feld_id: number;
  feld_bezeichnung: string;
  kultur: FeldKultur | null;
  saison_jahr: number;
  erntefenster_von: string | null;
  erntefenster_bis: string | null;
  ertrag_erwartet: number | null;
  ertrag_einheit: string | null;
  rodung_geplant: string | null;
  notiz: string | null;
  anzahl_abschnitte: number;
  laufende_meter: number;
  anzahl_pflanzen: number;
  netto_ha: number;
  // Brutto-Fläche aus feld.geometrie (Migration 2026-10-20) - zum Vergleich
  // mit netto_ha (die aus Reihen × Länge × Abstand gerechnete Fläche).
  flaeche_brutto_ha: number | null;
  sorten: string | null;
}

// Aus der Sicht feld_geojson (Migration 2026-10-19, Brutto-Fläche ergänzt
// 2026-10-20) - feld.geometrie als GeoJSON-Text + Brutto-Hektarfläche, da
// PostgREST eine PostGIS-geometry-Spalte nicht direkt ausliefern kann.
export interface FeldGeojson {
  id: number;
  bezeichnung: string;
  kultur: FeldKultur | null;
  aktiv: boolean;
  geometrie_geojson: string | null;
  flaeche_brutto_ha: number | null;
  pachtwesen_schlag_id: string | null;
  pachtwesen_geometrie_hash: string | null;
  pachtwesen_geometrie_hash_neu: string | null;
  pachtwesen_geometrie_geojson_neu: string | null;
  // Ans Ende angehaengt (migration_2026-10-26_ernte_kiosk.sql).
  sorte_id: number | null;
  sorte_bezeichnung: string | null;
}

export interface ErdbeerenBestellung {
  id: number;
  saison_jahr: number;
  sorte: string;
  bestellt_anzahl: number | null;
  eigene_anzahl: number | null;
  reserve_prozent: number;
  lieferant: string | null;
  notiz: string | null;
}

// Aus der Sicht erdbeeren_bestellung_uebersicht - Bedarf aus der Planung
// gegen die eingetragenen Bestellmengen (ersetzt Excel-Zeilen 29-36).
export interface ErdbeerenBestellungUebersicht {
  saison_jahr: number;
  sorte: string;
  bedarf_pflanzen: number;
  reserve_prozent: number;
  bedarf_mit_reserve: number;
  bestellt_anzahl: number | null;
  eigene_anzahl: number | null;
  lieferant: string | null;
  // Positiv = fehlt noch, negativ = zu viel bestellt.
  differenz: number;
}

export interface ErdbeerenParzellenSatz {
  id: number;
  feld_id: number;
  gueltig_ab: string;
  norm_steigen_pro_stunde: number;
  bonus_pro_steige: number;
  erstellt_von: string | null;
  erstellt_am: string;
}

export interface ErdbeerenRohdatenEintrag {
  id: number;
  employee_id: string;
  feld_id: number;
  datum: string;
  steigen: number;
  stunden: number;
  // Sut - zählt seit 2026-11-30 zur Prämie mit (wie in der Excel).
  sut: number;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
  version: number;
  // Prämie stornieren (Nutzer-Vorgabe 2026-09-08) - Steigen/Stunden/Sut
  // bleiben, die Tagesprämie fällt auf 0. Grund ist Pflicht, erscheint in
  // der Suche.
  praemie_storniert: boolean;
  // false = aus der Excel übernommen (Saison 2026), nicht im Lohn
  lohnwirksam?: boolean;
  storno_grund: string | null;
  storno_am: string | null;
  storno_von: string | null;
}

// Aus der Sicht erdbeeren_praemie_tag - Rohdaten-Zeile plus dem am
// jeweiligen Tag/dieser Parzelle gültigen Satz und der berechneten
// Tagesprämie.
export interface ErdbeerenPraemieTag {
  id: number;
  employee_id: string;
  parzelle_id: number;
  parzelle_name: string;
  datum: string;
  steigen: number;
  stunden: number;
  sut: number;
  norm_steigen_pro_stunde: number | null;
  bonus_pro_steige: number | null;
  praemie: number;
  // Prämie storniert (Nutzer-Vorgabe 2026-09-08) - praemie ist dann 0, hier
  // der Grund für die Auskunft an den Mitarbeiter (Suche).
  praemie_storniert: boolean;
  storno_grund: string | null;
  storno_am: string | null;
  // false = Saison 2026 aus der Excel übernommen, dort abgerechnet: praemie
  // ist 0 (nicht im Lohn), praemie_berechnet die rechnerische Prämie.
  lohnwirksam: boolean;
  praemie_berechnet: number;
}

// Aus der Sicht erdbeeren_statistik_tag - Tagesstatistik je Parzelle
// (Menüpunkt "Statistik").
export interface ErdbeerenStatistikTag {
  datum: string;
  parzelle_id: number;
  parzelle_name: string;
  summe_steigen: number;
  summe_sut: number;
  summe_stunden: number;
  summe_praemie: number;
  steigen_pro_stunde: number | null;
  kosten_pro_steige: number | null;
  mindestlohn: number | null;
}

// Aus der Sicht erdbeeren_gruppenkosten_tag - Stunden der Erdbeeren-
// Gruppen aus der allgemeinen Stundenerfassung × Mindestlohn, umgelegt auf
// die Gesamt-Erntemenge des Tages (alle Parzellen) - Nutzer-Vorgabe
// 2026-08-12, ergänzend zu ErdbeerenStatistikTag (das ist je Parzelle und
// nutzt die enger gefassten Prämien-Stunden).
export interface ErdbeerenGruppenkostenTag {
  datum: string;
  summe_steigen: number;
  summe_praemie: number;
  mindestlohn: number | null;
  gruppen_stunden: number | null;
  kosten_pro_steige_gruppen: number | null;
}

// Kautionsübergabe an den Hausmeister (Nutzer-Vorgabe 2026-08-09) - ein
// Übergabebeleg je Auszahlungsbeleg, mit den enthaltenen Personen/
// Kautionsbeträgen. Erst mit dieser Übergabe wird die Kaution auch als
// Kassenausgabe fällig, siehe app/kasse/page.tsx.
export interface Kautionsuebergabe {
  id: number;
  belegnummer: string;
  auszahlungsbeleg_id: number;
  uebergeben_an: string;
  betrag_summe: number;
  erstellt_von: string | null;
  erstellt_am: string;
  storniert: boolean;
  storniert_am: string | null;
  storniert_von: string | null;
  storno_grund: string | null;
}

export interface KautionsuebergabePerson {
  kautionsuebergabe_id: number;
  employee_id: string;
  betrag: number;
}

// Personalplanung: eine Person VOR der Aktivierung (Anreise). Getrennt von
// Employee, damit Zu-/Absagen in der Planungsphase nicht ständig echte
// Mitarbeiter-Datensätze/Personalnummern verbrauchen - siehe Kommentar bei
// personal_kandidaten in schema.sql.
// 'anreiseliste' deckt sowohl "Offen" als auch "Vollständig" ab - das wird
// NICHT gespeichert, sondern live aus PersonalKandidatChecklisteRow
// berechnet (siehe dort), damit es nie veraltet/falsch stehen bleiben kann.
// 'abgelehnt' (Migration 2026-12-14): bleibt ausgegraut in der Planung,
// zählt nirgends mit, gibt die Personalnummer frei.
export type KandidatStatus = 'geplant' | 'anreiseliste' | 'storniert' | 'abgelehnt';

export interface PersonalKandidat {
  id: string;
  bereich: string;
  // geplante Firma (Stufe 3a); leer = Standard-Firma des Bereichs
  firma: string | null;
  // Bei Platzhaltern (platzhalter = true) leer - Name und Personalnummer
  // kommen erst, wenn die echte Namensliste des Vermittlers da ist
  // (Migration 2026-11-21).
  personal_nr: string | null;
  name: string | null;
  vorname: string | null;
  saison_jahr: number;
  // Namenloser Planungs-Platz ("N.N.") - nur im Status 'geplant' möglich.
  platzhalter: boolean;
  // Mehr Namen als Soll: Person bleibt auf der Liste, zählt aber nicht ins
  // Ist, den Zeitstrahl und die Bettenplanung.
  reserve: boolean;
  // Grober Einsatzbereich (Tabelle einsatzbereiche).
  einsatzbereich: string | null;
  geburtsdatum: string | null;
  nationalitaet: string | null;
  herkunft: string | null;
  // Falls diese Person schon einmal hier war (eigene, ggf. inaktive
  // Employee-Zeile) - macht die Schwarze-Liste-Prüfung möglich.
  verknuepfter_employee_id: string | null;
  arbeitsbeginn_datum: string | null;
  arbeitsende_datum: string | null;
  stundenlohn: number | null;
  geplante_ankunft: string | null;
  // Selbstauskunft beim Anlegen - unabhängig von der hochgeladenen,
  // geprüften Kopie in employee_documents (siehe employee_fuehrerschein_
  // kategorien/FuehrerscheinEintrag).
  fuehrerschein_kategorien: string[] | null;
  status: KandidatStatus;
  storniert_grund: string | null;
  // nur intern - geht nicht in das Excel für den Vermittler
  abgelehnt_grund: string | null;
  abgelehnt_am: string | null;
  notiz: string | null;
  aktivierter_employee_id: string | null;
  // Ab hier: Felder für die Anreiseliste (erst relevant bei status =
  // 'anreiseliste').
  gedruckt: boolean;
  gedruckt_am: string | null;
  fragebogen_erfasst: boolean;
  verheiratet_laut_fragebogen: boolean | null;
  lohnsteuerabzug_antrag_gewuenscht: boolean;
  buskosten_erfasst: boolean;
  erstellt_von: string | null;
  erstellt_am: string;
  version: number;
}

// Aus der View personal_kandidaten_checkliste - live berechnete
// Vollständigkeits-Prüfung für die Anreiseliste (gemeinsam mit den
// gedruckt/fragebogen_erfasst/buskosten_erfasst-Feldern oben ergibt das die
// "Offen"/"Vollständig"-Anzeige, siehe VOLLSTAENDIG_HELFER in
// app/personal-anreiseliste/page.tsx).
// Kandidat mit Namen und Personalnummer - alles ab der Anreiseliste
// (Platzhalter können nicht "Anreise vorbereiten", siehe Constraint
// personal_kandidaten_platzhalter_check).
export type BenannterKandidat = PersonalKandidat & {
  personal_nr: string;
  name: string;
  vorname: string;
};

// Einstellungen → Einsatzbereiche (Migration 2026-11-21): grobe Einteilung
// für die Personalplanung (Spargel, Sortierung, Traktorfahrer, ...).
export interface Einsatzbereich {
  wert: string;
  reihenfolge: number;
  // Hex-Farbe für Planungsliste/Zeitstrahl (Migration 2026-11-21b).
  farbe: string | null;
}

// Saisonzeitraum eines Einsatzbereichs in einem Jahr (z.B. Spargel
// 01.04.-24.06.), im Anreise-Zeitstrahl sichtbar (Migration 2026-11-21b).
export interface EinsatzbereichZeitraum {
  einsatzbereich: string;
  saison_jahr: number;
  von: string;
  bis: string;
}

export interface PersonalKandidatChecklisteRow {
  kandidat_id: string;
  employee_id: string | null;
  gedruckt: boolean;
  fragebogen_erfasst: boolean;
  buskosten_erfasst: boolean;
  ausweiskopie_vorhanden: boolean;
  fuehrerschein_erfuellt: boolean;
  hochzeitsurkunde_erfuellt: boolean;
  lohnsteuerabzug_erfuellt: boolean;
  // SV-Fragebogen: löst fragebogen_erfasst (oben) als
  // Vollständigkeits-Kriterium ab, siehe schema.sql.
  sv_fragebogen_erfasst: boolean;
  sv_fragebogen_bestanden: boolean;
  sv_fragebogen_unvollstaendig_fehlerhaft: boolean;
  // Mindestens einmal auf einer gedruckten Schulungs-Unterschriftenliste
  // gestanden (app/personal-anreiseliste/schulungsliste).
  schulungsliste_erfuellt: boolean;
}

export interface CashDeposit {
  id: number;
  belegnummer: string;
  datum: string;
  datum_kassenbuch: string;
  betrag: number;
  verwendungszweck: string | null;
  // War in der Datenbank schon lange vorhanden (gleicher Bugfix wie
  // advances.bearbeiter_id, 2026-08-19), im Typ aber bisher vergessen, da
  // die Einzahlungen-Tabelle keine Anwender-Spalte hatte - jetzt für das
  // Journal (2026-08-24) gebraucht.
  bearbeiter_id: string | null;
  storniert: boolean;
}

// ---------------------------------------------------------------------------
// Mehrere Kassenbücher (Migration 2026-10-03, Phase 1). "Mömmel Lohnkasse"
// (typ 'lohnkasse') behält ihre bestehende Logik (kassenbestand_bis), die
// drei weiteren Bücher (typ 'allgemein') sind reine Einnahme-/Ausgabe-Journale
// mit Umbuchungen untereinander und zur Lohnkasse.
// ---------------------------------------------------------------------------
export type KassenbuchTyp = "lohnkasse" | "allgemein";
export type KassenbuchRichtung = "eingang" | "ausgang";

export interface Kassenbuch {
  id: number;
  bezeichnung: string;
  kuerzel: string;
  typ: KassenbuchTyp;
  // Stufe 3a/3b (2026-11-24): Firma des Buchs; Präfix der Belegnummern der
  // Lohnkasse ('' = MLK wie bisher, 'ML-' / 'MD-').
  firma?: string | null;
  belegnummer_praefix?: string;
  eroeffnungssaldo: number;
  aktiv: boolean;
  reihenfolge: number;
}

export interface KassenbuchBuchung {
  id: number;
  kassenbuch_id: number;
  belegnummer: string;
  datum: string;
  datum_kassenbuch: string;
  betrag: number;
  richtung: KassenbuchRichtung;
  verwendungszweck: string | null;
  hinweis: string | null;
  umbuchung_id: string | null;
  gegenbuchung_id: number | null;
  bearbeiter_id: string | null;
  storniert: boolean;
  storniert_am: string | null;
  storniert_von: string | null;
  storno_grund: string | null;
  erstellt_am: string;
}

// ---------------------------------------------------------------------------
// Modul "Unterkunft" (Zimmerverwaltung, Migration 2026-08-29). Zimmerplanung
// Gebäude > Zimmer > Bett > Belegung, dazu Übergabe/Abnahme und
// Zwischenkontrollen je Zimmer mit Fotodokumentation und Mängelerfassung.
// Spiegelt supabase/migration_2026-08-29_unterkunft.sql.
// ---------------------------------------------------------------------------
export interface UnterkunftGebaeude {
  id: number;
  name: string;
  adresse: string | null;
  notiz: string | null;
  aktiv: boolean;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Wohneinheit (Migration 2026-08-31): Ebene zwischen Gebäude und Zimmer -
// mehrere Zimmer + gemeinsam Bad/Küche. Die Etage ist nur ein Text-Label
// (Umschalter in der UI). Ersetzt UnterkunftEtage.
export interface UnterkunftWohneinheit {
  id: number;
  gebaeude_id: number;
  name: string;
  etage_label: string | null;
  reihenfolge: number;
  aktiv: boolean;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Raumtyp im Grundriss. 'zimmer' = Schlafzimmer; die übrigen sind nur
// Grundriss-Kacheln (Küche / Bad / Flur / sonstiger Gemeinschaftsraum) -
// keine Betten/Belegung, aber Kontrollen/Mängel gelten. Migration 2026-09-02.
export type UnterkunftZimmerArt =
  | "zimmer"
  | "kueche"
  | "bad"
  | "wc"
  | "flur"
  | "gemeinschaft";

// Kontrollzeitraum je Raumtyp (Migration 2026-09-08). Steuert die Ampel für
// die letzte Zimmerkontrolle: letzte Kontrolle ≤ gruen_bis_tage → grün,
// ≤ gelb_bis_tage → gelb, darüber → rot. Pflege in den Stammdaten (admin/hr).
export interface UnterkunftKontrollIntervall {
  art: UnterkunftZimmerArt;
  gruen_bis_tage: number;
  gelb_bis_tage: number;
  updated_by: string | null;
  updated_at: string;
}

// Herkunfts-Zimmerplanung (Migration 2026-09-18).
// Soll je Einsatzbereich und Saison über alle Herkünfte (Migration
// 2026-12-14b, ersetzt das Soll je Herkunft × Einsatzbereich).
export interface EinsatzbereichSoll {
  id: string;
  saison_jahr: number;
  einsatzbereich: string;
  soll_anzahl: number;
  updated_by: string | null;
  updated_at: string;
}

export interface UnterkunftHerkunftPlan {
  saison_jahr: number;
  herkunft: string;
  soll_anzahl: number;
  anreise_hinweis: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface UnterkunftHerkunftKontingent {
  id: number;
  saison_jahr: number;
  herkunft: string;
  wohneinheit_id: number;
  reihenfolge: number;
  notiz: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Aus der Sicht unterkunft_herkunft_abgleich - Planzahl gegen echte Personen.
export interface UnterkunftHerkunftAbgleich {
  saison_jahr: number;
  herkunft: string;
  soll_anzahl: number;
  anreise_hinweis: string | null;
  erfasst: number;
  verplant: number;
  eingezogen: number;
}

export interface UnterkunftZimmer {
  id: number;
  gebaeude_id: number;
  nummer: string;
  art: UnterkunftZimmerArt;
  // Freitext-Etage aus v1; seit Migration 2026-08-30 nicht mehr gepflegt.
  etage: string | null;
  wohneinheit_id: number | null;
  // Rasterkoordinaten für den Grundriss (Migration 2026-08-30). plan_x/plan_y
  // null = noch nicht auf dem Grundriss platziert.
  plan_x: number | null;
  plan_y: number | null;
  plan_w: number;
  plan_h: number;
  // Anzahl Schlafplätze = Kapazität des Zimmers (Belegung ist zimmergenau).
  bettenzahl: number;
  notiz: string | null;
  // Sperre (Migration 2026-09-03): Wasserschaden/Renovierung/Quarantäne.
  gesperrt: boolean;
  sperr_grund: string | null;
  aktiv: boolean;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_by: string | null;
  updated_at: string;
}

export interface UnterkunftBelegung {
  id: number;
  zimmer_id: number;
  employee_id: string;
  von: string;
  // Offen (noch nicht ausgezogen), solange null.
  bis: string | null;
  notiz: string | null;
  erfasst_von: string | null;
  erfasst_am: string;
}

// Aus der Sicht unterkunft_belegung_aktuell - heute laufende Belegungen mit
// Personendaten.
export interface UnterkunftBelegungAktuell {
  id: number;
  zimmer_id: number;
  wohneinheit_id: number | null;
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  herkunft: string | null;
  von: string;
  bis: string | null;
  notiz: string | null;
}

// Aus der Sicht unterkunft_belegung_person - alle Belegungszeiträume einer
// Person mit Gebäude/Wohneinheit/Zimmer (für den Suche-Block und die
// Bewohner-Rückverfolgung in der Mängelliste).
export interface UnterkunftBelegungPerson {
  id: number;
  employee_id: string;
  von: string;
  bis: string | null;
  notiz: string | null;
  personal_nr: string;
  name: string;
  vorname: string;
  herkunft: string | null;
  zimmer_id: number;
  zimmer_nummer: string;
  zimmer_art: UnterkunftZimmerArt;
  wohneinheit_id: number | null;
  wohneinheit_name: string | null;
  gebaeude_id: number;
  gebaeude_name: string;
}

export type UnterkunftZuordnungStatus = "geplant" | "erledigt" | "storniert";

// Belegungsplanung (Migration 2026-08-31, Status 'geplant'): Person -> Wohneinheit
// (optional schon Zimmer), bevor die Übergabe läuft.
export interface UnterkunftZuordnung {
  id: number;
  employee_id: string;
  wohneinheit_id: number;
  zimmer_id: number | null;
  geplant_ab: string;
  status: UnterkunftZuordnungStatus;
  notiz: string | null;
  belegung_id: number | null;
  erfasst_von: string | null;
  erfasst_am: string;
  updated_by: string | null;
  updated_at: string;
}

// Aus der Sicht unterkunft_zuordnung_offen - geplante Zuordnungen mit
// Person, Herkunft und geplantem Zimmer.
export interface UnterkunftZuordnungOffen {
  id: number;
  employee_id: string;
  wohneinheit_id: number;
  zimmer_id: number | null;
  geplant_ab: string;
  notiz: string | null;
  personal_nr: string;
  name: string;
  vorname: string;
  herkunft: string | null;
  wohneinheit_name: string;
  etage_label: string | null;
  gebaeude_id: number;
  gebaeude_name: string;
  zimmer_nummer: string | null;
}

// Aus der Sicht unterkunft_wohneinheit_uebersicht - Karten-Kennzahlen.
export interface UnterkunftWohneinheitUebersicht {
  wohneinheit_id: number;
  name: string;
  etage_label: string | null;
  reihenfolge: number;
  aktiv: boolean;
  gebaeude_id: number;
  gebaeude_name: string;
  zimmer: number;
  betten: number;
  fest: number;
  geplant: number;
  frei: number;
}

// Aus der Sicht unterkunft_person_offen - aktive Mitarbeiter ohne Bleibe.
export interface UnterkunftPersonOffen {
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  herkunft: string | null;
  geplante_ankunft: string | null;
  auf_anreiseliste: boolean;
}

export interface UnterkunftChecklisteVorlage {
  id: number;
  // Raumtyp, für den dieser Bereich gilt (Migration 2026-09-11).
  art: UnterkunftZimmerArt;
  bereich: string;
  reihenfolge: number;
  aktiv: boolean;
  gueltig_ab: string;
  erstellt_von: string | null;
  erstellt_am: string;
}

export type UnterkunftVorgangTyp = "einzug" | "auszug" | "zwischenkontrolle";

export const UNTERKUNFT_VORGANG_TYP_LABELS: Record<UnterkunftVorgangTyp, string> = {
  einzug: "Einzug / Übergabe",
  auszug: "Auszug / Abnahme",
  zwischenkontrolle: "Zwischenkontrolle",
};

export type UnterkunftGesamtzustand = "gut" | "gebrauchsspuren" | "maengel";

export const UNTERKUNFT_GESAMTZUSTAND_LABELS: Record<
  UnterkunftGesamtzustand,
  string
> = {
  gut: "Gut",
  gebrauchsspuren: "Gebrauchsspuren",
  maengel: "Mängel",
};

export interface UnterkunftVorgang {
  id: string;
  zimmer_id: number;
  belegung_id: number | null;
  typ: UnterkunftVorgangTyp;
  durchgefuehrt_von: string | null;
  durchgefuehrt_am: string;
  gesamtzustand: UnterkunftGesamtzustand | null;
  notiz: string | null;
  // v1: Name der anwesenden Person + Haken statt Unterschriften-Pad.
  unterschrift_name: string | null;
  zustand_bestaetigt: boolean;
  // Schlüssel (Migration 2026-09-09): bei Einzug herausgegeben, bei Auszug
  // zurückgegeben. null = nicht erfasst.
  schluessel_ausgegeben: number | null;
  schluessel_zurueck: number | null;
  abgeschlossen: boolean;
  abgeschlossen_am: string | null;
  storniert: boolean;
  storno_grund: string | null;
  storniert_von: string | null;
  storniert_am: string | null;
  updated_by: string | null;
  updated_at: string;
}

export type UnterkunftPositionZustand = "io" | "mangel" | "na";

export const UNTERKUNFT_POSITION_ZUSTAND_LABELS: Record<
  UnterkunftPositionZustand,
  string
> = {
  io: "In Ordnung",
  mangel: "Mangel",
  na: "Nicht zutreffend",
};

export interface UnterkunftVorgangPosition {
  id: number;
  vorgang_id: string;
  bereich: string;
  zustand: UnterkunftPositionZustand;
  bemerkung: string | null;
  // Nur bei zustand='mangel' (Migration 2026-09-12) - Einordnung des Mangels,
  // die beim Abschließen übernommen wird.
  mangel_kategorie: UnterkunftMangelKategorie | null;
  mangel_verursachung: UnterkunftMangelVerursachung | null;
}

export type UnterkunftMangelSchwere = "gering" | "mittel" | "hoch";

export const UNTERKUNFT_MANGEL_SCHWERE_LABELS: Record<
  UnterkunftMangelSchwere,
  string
> = {
  gering: "Gering",
  mittel: "Mittel",
  hoch: "Hoch",
};

export type UnterkunftMangelStatus = "offen" | "in_arbeit" | "behoben";

export const UNTERKUNFT_MANGEL_STATUS_LABELS: Record<
  UnterkunftMangelStatus,
  string
> = {
  offen: "Offen",
  in_arbeit: "In Arbeit",
  behoben: "Behoben",
};

// Dieselben drei Status, aber im Reparatur-Board mit passenderen Begriffen.
export const UNTERKUNFT_REPARATUR_STATUS_LABELS: Record<
  UnterkunftMangelStatus,
  string
> = {
  offen: "Gemeldet",
  in_arbeit: "Beauftragt",
  behoben: "Erledigt",
};

// Kategorie (Migration 2026-09-12).
export type UnterkunftMangelKategorie = "reinigung" | "reparatur" | "sonstiges";

export const UNTERKUNFT_MANGEL_KATEGORIE_LABELS: Record<
  UnterkunftMangelKategorie,
  string
> = {
  reinigung: "Reinigung / Ordnung",
  reparatur: "Reparatur",
  sonstiges: "Sonstiges",
};

// Verschulden einer Reparatur.
export type UnterkunftMangelVerursachung =
  | "verschleiss"
  | "bewohner"
  | "unklar";

export const UNTERKUNFT_MANGEL_VERURSACHUNG_LABELS: Record<
  UnterkunftMangelVerursachung,
  string
> = {
  verschleiss: "Verschleiß / nicht verschuldet",
  bewohner: "Vom Bewohner verschuldet",
  unklar: "Unklar",
};

export interface UnterkunftMangel {
  id: number;
  zimmer_id: number;
  quelle_vorgang_id: string | null;
  beschreibung: string;
  schwere: UnterkunftMangelSchwere;
  status: UnterkunftMangelStatus;
  kategorie: UnterkunftMangelKategorie;
  verursachung: UnterkunftMangelVerursachung;
  // Verursacher (mehrere, auch Nicht-Bewohner); Kosten werden gleichmäßig
  // aufgeteilt.
  verursacher_employee_ids: string[];
  kosten_geschaetzt: number | null;
  faellig_am: string | null;
  gemeldet_von: string | null;
  gemeldet_am: string;
  behoben_von: string | null;
  behoben_am: string | null;
  behebung_notiz: string | null;
  updated_by: string | null;
  updated_at: string;
}

// Aus der Sicht unterkunft_auszug_offen (Migration 2026-09-16): Personen,
// deren Auszug noch abgenommen werden muss.
export interface UnterkunftAuszugOffen {
  belegung_id: number;
  employee_id: string;
  personal_nr: string;
  name: string;
  vorname: string;
  employee_aktiv: boolean;
  belegung_von: string;
  zimmer_id: number;
  zimmer_nummer: string;
  zimmer_art: UnterkunftZimmerArt;
  wohneinheit_id: number | null;
  wohneinheit_name: string | null;
  gebaeude_id: number;
  gebaeude_name: string;
  // null, wenn der Auslöser nur "Mitarbeiter inaktiv" ist.
  ausgezahlt_am: string | null;
  hat_kaution: boolean;
}

// Belastung aus einer Reparatur (Migration 2026-09-14). status 'offen' =
// Vorschlag; 'bestaetigt' = als Vorschuss (Strafe/Rechnung) gebucht und vom
// Lohn abgezogen; 'abgelehnt' = verworfen.
export type UnterkunftBelastungStatus = "offen" | "bestaetigt" | "abgelehnt";

export const UNTERKUNFT_BELASTUNG_STATUS_LABELS: Record<
  UnterkunftBelastungStatus,
  string
> = {
  offen: "Vorschlag",
  bestaetigt: "als Vorschuss gebucht",
  abgelehnt: "abgelehnt",
};

export interface UnterkunftBelastung {
  id: number;
  mangel_id: number;
  employee_id: string;
  betrag: number;
  status: UnterkunftBelastungStatus;
  advance_id: number | null;
  notiz: string | null;
  erstellt_von: string | null;
  erstellt_am: string;
  bestaetigt_von: string | null;
  bestaetigt_am: string | null;
  updated_at: string;
}

export interface UnterkunftFoto {
  id: number;
  vorgang_id: string | null;
  mangel_id: number | null;
  bereich: string | null;
  storage_path: string;
  dateiname: string;
  breite: number | null;
  hoehe: number | null;
  aufgenommen_am: string | null;
  hochgeladen_von: string | null;
  hochgeladen_am: string;
}

// Aus der Sicht unterkunft_zimmer_uebersicht - Belegungsplan-Kennzahlen je
// Zimmer.
export interface UnterkunftZimmerUebersicht {
  zimmer_id: number;
  nummer: string;
  art: UnterkunftZimmerArt;
  aktiv: boolean;
  notiz: string | null;
  gesperrt: boolean;
  sperr_grund: string | null;
  wohneinheit_id: number | null;
  wohneinheit_name: string | null;
  etage_label: string | null;
  wohneinheit_reihenfolge: number | null;
  plan_x: number | null;
  plan_y: number | null;
  plan_w: number;
  plan_h: number;
  gebaeude_id: number;
  gebaeude_name: string;
  betten: number;
  belegt: number;
  frei: number;
  geplant: number;
  letzte_kontrolle_am: string | null;
  letzte_kontrolle_typ: UnterkunftVorgangTyp | null;
  offene_maengel: number;
}

// ---------------------------------------------------------------------------
// Modul "Fahrzeuge" (GPS-Flotte, Migration 2026-09-25). Positionen füllt ein
// Node-Poller auf dem Hetzner-Server; die App liest nur.
// ---------------------------------------------------------------------------

// Raw-Tabelle fahrzeug.
export interface Fahrzeug {
  id: number;
  kennzeichen: string | null;
  bezeichnung: string;
  typ: string | null;
  fahrer_employee_id: string | null;
  km_stand: number | null;
  km_stand_am: string | null;
  hu_faellig: string | null;
  vin: string | null;
  baujahr: number | null;
  notiz: string | null;
  // Fahrzeugfoto als data-URL (~320 px, JPEG). Nicht in fahrzeug_uebersicht -
  // die Übersicht lädt es einmalig separat für die Karte.
  bild: string | null;
  // Einbauort des GPS-Trackers im Fahrzeug (Freitext).
  tracker_position: string | null;
  aktiv: boolean;
  // An-/Abmeldung (Zulassung) - Migration 2026-09-16, Nutzer-Vorgabe: bei
  // wachsender Flotte (Richtung 150 Fahrzeuge) reicht ein reines an/aus
  // nicht mehr, es soll auch nachvollziehbar sein SEIT WANN. "aktiv" wird
  // beim An-/Abmelden (Bulk-Aktion oder Formular) automatisch mitgeführt:
  // angemeldet -> aktiv=true, abgemeldet_am=null; abgemeldet -> aktiv=false.
  angemeldet_seit: string | null;
  abgemeldet_am: string | null;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_at: string;
}

// Raw-Tabelle fahrzeug_tracker (Traccar-Gerät <-> Fahrzeug).
export interface FahrzeugTracker {
  traccar_unique_id: string;
  fahrzeug_id: number | null;
  traccar_device_id: number | null;
  geraetetyp: string | null;
  bezeichnung: string | null;
  status: string | null;
  zuletzt_gesehen: string | null;
  // true = einem Fahrzeug zugeordnet, aber in Traccar nicht mehr vorhanden.
  traccar_fehlt: boolean;
  erstellt_am: string;
  updated_at: string;
}

// Raw-Tabelle fahrzeug_position (Zeitreihe, append-only).
export interface FahrzeugPosition {
  id: number;
  traccar_unique_id: string;
  fahrzeug_id: number | null;
  zeitpunkt: string;
  server_zeit: string;
  lat: number;
  lng: number;
  gueltig: boolean;
  speed_kmh: number | null;
  kurs: number | null;
  hoehe: number | null;
  zuendung: boolean | null;
  bewegung: boolean | null;
  batterie_prozent: number | null;
  gesamt_km: number | null;
  attribute: Record<string, unknown> | null;
}

// Aus der Sicht fahrzeug_uebersicht - ein Fahrzeug je Zeile + Fahrer +
// zugeordneter Tracker + letzte bekannte Position.
export interface FahrzeugUebersicht {
  id: number;
  kennzeichen: string | null;
  bezeichnung: string;
  typ: string | null;
  fahrer_employee_id: string | null;
  km_stand: number | null;
  km_stand_am: string | null;
  hu_faellig: string | null;
  vin: string | null;
  baujahr: number | null;
  notiz: string | null;
  aktiv: boolean;
  tracker_position: string | null;
  fahrer_name: string | null;
  fahrer_vorname: string | null;
  fahrer_personal_nr: string | null;
  traccar_unique_id: string | null;
  geraetetyp: string | null;
  tracker_status: string | null;
  tracker_zuletzt_gesehen: string | null;
  pos_zeitpunkt: string | null;
  lat: number | null;
  lng: number | null;
  speed_kmh: number | null;
  kurs: number | null;
  zuendung: boolean | null;
  bewegung: boolean | null;
  batterie_prozent: number | null;
  gesamt_km: number | null;
  angemeldet_seit: string | null;
  abgemeldet_am: string | null;
}

// Fahrzeugtypen (fahrzeug.typ, freies text-Feld). Reihenfolge = Anzeige in
// der Typ-Auswahl (Stammdaten) und im Kartenfilter. Schlüssel = stabiler Slug,
// Wert = Anzeigetext.
export const FAHRZEUG_TYP_LABELS: Record<string, string> = {
  pkw: "PKW",
  transporter: "Transporter",
  pritsche_pkw: "Pritschen-PKW",
  pritsche_lkw: "Pritschen-LKW",
  lkw: "LKW",
  traktor: "Traktor",
  anhaenger: "Anhänger",
  sonstiges: "Sonstiges",
};
export const FAHRZEUG_TYPEN = Object.keys(FAHRZEUG_TYP_LABELS);
export function fahrzeugTypLabel(typ: string | null | undefined): string {
  if (!typ) return "—";
  return FAHRZEUG_TYP_LABELS[typ] ?? typ;
}

// --- Fahrzeuge Stufe 2 (Geofences, Hofzeiten, Alarm; Migration 2026-09-26) ---

// Raw-Tabelle fahrzeug_geofence (Spiegel der Traccar-Geofences).
export interface FahrzeugGeofence {
  traccar_geofence_id: number;
  name: string | null;
  beschreibung: string | null;
  area: string | null;
  ist_hof: boolean;
  // Genehmigter Ort (z.B. REWE): Bewegung/Ausfahrt innerhalb löst keinen
  // Alarm aus, auch außerhalb der Arbeitszeit.
  erlaubt: boolean;
  erstellt_am: string;
  updated_at: string;
}

// Raw-Tabelle fahrzeug_arbeitszeit (globales Zeitfenster je Wochentag,
// 0=Mo .. 6=So).
export interface FahrzeugArbeitszeit {
  wochentag: number;
  aktiv: boolean;
  von: string;
  bis: string;
  updated_at: string;
}

// Raw-Tabelle fahrzeug_ereignis (Poller aus Traccar-Events).
export interface FahrzeugEreignis {
  traccar_event_id: number;
  traccar_unique_id: string;
  fahrzeug_id: number | null;
  typ: string;
  zeitpunkt: string;
  geofence_id: number | null;
  geofence_name: string | null;
  lat: number | null;
  lng: number | null;
  ausserhalb_arbeitszeit: boolean | null;
  alarm_relevant: boolean;
  alarm_gesendet_am: string | null;
  attribute: Record<string, unknown> | null;
}

// Aus der Sicht fahrzeug_hofzeit_tag - Hofzeiten je Fahrzeug und Tag.
export interface FahrzeugHofzeitTag {
  fahrzeug_id: number;
  tag: string;
  erste_ausfahrt: string | null;
  letzte_rueckkehr: string | null;
  ausfahrten: number;
  auffaellig: boolean | null;
}

// Aus der Sicht fahrzeug_hof_status (Migration 2026-10-19) - letztes Ereignis
// je Fahrzeug an einer "Hof"-Geofence, Grundlage für die Tracker-Alarme
// (siehe lib/fahrzeugAlarme.ts).
export interface FahrzeugHofStatus {
  fahrzeug_id: number;
  letztes_hof_ereignis: string; // 'geofenceEnter' | 'geofenceExit'
  letztes_hof_ereignis_zeitpunkt: string;
}

// Firmenhandy-Nummernpool (Migration 2026-09-17) - Nummer + aktueller
// Inhaber, wird per CardDAV in ein Nextcloud-Adressbuch gespiegelt (siehe
// app/api/firmenhandy-sync).
export type FirmenhandySyncStatus = "ok" | "fehler" | "ausstehend";
export interface Firmenhandy {
  id: number;
  nummer: string;
  employee_id: string | null;
  // Manuell eingetragener Inhaber-Name für Personen ohne Spargar-
  // Personalstammdatensatz (z.B. Festangestellte) - nur relevant, wenn
  // employee_id leer ist.
  inhaber_name: string | null;
  notiz: string | null;
  aktiv: boolean;
  // Firmenhandy eines Verkaufsstands (Migration 2026-12-03b)
  stand_id?: number | null;
  sync_status: FirmenhandySyncStatus | null;
  sync_am: string | null;
  sync_fehler: string | null;
  erstellt_von: string | null;
  erstellt_am: string;
  updated_at: string;
}

// ernte_maschine (migration_2026-10-20_erntewirtschaft_kisten_zyklus.sql,
// max_personen ergänzt in migration_2026-10-27_ernte_maschine_live.sql) -
// Stammdaten der Spargelspinnen, siehe app/erntewirtschaft/stammdaten.
export interface ErnteMaschine {
  id: number;
  nummer: string;
  bezeichnung: string | null;
  box_seriennummer: string | null;
  traccar_unique_id: string | null;
  rtk: boolean;
  aktiv: boolean;
  notiz: string | null;
  max_personen: number;
  erstellt_am: string;
  updated_at: string;
}

// ernte_waage (migration_2026-10-12_erntewirtschaft_waage_grundlage.sql,
// live_gewicht_kg/live_aktualisiert_am ergänzt in
// migration_2026-11-04_waage_live_status.sql).
export interface ErnteWaage {
  id: number;
  name: string;
  standort: string | null;
  ip: string | null;
  port: number | null;
  aktiv: boolean;
  live_gewicht_kg: number | null;
  live_aktualisiert_am: string | null;
  erstellt_am: string;
  updated_at: string;
}

// ernte_konfig (migration_2026-10-20_erntewirtschaft_kisten_zyklus.sql) -
// einfache Schlüssel/Wert-Konfiguration, siehe app/erntewirtschaft/stammdaten.
export interface ErnteKonfig {
  schluessel: string;
  wert: string;
  beschreibung: string | null;
}

// ernte_ertrag_tag (migration_2026-11-05_erntewirtschaft_ertrag_luecken.sql) -
// Tagesaggregat je Maschine/Feld, Basis für die Tages-Kacheln auf
// /erntewirtschaft.
export interface ErnteErtragTag {
  tag: string;
  maschine_id: number | null;
  feld_id: number | null;
  netto_kg: number;
  kisten: number;
  erste_befuellung: string | null;
  letzte_wiegung: string | null;
}

// ernte_kette_luecken (migration_2026-11-05_erntewirtschaft_ertrag_luecken.sql) -
// Reconciliation-Sicht für auffällige/offene ernte_kiste_zyklus-Zeilen.
export interface ErnteKetteLuecke {
  zyklus_id: number;
  tag_uid: string;
  employee_id: string | null;
  maschine_id: number | null;
  feld_id: number | null;
  befuellt_am: string;
  gewogen_am: string | null;
  status: "offen" | "gewogen" | "verworfen" | "ungeklaert";
  gewicht_netto_kg: number | null;
  art: "befuellt_nie_gewogen" | "gewogen_ohne_befuellung" | "implausibles_gewicht" | null;
  ist_faellig: boolean;
}

// ---------------------------------------------------------------------------
// Vertriebsplanung V1 (migration_2026-11-25c_vertrieb_staende_touren.sql,
// docs/vertriebsplanung-plan.md): Stände, Öffnungszeiten, Touren.
// ---------------------------------------------------------------------------
export type VtHalbtag = "VM" | "NM";
export type VtTagesart = "MO_SA" | "SO";

export interface VtStand {
  id: number;
  nummer: number;
  name: string;
  adresse: string | null;
  lat: number | null;
  lng: number | null;
  radius_m: number;
  aktiv: boolean;
  notiz: string | null;
  // Minuten zum Aus-/Einladen an diesem Halt (Migration 2026-12-03, Start 15)
  ausladen_min: number;
  // Kontrolltakt in Tagen (Migration 2026-12-03d), leer = Standard
  kontroll_tage?: number | null;
  // Unternehmensprofil-ID des Google-Standorts (Migration 2026-12-04), leer = nicht zugeordnet
  google_id?: string | null;
  // Standort-Nummer in der Warenwirtschaft (Migration 2027-01-02b), leer = nicht zugeordnet
  wawi_nr?: number | null;
  // Standbild (Migration 2026-12-05e): Kopie im Bucket vertrieb-fotos
  bild_pfad?: string | null;
  bild_quelle?: "google" | "upload" | null;
  bild_google_name?: string | null;
  bild_am?: string | null;
  // Standmieten (Migration 2026-12-22): Region, Vermieter, Kontakt vor Ort, Aufbau
  region?: string | null;
  vermieter_id?: number | null;
  vor_ort_name?: string | null;
  vor_ort_funktion?: string | null;
  vor_ort_telefon?: string | null;
  aufbau_vorlauf_tage?: number | null;
  aufbau_kanal?: VtKanal | null;
  aufbau_an?: "vermieter" | "vor_ort" | null;
  aufbau_gesperrt?: number[];
  aufbau_vorbereitung?: string[];
  lage?: string | null;
  aufbau_hinweis?: string | null;
}

export type VtKanal = "telefon" | "email" | "whatsapp" | "persoenlich";

// Standmieten (Migration 2026-12-22), nur mit Recht vertrieb.mieten lesbar
export interface VtVermieter {
  id: number;
  firma: string | null;
  ansprechpartner: string | null;
  telefon: string | null;
  mobil: string | null;
  email: string | null;
  anschrift: string | null;
  kontoinhaber: string | null;
  iban: string | null;
  bic: string | null;
  notiz: string | null;
  aktiv: boolean;
}

export type VtMieteEinheit = "saison" | "monat" | "woche" | "verkaufstag";
export type VtZahlungsart = "ueberweisung" | "rechnung" | "lastschrift" | "bar" | "vorauszahlung" | "ware";
export type VtVertragStatus = "offen" | "angefragt" | "zugesagt" | "bestaetigt" | "abgesagt";

export interface VtStandMiete {
  id: number;
  stand_id: number;
  saison_jahr: number;
  betrag: number | null;
  einheit: VtMieteEinheit | null;
  zusatzkosten: string | null;
  kaution: number | null;
  zahlungsart: VtZahlungsart | null;
  bar_rhythmus: "einmalig" | "woechentlich" | "monatlich" | null;
  verwendungszweck: string | null;
  gegenleistung_ware: string | null;
  vertrag_status: VtVertragStatus;
  vertrag_am: string | null;
  vertrag_kanal: VtKanal | "post" | null;
  vertrag_von: string | null;
  dauervertrag: boolean;
  rechnung_erhalten_am: string | null;
  notiz: string | null;
}

export interface VtStandMieteRate {
  id: number;
  miete_id: number;
  faellig_am: string;
  betrag: number | null;
  bezahlt_am: string | null;
  bezahlt_von: string | null;
  notiz: string | null;
}

// Zeile vorhanden = an diesem Halbtag geöffnet. wochentag ISO 1=Mo..7=So.
export interface VtStandZeit {
  id: number;
  stand_id: number;
  wochentag: number;
  halbtag: VtHalbtag;
  von: string;
  bis: string;
}

export interface VtTour {
  id: number;
  tagesart: VtTagesart;
  nummer: number;
  name: string | null;
  fahrzeug_id: number | null;
  abfahrt: string | null;
  aktiv: boolean;
  notiz: string | null;
}

export interface VtTourStand {
  id: number;
  tour_id: number;
  tagesart: VtTagesart;
  stand_id: number;
  reihenfolge: number;
  nur_ware: boolean;
}

// Vertriebsplanung V2 (migration_2026-11-25d_vertrieb_verfuegbarkeit.sql)
export interface VtVerkaeuferSaison {
  id: number;
  employee_id: string;
  saison_jahr: number;
  max_halbtage_woche: number | null;
  notiz: string | null;
  // Ab diesem Tag kein Kandidat mehr (Migration 2026-12-03b)
  ausgeschieden_ab: string | null;
}

// Keine Zeile = unbekannt; kann=true "kann", false "kann nicht".
export interface VtVerfuegbarkeit {
  id: number;
  employee_id: string;
  saison_jahr: number;
  wochentag: number;
  halbtag: VtHalbtag;
  kann: boolean;
}

export interface VtAbwesenheit {
  id: number;
  employee_id: string;
  von: string;
  bis: string;
  halbtag: VtHalbtag | null; // null = ganzer Tag
  grund: string | null;
}

// Eröffnung/Schluss je Stand und Saison (migration_2026-11-26d); null = ganze Saison
// Zuletzt an Google übertragener Stand je Verkaufsstand (Migration 2026-12-04)
export interface VtGoogleAbgleich {
  id: number;
  stand_id: number;
  soll: import("@/lib/googleAbgleich").GoogleSoll;
  art: "manuell" | "api";
  uebertragen_am: string;
  uebertragen_von: string | null;
}

export interface VtStandSaison {
  id: number;
  stand_id: number;
  saison_jahr: number;
  eroeffnung: string | null;
  schluss: string | null;
}

// Vertriebsplanung V4 (migration_2026-11-26c_vertrieb_wochenplan.sql)
export interface VtFeiertag {
  id: number;
  datum: string;
  name: string;
}
// Abweichung vom Grundplan an einem Datum: employee_id = andere Person,
// employee_id null + !geschlossen = unbesetzt, geschlossen = Stand zu
export interface VtTagAenderung {
  id: number;
  datum: string;
  stand_id: number;
  halbtag: VtHalbtag;
  employee_id: string | null;
  geschlossen: boolean;
  notiz: string | null;
  geaendert_am: string;
}
export interface VtTourTag {
  id: number;
  datum: string;
  tour_id: number;
  fahrzeug_id: number | null;
  abfahrt: string | null;
  notiz: string | null;
}
export interface VtDruck {
  id: number;
  datum: string;
  gedruckt_am: string;
  stand: TagesplanStand;
}
// Stand des Tagesplans beim Drucken (für den Änderungszettel)
export interface TagesplanStand {
  art?: "A3" | "A4";
  // "<stand_id>|<VM/NM>" -> employee_id | null (unbesetzt) | "zu" (geschlossen)
  besetzung: Record<string, string | null>;
  // "<tour_id>" -> Auto und Abfahrt
  touren: Record<string, { fahrzeug_id: number | null; abfahrt: string | null }>;
}

// Vertriebsplanung V3 (migration_2026-11-25e_vertrieb_grundplan.sql)
export interface VtGrundplan {
  id: number;
  saison_jahr: number;
  stand_id: number;
  wochentag: number;
  halbtag: VtHalbtag;
  employee_id: string;
  // Nur in berechneten Plänen (grundplanAm): gilt durch einen Wechsel ab diesem Tag
  ab_datum?: string | null;
}

// Vertrieb Paket 6 (migration_2026-12-03c): Hütten Auf- und Abbau je Stand + Saison
export type VtHuetteArt = "aufbau" | "abbau";
export interface VtHuetteEinsatz {
  id: number;
  stand_id: number;
  saison_jahr: number;
  art: VtHuetteArt;
  datum: string;
  // Migration 2026-12-03e: Vormittag / Nachmittag
  halbtag: VtHalbtag;
  // Migration 2026-12-03f: Fahrzeug / Tour (1, 2, ...)
  tour: number;
  reihenfolge: number;
  erledigt_am: string | null;
  erledigt_von: string | null;
  foto_pfad: string | null;
  notiz: string | null;
  vermieter_informiert_am: string | null;
  vermieter_informiert_von: string | null;
  // Migration 2026-12-22
  vermieter_informiert_kanal?: VtKanal | null;
  // Migration 2026-12-22b: abgehakte Punkte aus vt_stand.aufbau_vorbereitung
  vorbereitung_erledigt?: string[];
}

// Vertrieb Paket 7 (migration_2026-12-03d): Standkontrollen
export interface VtKontrollPunkt {
  id: string;
  bereich: string;
  text: string;
  typ: string; // bisher "ok_mangel"
  hinweis?: string;
}
export interface VtKontrolleVorlage {
  id: number;
  version: number;
  titel: string;
  punkte: VtKontrollPunkt[];
  aktiv: boolean;
  entwurf: boolean;
}
export type VtKontrollWert = "ok" | "mangel" | "na";
export interface VtKontrollAntwort {
  wert: VtKontrollWert;
  notiz?: string | null;
  foto_pfad?: string | null;
}
export interface VtKontrolle {
  id: number;
  stand_id: number;
  vorlage_id: number;
  kontrolliert_am: string;
  kontrolleur_id: string | null;
  antworten: Record<string, VtKontrollAntwort>;
  alles_ok: boolean;
  notiz: string | null;
  lat: number | null;
  lng: number | null;
}
export interface VtStandMangel {
  id: number;
  stand_id: number;
  kontrolle_id: number | null;
  punkt_id: string | null;
  beschreibung: string;
  foto_pfad: string | null;
  gemeldet_am: string;
  gemeldet_von: string | null;
  status: "offen" | "erledigt";
  erledigt_am: string | null;
  erledigt_von: string | null;
  erledigt_notiz: string | null;
}

// Grundplan "gültig ab" (migration_2026-12-03b): ab Datum andere Person
// (employee_id null = ab da unbesetzt). Gilt bis zum nächsten Wechsel.
export interface VtGrundplanWechsel {
  id: number;
  saison_jahr: number;
  stand_id: number;
  wochentag: number;
  halbtag: VtHalbtag;
  ab_datum: string;
  employee_id: string | null;
}
