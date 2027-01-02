-- ============================================================================
-- Migration 2027-01-02b: Stand-Abgleich mit der Warenwirtschaft (WaWi)
--
-- Plan: docs/verkaufssteuerung-plan.md, interner Verbindungsplan (Fluss A).
-- Ein Dienst auf dem Hetzner-Server liest nachts die Standorte aus der WaWi
-- (nur lesend) und meldet sie hier. Die Seite Vertrieb → WaWi ordnet sie den
-- Ständen zu und zeigt Abweichungen. In die WaWi wird nichts geschrieben.
--
--   vt_stand.wawi_nr     Standort-Nummer in der WaWi; leer = nicht zugeordnet
--   vt_wawi_stand        zuletzt gemeldeter Stand je WaWi-Standort (nur der
--                        Dienst schreibt, über wawi_staende_melden)
--   vt_wawi_lauf         Protokoll der Läufe (auch Fehler)
--   wawi_auto            eine Zeile: Hash des Dienst-Schlüssels. Der Schlüssel
--                        selbst liegt nur auf dem Server (/etc/wawi-abgleich.env);
--                        in der Datenbank steht nur sein SHA-256 - wie google_auto.
--   wawi_staende_melden  Aufruf für den Dienst (anon + Schlüssel, kein
--                        Supabase-Generalschlüssel)
--
-- Lesen: wer Vertrieb lesen darf (vt_darf(false)). Zuordnen (wawi_nr setzen)
-- läuft über die bestehenden Schreibrechte an vt_stand.
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

alter table public.vt_stand add column if not exists wawi_nr int;
alter table public.vt_stand drop constraint if exists vt_stand_wawi_nr_check;
alter table public.vt_stand add constraint vt_stand_wawi_nr_check check (wawi_nr is null or wawi_nr > 0);
create unique index if not exists vt_stand_wawi_nr_eindeutig
  on public.vt_stand (wawi_nr) where wawi_nr is not null;

create table if not exists public.vt_wawi_stand (
  wawi_id int primary key,               -- interne ID in der WaWi
  nr int not null,                       -- Standort-Nummer in der WaWi
  name text not null,
  status text,
  lat double precision,
  lng double precision,
  adresse jsonb,                         -- {street, house_no, zip, city}
  oeffnung jsonb,                        -- {mon: ["08:00","18:00",true], ...}
  preisgruppe text,
  sortiment text,
  erstmals_am timestamptz not null default now(),
  zuletzt_am timestamptz not null default now()
);
create index if not exists vt_wawi_stand_nr on public.vt_wawi_stand (nr);

create table if not exists public.vt_wawi_lauf (
  id bigint generated always as identity primary key,
  zeit timestamptz not null default now(),
  ok boolean not null,
  anzahl int not null default 0,
  meldung text
);

create table if not exists public.wawi_auto (
  id int primary key check (id = 1),
  schluessel_hash text
);
insert into public.wawi_auto (id) values (1) on conflict (id) do nothing;

alter table public.vt_wawi_stand enable row level security;
alter table public.vt_wawi_lauf enable row level security;
alter table public.wawi_auto enable row level security;
revoke all on public.vt_wawi_stand, public.vt_wawi_lauf, public.wawi_auto from anon;
revoke all on public.vt_wawi_stand, public.vt_wawi_lauf, public.wawi_auto from authenticated;
grant select on public.vt_wawi_stand, public.vt_wawi_lauf to authenticated;

drop policy if exists "vt_lesen" on public.vt_wawi_stand;
create policy "vt_lesen" on public.vt_wawi_stand for select to authenticated
  using ((select public.vt_darf(false)));
drop policy if exists "vt_lesen" on public.vt_wawi_lauf;
create policy "vt_lesen" on public.vt_wawi_lauf for select to authenticated
  using ((select public.vt_darf(false)));
-- wawi_auto: keine Policy -> für anon/authenticated unsichtbar

create or replace function public.wawi_auto_pruefen(p_schluessel text)
returns boolean language sql stable security definer
set search_path = public
as $$
  select coalesce(length(p_schluessel) >= 32, false)
     and exists (
       select 1 from wawi_auto
       where id = 1 and schluessel_hash is not null
         and schluessel_hash = encode(sha256(convert_to(p_schluessel, 'UTF8')), 'hex')
     );
$$;
revoke all on function public.wawi_auto_pruefen(text) from public;

-- Dienst meldet alle Standorte (p_staende = jsonb-Array) oder einen Fehler
-- (p_staende null, p_meldung = Fehlertext). Texte werden gekürzt, nur
-- erwartete Felder übernommen.
create or replace function public.wawi_staende_melden(p_schluessel text, p_staende jsonb, p_meldung text default null)
returns int language plpgsql security definer
set search_path = public
as $$
declare
  e jsonb;
  n int := 0;
begin
  if not wawi_auto_pruefen(p_schluessel) then
    raise exception 'Nicht berechtigt.';
  end if;
  if p_staende is null then
    insert into vt_wawi_lauf (ok, anzahl, meldung) values (false, 0, left(coalesce(p_meldung, 'Fehler'), 500));
    delete from vt_wawi_lauf where zeit < now() - interval '90 days';
    return 0;
  end if;
  if jsonb_typeof(p_staende) <> 'array' or jsonb_array_length(p_staende) > 1000 then
    raise exception 'Ungültige Einträge.';
  end if;
  for e in select * from jsonb_array_elements(p_staende) loop
    if jsonb_typeof(e) <> 'object' or (e ->> 'wawi_id') !~ '^[0-9]{1,9}$' or (e ->> 'nr') !~ '^[0-9]{1,9}$' then
      continue;
    end if;
    insert into vt_wawi_stand as w (wawi_id, nr, name, status, lat, lng, adresse, oeffnung, preisgruppe, sortiment, zuletzt_am)
    values (
      (e ->> 'wawi_id')::int,
      (e ->> 'nr')::int,
      left(coalesce(e ->> 'name', ''), 200),
      left(e ->> 'status', 40),
      case when (e ->> 'lat') ~ '^-?[0-9]+(\.[0-9]+)?$' and abs((e ->> 'lat')::double precision) <= 90 then (e ->> 'lat')::double precision end,
      case when (e ->> 'lng') ~ '^-?[0-9]+(\.[0-9]+)?$' and abs((e ->> 'lng')::double precision) <= 180 then (e ->> 'lng')::double precision end,
      case when jsonb_typeof(e -> 'adresse') = 'object' and length((e -> 'adresse')::text) < 2000 then e -> 'adresse' end,
      case when jsonb_typeof(e -> 'oeffnung') = 'object' and length((e -> 'oeffnung')::text) < 2000 then e -> 'oeffnung' end,
      left(e ->> 'preisgruppe', 100),
      left(e ->> 'sortiment', 100),
      now()
    )
    on conflict (wawi_id) do update set
      nr = excluded.nr, name = excluded.name, status = excluded.status, lat = excluded.lat, lng = excluded.lng,
      adresse = excluded.adresse, oeffnung = excluded.oeffnung, preisgruppe = excluded.preisgruppe,
      sortiment = excluded.sortiment, zuletzt_am = excluded.zuletzt_am;
    n := n + 1;
  end loop;
  insert into vt_wawi_lauf (ok, anzahl, meldung) values (true, n, left(p_meldung, 500));
  delete from vt_wawi_lauf where zeit < now() - interval '90 days';
  return n;
end;
$$;
revoke all on function public.wawi_staende_melden(text, jsonb, text) from public;
grant execute on function public.wawi_staende_melden(text, jsonb, text) to anon, authenticated;

-- Kontrolle
select (select count(*) from public.vt_wawi_stand) as wawi_staende,
       (select schluessel_hash is not null from public.wawi_auto where id = 1) as schluessel_gesetzt;
