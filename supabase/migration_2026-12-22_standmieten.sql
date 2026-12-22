-- ============================================================================
-- Migration 2026-12-22: Vertrieb – Vermieter, Standmieten, Aufbau-Hinweise
-- (docs/standmieten-plan.md, Paket 1; Nutzer 22.12.2026 „Ja, fang an“).
--
--  1. Recht „vertrieb.mieten“ (sensibel). Wird NICHT automatisch vergeben –
--     der Nutzer vergibt es im Rollen-Editor (Büro, Geschäftsführung, Vertriebsleitung).
--     Rollen mit „alle Rechte“ (Admin) haben es automatisch.
--  2. vt_mieten_darf(): Recht + Bereich Vertrieb (wie vt_huetten_darf).
--  3. vt_iban_gueltig(): Prüfziffer (ISO 13616, mod 97).
--  4. vt_vermieter: Vermieter-Stammdaten inkl. Bankverbindung (nur mit Mietrecht).
--  5. vt_stand: Region, Vermieter, Kontakt vor Ort, Aufbau-Hinweise.
--     Kontakt vor Ort + Aufbau-Hinweise liest auch das Hütten-Team (vt_stand ist dort
--     schon lesbar), Miete/IBAN nicht. Vermieter am Stand ändern nur mit Mietrecht.
--  6. vt_stand_miete: Vereinbarung je Stand + Saison.
--  7. vt_stand_miete_rate: Fälligkeiten mit „bezahlt am“.
--  8. vt_huette_einsatz.vermieter_informiert_kanal.
--  9. Funktionen: Aufbau-Hinweise speichern, Vermieter am Stand setzen, Vorjahr übernehmen.
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole führt einzeln aus).
-- ============================================================================

-- 1) Recht ---------------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('vertrieb.mieten', 'Vertrieb', 'Standmieten & Vermieter',
        'Vermieter (inkl. Bankverbindung), Miete je Saison, Fälligkeiten und Zahlungen',
        true, false, 41)
on conflict (id) do nothing;

-- 2) Rechteprüfung ----------------------------------------------------------------------
create or replace function public.vt_mieten_darf(p_schreiben boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select darf_any(a) and 'VT' = any (bereiche_fuer(a))
  from (select case when p_schreiben then array['vertrieb.mieten:S']
                    else array['vertrieb.mieten:L'] end as a) x;
$$;
revoke all on function public.vt_mieten_darf(boolean) from public;
revoke all on function public.vt_mieten_darf(boolean) from anon;
grant execute on function public.vt_mieten_darf(boolean) to authenticated;

-- 3) IBAN-Prüfziffer ----------------------------------------------------------------------
create or replace function public.vt_iban_gueltig(p_iban text) returns boolean
language plpgsql immutable set search_path = public as $$
declare
  v text := upper(regexp_replace(coalesce(p_iban, ''), '\s', '', 'g'));
  r text;
  rest int := 0;
  c text;
  i int;
begin
  if v !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then return false; end if;
  r := substr(v, 5) || substr(v, 1, 4);
  for i in 1 .. length(r) loop
    c := substr(r, i, 1);
    if c ~ '[A-Z]' then c := (ascii(c) - 55)::text; end if;
    rest := ((rest::text || c)::bigint % 97)::int;
  end loop;
  return rest = 1;
end;
$$;

-- 4) Vermieter -------------------------------------------------------------------------
create table if not exists public.vt_vermieter (
  id bigint generated always as identity primary key,
  firma text,
  ansprechpartner text,
  telefon text,
  mobil text,
  email text,
  anschrift text,
  kontoinhaber text,
  iban text,
  bic text,
  notiz text,
  aktiv boolean not null default true,
  erstellt_am timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vt_vermieter_name check (btrim(coalesce(firma, '')) <> '' or btrim(coalesce(ansprechpartner, '')) <> ''),
  constraint vt_vermieter_iban check (iban is null or (iban = upper(replace(iban, ' ', '')) and public.vt_iban_gueltig(iban))),
  constraint vt_vermieter_bic check (bic is null or bic ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
  constraint vt_vermieter_laengen check (
    length(coalesce(firma, '')) <= 200 and length(coalesce(ansprechpartner, '')) <= 200
    and length(coalesce(email, '')) <= 200 and length(coalesce(notiz, '')) <= 4000)
);
drop trigger if exists trg_vt_vermieter_updated_at on public.vt_vermieter;
create trigger trg_vt_vermieter_updated_at before update on public.vt_vermieter
  for each row execute function public.set_updated_at();

alter table public.vt_vermieter enable row level security;
drop policy if exists "vt_mieten_lesen" on public.vt_vermieter;
create policy "vt_mieten_lesen" on public.vt_vermieter for select to authenticated
  using ((select public.vt_mieten_darf(false)));
drop policy if exists "vt_mieten_pflegen" on public.vt_vermieter;
create policy "vt_mieten_pflegen" on public.vt_vermieter for all to authenticated
  using ((select public.vt_mieten_darf(true)))
  with check ((select public.vt_mieten_darf(true)));
revoke all on public.vt_vermieter from anon;
grant select, insert, update, delete on public.vt_vermieter to authenticated;
drop trigger if exists trg_audit_vt_vermieter on public.vt_vermieter;
create trigger trg_audit_vt_vermieter after insert or update or delete on public.vt_vermieter
  for each row execute function public.write_audit_log();

-- 5) Stand: Region, Vermieter, Kontakt vor Ort, Aufbau-Hinweise -------------------------------
alter table public.vt_stand add column if not exists region text;
alter table public.vt_stand add column if not exists vermieter_id bigint references public.vt_vermieter (id) on delete set null;
alter table public.vt_stand add column if not exists vor_ort_name text;
alter table public.vt_stand add column if not exists vor_ort_funktion text;
alter table public.vt_stand add column if not exists vor_ort_telefon text;
alter table public.vt_stand add column if not exists aufbau_vorlauf_tage smallint;
alter table public.vt_stand add column if not exists aufbau_kanal text;
alter table public.vt_stand add column if not exists aufbau_an text;
alter table public.vt_stand add column if not exists aufbau_gesperrt smallint[] not null default '{}';
alter table public.vt_stand add column if not exists aufbau_vorbereitung text[] not null default '{}';
alter table public.vt_stand add column if not exists lage text;
alter table public.vt_stand add column if not exists aufbau_hinweis text;
create index if not exists idx_vt_stand_vermieter on public.vt_stand (vermieter_id);

alter table public.vt_stand drop constraint if exists vt_stand_aufbau_pruefung;
alter table public.vt_stand add constraint vt_stand_aufbau_pruefung check (
  (aufbau_vorlauf_tage is null or aufbau_vorlauf_tage between 0 and 60)
  and (aufbau_kanal is null or aufbau_kanal in ('telefon', 'email', 'whatsapp', 'persoenlich'))
  and (aufbau_an is null or aufbau_an in ('vermieter', 'vor_ort'))
  and aufbau_gesperrt <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]
  and cardinality(aufbau_vorbereitung) <= 20
  and length(coalesce(region, '')) <= 60
  and length(coalesce(lage, '')) <= 1000
  and length(coalesce(aufbau_hinweis, '')) <= 2000);

-- Vermieter am Stand nur mit Mietrecht ändern (auch wer Stände pflegen darf, sieht Vermieter nicht)
create or replace function public.vt_stand_vermieter_schutz() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- ohne angemeldeten Nutzer (SQL-Konsole, Dienste mit Service-Key) keine Prüfung; anon kommt per RLS nicht bis hier
  if auth.uid() is not null and new.vermieter_id is distinct from old.vermieter_id and not public.vt_mieten_darf(true) then
    raise exception 'Vermieter am Stand ändern: keine Berechtigung (Standmieten).';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_vt_stand_vermieter_schutz on public.vt_stand;
create trigger trg_vt_stand_vermieter_schutz before update of vermieter_id on public.vt_stand
  for each row execute function public.vt_stand_vermieter_schutz();

-- Neue Stände ohne Mietrecht nicht schon mit Vermieter anlegen
create or replace function public.vt_stand_vermieter_neu_schutz() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.vermieter_id is not null and not public.vt_mieten_darf(true) then
    raise exception 'Vermieter am Stand setzen: keine Berechtigung (Standmieten).';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_vt_stand_vermieter_neu_schutz on public.vt_stand;
create trigger trg_vt_stand_vermieter_neu_schutz before insert on public.vt_stand
  for each row execute function public.vt_stand_vermieter_neu_schutz();

-- Mietrecht darf Stände und Stand-Saison lesen (für die Mietenliste)
drop policy if exists "vt_mieten_lesen" on public.vt_stand;
create policy "vt_mieten_lesen" on public.vt_stand for select to authenticated
  using ((select public.vt_mieten_darf(false)));
drop policy if exists "vt_mieten_lesen" on public.vt_stand_saison;
create policy "vt_mieten_lesen" on public.vt_stand_saison for select to authenticated
  using ((select public.vt_mieten_darf(false)));

-- 6) Miete je Stand + Saison ------------------------------------------------------------
create table if not exists public.vt_stand_miete (
  id bigint generated always as identity primary key,
  stand_id bigint not null references public.vt_stand (id) on delete cascade,
  saison_jahr int not null check (saison_jahr between 2000 and 2100),
  betrag numeric(10, 2) check (betrag is null or betrag >= 0),
  einheit text check (einheit is null or einheit in ('saison', 'monat', 'woche', 'verkaufstag')),
  zusatzkosten text,
  kaution numeric(10, 2) check (kaution is null or kaution >= 0),
  zahlungsart text check (zahlungsart is null or zahlungsart in
    ('ueberweisung', 'rechnung', 'lastschrift', 'bar', 'vorauszahlung', 'ware')),
  bar_rhythmus text check (bar_rhythmus is null or bar_rhythmus in ('einmalig', 'woechentlich', 'monatlich')),
  verwendungszweck text,
  gegenleistung_ware text,
  vertrag_status text not null default 'offen'
    check (vertrag_status in ('offen', 'angefragt', 'zugesagt', 'bestaetigt', 'abgesagt')),
  vertrag_am date,
  vertrag_kanal text check (vertrag_kanal is null or vertrag_kanal in ('telefon', 'email', 'whatsapp', 'persoenlich', 'post')),
  vertrag_von uuid references public.profiles (id) on delete set null,
  dauervertrag boolean not null default false,
  rechnung_erhalten_am date,
  notiz text,
  erstellt_am timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vt_stand_miete_eindeutig unique (stand_id, saison_jahr),
  constraint vt_stand_miete_laengen check (
    length(coalesce(zusatzkosten, '')) <= 500 and length(coalesce(verwendungszweck, '')) <= 140
    and length(coalesce(gegenleistung_ware, '')) <= 1000 and length(coalesce(notiz, '')) <= 4000)
);
create index if not exists idx_vt_stand_miete_saison on public.vt_stand_miete (saison_jahr);
drop trigger if exists trg_vt_stand_miete_updated_at on public.vt_stand_miete;
create trigger trg_vt_stand_miete_updated_at before update on public.vt_stand_miete
  for each row execute function public.set_updated_at();

alter table public.vt_stand_miete enable row level security;
drop policy if exists "vt_mieten_lesen" on public.vt_stand_miete;
create policy "vt_mieten_lesen" on public.vt_stand_miete for select to authenticated
  using ((select public.vt_mieten_darf(false)));
drop policy if exists "vt_mieten_pflegen" on public.vt_stand_miete;
create policy "vt_mieten_pflegen" on public.vt_stand_miete for all to authenticated
  using ((select public.vt_mieten_darf(true)))
  with check ((select public.vt_mieten_darf(true)));
revoke all on public.vt_stand_miete from anon;
grant select, insert, update, delete on public.vt_stand_miete to authenticated;
drop trigger if exists trg_audit_vt_stand_miete on public.vt_stand_miete;
create trigger trg_audit_vt_stand_miete after insert or update or delete on public.vt_stand_miete
  for each row execute function public.write_audit_log();

-- 7) Raten / Fälligkeiten ------------------------------------------------------------------
create table if not exists public.vt_stand_miete_rate (
  id bigint generated always as identity primary key,
  miete_id bigint not null references public.vt_stand_miete (id) on delete cascade,
  faellig_am date not null,
  betrag numeric(10, 2) check (betrag is null or betrag >= 0),
  bezahlt_am date,
  bezahlt_von uuid references public.profiles (id) on delete set null,
  notiz text check (length(coalesce(notiz, '')) <= 1000),
  erstellt_am timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_vt_stand_miete_rate_miete on public.vt_stand_miete_rate (miete_id);
create index if not exists idx_vt_stand_miete_rate_offen on public.vt_stand_miete_rate (faellig_am) where bezahlt_am is null;
drop trigger if exists trg_vt_stand_miete_rate_updated_at on public.vt_stand_miete_rate;
create trigger trg_vt_stand_miete_rate_updated_at before update on public.vt_stand_miete_rate
  for each row execute function public.set_updated_at();

alter table public.vt_stand_miete_rate enable row level security;
drop policy if exists "vt_mieten_lesen" on public.vt_stand_miete_rate;
create policy "vt_mieten_lesen" on public.vt_stand_miete_rate for select to authenticated
  using ((select public.vt_mieten_darf(false)));
drop policy if exists "vt_mieten_pflegen" on public.vt_stand_miete_rate;
create policy "vt_mieten_pflegen" on public.vt_stand_miete_rate for all to authenticated
  using ((select public.vt_mieten_darf(true)))
  with check ((select public.vt_mieten_darf(true)));
revoke all on public.vt_stand_miete_rate from anon;
grant select, insert, update, delete on public.vt_stand_miete_rate to authenticated;
drop trigger if exists trg_audit_vt_stand_miete_rate on public.vt_stand_miete_rate;
create trigger trg_audit_vt_stand_miete_rate after insert or update or delete on public.vt_stand_miete_rate
  for each row execute function public.write_audit_log();

-- 8) Hütten: Kanal beim „Vermieter informiert“ --------------------------------------------------
alter table public.vt_huette_einsatz add column if not exists vermieter_informiert_kanal text;
alter table public.vt_huette_einsatz drop constraint if exists vt_huette_einsatz_kanal;
alter table public.vt_huette_einsatz add constraint vt_huette_einsatz_kanal check (
  vermieter_informiert_kanal is null or vermieter_informiert_kanal in ('telefon', 'email', 'whatsapp', 'persoenlich'));

-- 9) Funktionen -------------------------------------------------------------------------

-- Kontakt vor Ort + Aufbau-Hinweise speichern: wer Stände pflegt ODER Mietrecht (schreiben) hat.
-- Region gehört zu den Stammdaten des Stands und bleibt bei der Vertriebsplanung.
create or replace function public.vt_stand_aufbau_speichern(p_stand_id bigint, p_daten jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_gesperrt smallint[];
  v_vorbereitung text[];
begin
  if not (public.vt_darf(true) or public.vt_mieten_darf(true)) then
    raise exception 'Aufbau-Hinweise speichern: keine Berechtigung.';
  end if;
  if p_daten is null or jsonb_typeof(p_daten) <> 'object' then
    raise exception 'Aufbau-Hinweise: ungültige Daten.';
  end if;
  select coalesce(array_agg(distinct x::smallint order by x::smallint), '{}')
    into v_gesperrt
    from jsonb_array_elements_text(coalesce(p_daten -> 'aufbau_gesperrt', '[]'::jsonb)) x;
  select coalesce(array_agg(btrim(x)), '{}')
    into v_vorbereitung
    from jsonb_array_elements_text(coalesce(p_daten -> 'aufbau_vorbereitung', '[]'::jsonb)) x
   where btrim(x) <> '' and length(x) <= 200;

  update public.vt_stand set
    vor_ort_name = nullif(btrim(p_daten ->> 'vor_ort_name'), ''),
    vor_ort_funktion = nullif(btrim(p_daten ->> 'vor_ort_funktion'), ''),
    vor_ort_telefon = nullif(btrim(p_daten ->> 'vor_ort_telefon'), ''),
    aufbau_vorlauf_tage = nullif(p_daten ->> 'aufbau_vorlauf_tage', '')::smallint,
    aufbau_kanal = nullif(p_daten ->> 'aufbau_kanal', ''),
    aufbau_an = nullif(p_daten ->> 'aufbau_an', ''),
    aufbau_gesperrt = v_gesperrt,
    aufbau_vorbereitung = v_vorbereitung,
    lage = nullif(btrim(p_daten ->> 'lage'), ''),
    aufbau_hinweis = nullif(btrim(p_daten ->> 'aufbau_hinweis'), '')
  where id = p_stand_id;
  if not found then raise exception 'Stand nicht gefunden.'; end if;
end;
$$;
revoke all on function public.vt_stand_aufbau_speichern(bigint, jsonb) from public;
revoke all on function public.vt_stand_aufbau_speichern(bigint, jsonb) from anon;
grant execute on function public.vt_stand_aufbau_speichern(bigint, jsonb) to authenticated;

-- Vermieter am Stand setzen (nur Mietrecht schreiben; auch ohne Recht „Stände pflegen“)
create or replace function public.vt_stand_vermieter_setzen(p_stand_id bigint, p_vermieter_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.vt_mieten_darf(true) then
    raise exception 'Vermieter am Stand setzen: keine Berechtigung (Standmieten).';
  end if;
  if p_vermieter_id is not null and not exists (select 1 from public.vt_vermieter where id = p_vermieter_id) then
    raise exception 'Vermieter nicht gefunden.';
  end if;
  update public.vt_stand set vermieter_id = p_vermieter_id where id = p_stand_id;
  if not found then raise exception 'Stand nicht gefunden.'; end if;
end;
$$;
revoke all on function public.vt_stand_vermieter_setzen(bigint, bigint) from public;
revoke all on function public.vt_stand_vermieter_setzen(bigint, bigint) from anon;
grant execute on function public.vt_stand_vermieter_setzen(bigint, bigint) to authenticated;

-- Vorjahr übernehmen: Vereinbarung + Raten aus p_jahr - 1 nach p_jahr kopieren
-- (Daten um ein Jahr verschoben, Status „offen“, bezahlt/Rechnung/Vertragsdatum leer).
-- p_stand_id null = alle Stände, die im Vorjahr eine Vereinbarung haben und in p_jahr noch keine.
-- Rückgabe: Anzahl übernommener Vereinbarungen.
create or replace function public.vt_miete_vorjahr_uebernehmen(p_jahr int, p_stand_id bigint default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_alt record;
  v_neu_id bigint;
  v_anzahl int := 0;
begin
  if not public.vt_mieten_darf(true) then
    raise exception 'Vorjahr übernehmen: keine Berechtigung (Standmieten).';
  end if;
  if p_jahr is null or p_jahr not between 2001 and 2100 then
    raise exception 'Ungültiges Jahr.';
  end if;
  for v_alt in
    select m.* from public.vt_stand_miete m
     where m.saison_jahr = p_jahr - 1
       and (p_stand_id is null or m.stand_id = p_stand_id)
       and m.vertrag_status <> 'abgesagt'
       and not exists (select 1 from public.vt_stand_miete n where n.stand_id = m.stand_id and n.saison_jahr = p_jahr)
  loop
    insert into public.vt_stand_miete (stand_id, saison_jahr, betrag, einheit, zusatzkosten, kaution, zahlungsart,
      bar_rhythmus, verwendungszweck, gegenleistung_ware, vertrag_status, dauervertrag, notiz)
    values (v_alt.stand_id, p_jahr, v_alt.betrag, v_alt.einheit, v_alt.zusatzkosten, v_alt.kaution, v_alt.zahlungsart,
      v_alt.bar_rhythmus, v_alt.verwendungszweck, v_alt.gegenleistung_ware,
      case when v_alt.dauervertrag then 'bestaetigt' else 'offen' end, v_alt.dauervertrag, v_alt.notiz)
    returning id into v_neu_id;
    insert into public.vt_stand_miete_rate (miete_id, faellig_am, betrag, notiz)
    select v_neu_id, (r.faellig_am + interval '1 year')::date, r.betrag, r.notiz
      from public.vt_stand_miete_rate r where r.miete_id = v_alt.id;
    v_anzahl := v_anzahl + 1;
  end loop;
  return v_anzahl;
end;
$$;
revoke all on function public.vt_miete_vorjahr_uebernehmen(int, bigint) from public;
revoke all on function public.vt_miete_vorjahr_uebernehmen(int, bigint) from anon;
grant execute on function public.vt_miete_vorjahr_uebernehmen(int, bigint) to authenticated;
