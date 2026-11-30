-- ============================================================================
-- Migration 2026-11-30b: Erdbeerprämie mit Sut + Vorbereitung Import 2026
--
-- Nutzer-Vorgaben 2026-11-30 (Abgleich mit der Excel "Erdbeerprämien 2026"):
--  1. "Sut" zählt zur Prämie, wie in der Excel:
--       Prämie = max(0, (Steigen + Sut) - Stunden x Norm) x Bonus/Steige
--     (Excel: ((Sut+Steigen)/Std - Norm) x Std x 2,20 €, je Person/Feld/Tag)
--     2026 wurde nichts in der App erfasst -> keine bereits ausgezahlten
--     Beträge ändern sich.
--  2. Neue Spalte erdbeeren_rohdaten.lohnwirksam (Standard: ja). Die Saison
--     2026 wird aus der Excel übernommen, wurde aber über die Excel ("Summe
--     Prämien") abgerechnet -> lohnwirksam = false. Dann:
--       - praemie            = was in den Lohn geht (0 bei Storno oder
--                              nicht lohnwirksam) -> season_summary,
--                              praemie_monat, Startseite bleiben unverändert
--       - praemie_berechnet  = die rechnerische Prämie (0 nur bei Storno)
--                              -> Statistik, Kosten je Steige
--  3. Statistik-Sichten rechnen mit praemie_berechnet, die Leistungshistorie
--     mit Steigen + Sut (wie die Prämie).
--
-- Die Daten 2026 selbst kommen getrennt (Datei mit Leistungsdaten je Person,
-- nicht im Repository): supabase/erdbeeren/daten_2026_erzeugen.js.
--
-- Wiederholbar, jede Anweisung einzeln lauffähig (Supabase-Konsole).
-- ============================================================================

-- 1) Spalte lohnwirksam -------------------------------------------------------
alter table public.erdbeeren_rohdaten
  add column if not exists lohnwirksam boolean not null default true;

comment on column public.erdbeeren_rohdaten.lohnwirksam is
  'false = nur Statistik/Leistung, fließt nicht in den Lohn (Saison 2026: über die Excel abgerechnet)';

-- 2) Tagesprämie: Sut zählt mit, lohnwirksam berücksichtigt ------------------
--    Spalten wie bisher (gleiche Reihenfolge), neu angehängt: lohnwirksam,
--    praemie_berechnet.
create or replace view public.erdbeeren_praemie_tag as
select
  r.id,
  r.employee_id,
  r.feld_id as parzelle_id,
  f.bezeichnung as parzelle_name,
  r.datum,
  r.steigen,
  r.stunden,
  r.sut,
  s.norm_steigen_pro_stunde,
  s.bonus_pro_steige,
  case
    when r.praemie_storniert or not r.lohnwirksam then 0::numeric
    else greatest((r.steigen + r.sut - r.stunden * coalesce(s.norm_steigen_pro_stunde, 0))
                  * coalesce(s.bonus_pro_steige, 0), 0)
  end as praemie,
  r.praemie_storniert,
  r.storno_grund,
  r.storno_am,
  r.lohnwirksam,
  case
    when r.praemie_storniert then 0::numeric
    else greatest((r.steigen + r.sut - r.stunden * coalesce(s.norm_steigen_pro_stunde, 0))
                  * coalesce(s.bonus_pro_steige, 0), 0)
  end as praemie_berechnet
from public.erdbeeren_rohdaten r
join public.feld f on f.id = r.feld_id
left join lateral (
  select z.norm_steigen_pro_stunde, z.bonus_pro_steige
    from public.erdbeeren_parzellen_saetze z
   where z.feld_id = r.feld_id and z.gueltig_ab <= r.datum
   order by z.gueltig_ab desc
   limit 1
) s on true;

alter view public.erdbeeren_praemie_tag set (security_invoker = true);

-- 3) Statistik: rechnerische Prämie (auch für nicht lohnwirksame Tage) -------
create or replace view public.erdbeeren_statistik_tag as
select
  p.datum,
  p.parzelle_id,
  p.parzelle_name,
  sum(p.steigen) as summe_steigen,
  sum(p.sut) as summe_sut,
  sum(p.stunden) as summe_stunden,
  sum(p.praemie_berechnet) as summe_praemie,
  case when sum(p.stunden) > 0 then sum(p.steigen) / sum(p.stunden) else null::numeric end as steigen_pro_stunde,
  case
    when sum(p.steigen) > 0 and v.mindestlohn is not null
      then (v.mindestlohn * sum(p.stunden) + sum(p.praemie_berechnet)) / sum(p.steigen)
    else null::numeric
  end as kosten_pro_steige,
  v.mindestlohn
from public.erdbeeren_praemie_tag p
left join public.verpflegungssaetze v on v.saison_jahr = extract(year from p.datum)::int
where (select public.darf_any(array['ernte.statistik:L']))
group by p.datum, p.parzelle_id, p.parzelle_name, v.mindestlohn
order by p.datum desc;

create or replace view public.erdbeeren_gruppenkosten_tag as
select
  d.datum,
  d.summe_steigen,
  v.mindestlohn,
  gs.gruppen_stunden,
  case
    when d.summe_steigen > 0 and v.mindestlohn is not null and gs.gruppen_stunden is not null
      then (v.mindestlohn * gs.gruppen_stunden + d.summe_praemie) / d.summe_steigen
    else null::numeric
  end as kosten_pro_steige_gruppen,
  d.summe_praemie
from (
  select datum, sum(steigen) as summe_steigen, sum(praemie_berechnet) as summe_praemie
    from public.erdbeeren_praemie_tag
   group by datum
) d
left join public.verpflegungssaetze v on v.saison_jahr = extract(year from d.datum)::int
left join lateral (
  select sum(we.stunden) as gruppen_stunden
    from public.work_entries we
    join public.employees e on e.id = we.employee_id
    join public.arbeitsgruppen ag on ag.gruppe_nr = e.gruppe_nr
   where ag.kultur = 'erdbeeren' and we.datum = d.datum and we.stunden is not null
) gs on true
where (select public.darf_any(array['ernte.statistik:L']))
order by d.datum desc;

-- 4) Leistungshistorie: Erdbeer-Leistung mit Steigen + Sut -------------------
--    (identisch zu migration_2026-11-30_leistungshistorie.sql, nur CTE eb)
create or replace view public.personal_leistung_saison as
with
sp as (
  select t.employee_id, t.saison_jahr as jahr, t.datum,
         coalesce('f' || t.feld_id::text, 'n' || coalesce(t.feld_name, '?')) as feld,
         t.kg, t.stunden
    from public.spargel_tag t
   where t.gruppe is null and t.employee_id is not null and t.stunden > 0
),
sp_schnitt as (
  select feld, datum, sum(kg) / nullif(sum(stunden), 0) as je_std
    from sp group by feld, datum
),
sp_p as (
  select sp.employee_id, sp.jahr,
         count(distinct sp.datum) as tage, sum(sp.kg) as menge, sum(sp.stunden) as stunden,
         sum(sp.stunden * s.je_std) as soll
    from sp join sp_schnitt s on s.feld = sp.feld and s.datum = sp.datum
   group by sp.employee_id, sp.jahr
),
eb as (
  select r.employee_id, extract(year from r.datum)::int as jahr, r.datum,
         coalesce(r.feld_id::text, '?') as parzelle, r.steigen + r.sut as steigen, r.stunden
    from public.erdbeeren_rohdaten r
   where r.employee_id is not null and r.stunden > 0
),
eb_schnitt as (
  select parzelle, datum, sum(steigen) / nullif(sum(stunden), 0) as je_std
    from eb group by parzelle, datum
),
eb_p as (
  select eb.employee_id, eb.jahr,
         count(distinct eb.datum) as tage, sum(eb.steigen) as menge, sum(eb.stunden) as stunden,
         sum(eb.stunden * s.je_std) as soll
    from eb join eb_schnitt s on s.parzelle = eb.parzelle and s.datum = eb.datum
   group by eb.employee_id, eb.jahr
),
zm as (
  select r.employee_id, extract(year from r.datum)::int as jahr, r.datum, r.kisten, r.stunden
    from public.zuckermais_rohdaten r
   where r.employee_id is not null and r.stunden > 0
),
zm_schnitt as (
  select datum, sum(kisten) / nullif(sum(stunden), 0) as je_std
    from zm group by datum
),
zm_p as (
  select zm.employee_id, zm.jahr,
         count(distinct zm.datum) as tage, sum(zm.kisten) as menge, sum(zm.stunden) as stunden,
         sum(zm.stunden * s.je_std) as soll
    from zm join zm_schnitt s on s.datum = zm.datum
   group by zm.employee_id, zm.jahr
),
zm_na as (
  select a.employee_id, extract(year from a.datum)::int as jahr,
         sum(a.kisten_nacharbeit) as nacharbeit,
         sum(r.kisten) as kisten_geprueft
    from public.zuckermais_annahme a
    join public.zuckermais_rohdaten r on r.employee_id = a.employee_id and r.datum = a.datum
   group by a.employee_id, extract(year from a.datum)::int
),
we as (
  select w.employee_id, extract(year from w.datum)::int as jahr, w.datum, w.stunden, w.markierung
    from public.work_entries w
   where w.employee_id is not null
),
arbeitstag as (
  select datum
    from we
   group by datum
  having count(*) filter (where stunden > 0) * 2 >= count(*)
),
we_p as (
  select we.employee_id, we.jahr,
         min(we.datum) as erster_tag,
         max(we.datum) as letzter_tag,
         count(*) filter (where we.stunden > 0) as arbeitstage,
         count(*) filter (where a.datum is not null and we.markierung is null) as tage_an_arbeitstagen,
         count(*) filter (where a.datum is not null and we.markierung is null and we.stunden = 0) as null_tage
    from we left join arbeitstag a on a.datum = we.datum
   group by we.employee_id, we.jahr
),
schluessel as (
  select employee_id, jahr from sp_p
  union select employee_id, jahr from eb_p
  union select employee_id, jahr from zm_p
  union select employee_id, jahr from zm_na
  union select employee_id, jahr from we_p
)
select
  k.employee_id,
  k.jahr as saison_jahr,
  sp_p.tage as spargel_tage, sp_p.menge as spargel_kg, sp_p.stunden as spargel_stunden,
  round(sp_p.menge / nullif(sp_p.soll, 0) * 100, 1) as spargel_leistung,
  eb_p.tage as erdbeeren_tage, eb_p.menge as erdbeeren_steigen, eb_p.stunden as erdbeeren_stunden,
  round(eb_p.menge / nullif(eb_p.soll, 0) * 100, 1) as erdbeeren_leistung,
  zm_p.tage as zuckermais_tage, zm_p.menge as zuckermais_kisten, zm_p.stunden as zuckermais_stunden,
  round(zm_p.menge / nullif(zm_p.soll, 0) * 100, 1) as zuckermais_leistung,
  zm_na.nacharbeit as zuckermais_nacharbeit, zm_na.kisten_geprueft as zuckermais_kisten_geprueft,
  round(zm_na.nacharbeit::numeric / nullif(zm_na.kisten_geprueft, 0) * 100, 1) as zuckermais_nacharbeit_prozent,
  we_p.erster_tag, we_p.letzter_tag,
  (we_p.letzter_tag - we_p.erster_tag + 1) as aufenthalt_tage,
  we_p.arbeitstage, we_p.tage_an_arbeitstagen, we_p.null_tage,
  round(we_p.null_tage::numeric / nullif(we_p.tage_an_arbeitstagen, 0) * 100, 1) as null_quote
from schluessel k
left join sp_p  on sp_p.employee_id  = k.employee_id and sp_p.jahr  = k.jahr
left join eb_p  on eb_p.employee_id  = k.employee_id and eb_p.jahr  = k.jahr
left join zm_p  on zm_p.employee_id  = k.employee_id and zm_p.jahr  = k.jahr
left join zm_na on zm_na.employee_id = k.employee_id and zm_na.jahr = k.jahr
left join we_p  on we_p.employee_id  = k.employee_id and we_p.jahr  = k.jahr
where public.darf('personal.leistung:L')
  and public.darf_mitarbeiter(k.employee_id);

-- Kontrolle: Spalte da, Sicht liefert die neuen Spalten -----------------------
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'erdbeeren_rohdaten' and column_name = 'lohnwirksam') as spalte_lohnwirksam,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'erdbeeren_praemie_tag' and column_name = 'praemie_berechnet') as sicht_neu,
  (select count(*) from public.erdbeeren_rohdaten where extract(year from datum) = 2026) as zeilen_2026_vorher;
