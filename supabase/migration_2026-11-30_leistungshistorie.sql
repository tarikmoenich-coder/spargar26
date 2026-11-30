-- ============================================================================
-- Migration 2026-11-30: Personenbezogene Leistungshistorie (Personalplanung)
--
-- Nutzer-Wunsch 2026-11-30: In der Personalplanung je Person sehen, wie sie in
-- früheren Saisons gearbeitet hat, um Leute mit niedriger Leistung schon vorab
-- zu erkennen. Die App zeigt nur an - entschieden wird von Hand (DSGVO Art. 22).
--
--  1. Recht "personal.leistung" (nur lesen, sensibel). Rolle HR bekommt es,
--     Geschäftsführer/Admin haben ohnehin alle Rechte; sonst niemand.
--  2. Sicht personal_leistung_saison: eine Zeile je Person und Saison mit
--     - Spargel:    kg, Stunden, Tage, Leistung = kg / (Stunden x Feld-Schnitt
--                   kg/Std. am selben Tag), wie in Statistik -> Spargel
--     - Erdbeeren:  Steigen, Stunden, Tage, Leistung gegen den Schnitt der
--                   Parzelle am selben Tag
--     - Zuckermais: Kisten, Stunden, Tage, Leistung gegen den Tages-Schnitt;
--                   Nacharbeit (Kisten) gegen alle Kisten der Person
--     - Anwesenheit aus der Stundenerfassung: erster/letzter Tag, Aufenthalt in
--       Tagen, Null-Stunden-Tage = Eintrag mit 0 Std. (ohne Urlaub-Markierung)
--       an einem Tag, an dem die Mehrheit gearbeitet hat (Regentage, an denen
--       niemand arbeitet, zählen also nicht gegen die Person)
--     Bewertungen (Ampel, Mindesttage) macht die App (lib/leistung.ts).
--
-- Sicht mit Eigentümer-Rechten (Quellen haben eigene, teils rollenbasierte
-- Filter), dafür Zeilen nur mit darf('personal.leistung:L') und im eigenen
-- Geschäftsbereich (darf_mitarbeiter). anon bekommt nichts.
--
-- Wiederholbar, jede Anweisung einzeln lauffähig (Supabase-Konsole).
-- ============================================================================

-- 1) Recht ----------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('personal.leistung', 'Personal', 'Leistungshistorie',
        'Leistung je Saison (Spargel, Erdbeeren, Zuckermais), Aufenthaltsdauer, Null-Stunden-Tage',
        true, true, 8)
on conflict (id) do nothing;

update public.rolle
   set rechte = rechte || jsonb_build_object('personal.leistung', 'L')
 where id = 'hr' and not alle_rechte and not (rechte ? 'personal.leistung');

-- 2) Sicht ----------------------------------------------------------------------
create or replace view public.personal_leistung_saison as
with
-- Spargel: Einzelzeilen (ohne Gruppen), Schnitt je Feld und Tag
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
-- Erdbeeren: Steigen, Schnitt je Parzelle und Tag
eb as (
  select r.employee_id, extract(year from r.datum)::int as jahr, r.datum,
         coalesce(r.feld_id::text, '?') as parzelle, r.steigen, r.stunden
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
-- Zuckermais: Kisten, Schnitt je Tag (keine Felder in den Rohdaten)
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
-- Anwesenheit aus der Stundenerfassung
we as (
  select w.employee_id, extract(year from w.datum)::int as jahr, w.datum, w.stunden, w.markierung
    from public.work_entries w
   where w.employee_id is not null
),
-- Arbeitstag = an dem Tag hat die Mehrheit der Eingetragenen gearbeitet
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
  -- Spargel
  sp_p.tage as spargel_tage, sp_p.menge as spargel_kg, sp_p.stunden as spargel_stunden,
  round(sp_p.menge / nullif(sp_p.soll, 0) * 100, 1) as spargel_leistung,
  -- Erdbeeren
  eb_p.tage as erdbeeren_tage, eb_p.menge as erdbeeren_steigen, eb_p.stunden as erdbeeren_stunden,
  round(eb_p.menge / nullif(eb_p.soll, 0) * 100, 1) as erdbeeren_leistung,
  -- Zuckermais
  zm_p.tage as zuckermais_tage, zm_p.menge as zuckermais_kisten, zm_p.stunden as zuckermais_stunden,
  round(zm_p.menge / nullif(zm_p.soll, 0) * 100, 1) as zuckermais_leistung,
  zm_na.nacharbeit as zuckermais_nacharbeit, zm_na.kisten_geprueft as zuckermais_kisten_geprueft,
  round(zm_na.nacharbeit::numeric / nullif(zm_na.kisten_geprueft, 0) * 100, 1) as zuckermais_nacharbeit_prozent,
  -- Anwesenheit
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

comment on view public.personal_leistung_saison is
  'Leistungshistorie je Person und Saison (Spargel/Erdbeeren/Zuckermais gegen den Schnitt am selben Tag, Anwesenheit). Nur Recht personal.leistung:L. Bewertung in lib/leistung.ts.';

revoke all on public.personal_leistung_saison from public, anon;
grant select on public.personal_leistung_saison to authenticated;

-- Kontrolle: Recht angelegt, HR hat es?
select r.id, r.rechte ->> 'personal.leistung' as leistung
  from public.rolle r
 where r.id = 'hr';
