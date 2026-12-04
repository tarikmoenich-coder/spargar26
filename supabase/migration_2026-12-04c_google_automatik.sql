-- ============================================================================
-- Migration 2026-12-04c: täglicher automatischer Google-Abgleich
--
-- Nutzer 2026-12-04: Die App sendet jeden Morgen selbst an Google, was sich
-- geändert hat (Eröffnung/Schluss, Zeiten, geschlossene Tage, Kunden-
-- änderungen zurücksetzen). Um diese Zeit ist niemand angemeldet, deshalb:
--
--   KEIN Supabase-Generalschlüssel. Stattdessen zwei eng begrenzte
--   Funktionen, die nur mit einem geheimen Wert (CRON_SECRET, nur in Vercel)
--   arbeiten. In der Datenbank steht nur dessen SHA-256-Hash.
--     google_auto_daten()      liest NUR Stände mit Google-Zuordnung, ihre
--                              Zeiten, Saison, Feiertage, geschlossene Tage
--                              und den verschlüsselten Google-Zugang -
--                              keine Personen-, Lohn- oder sonstigen Daten.
--     google_auto_protokoll()  schreibt NUR das Google-Protokoll, den zuletzt
--                              übertragenen Stand und das Laufergebnis.
--
--   google_auto   genau eine Zeile: an/aus, Hash, Obergrenze je Lauf,
--                 letzter Lauf. An/aus und Obergrenze ändert nur ein Admin.
--
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

create table if not exists public.google_auto (
  id smallint primary key default 1 check (id = 1),
  aktiv boolean not null default false,
  schluessel_hash text,
  max_aenderungen int not null default 20 check (max_aenderungen between 1 and 200),
  letzter_lauf_am timestamptz,
  letzter_lauf jsonb,
  geaendert_am timestamptz not null default now(),
  geaendert_von uuid references public.profiles (id) on delete set null default auth.uid()
);

alter table public.google_auto enable row level security;
drop policy if exists "google_auto_lesen" on public.google_auto;
create policy "google_auto_lesen" on public.google_auto for select to authenticated
  using ((select public.is_admin()) or (select public.vt_darf(false)));
drop policy if exists "google_auto_pflegen" on public.google_auto;
create policy "google_auto_pflegen" on public.google_auto for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
revoke all on public.google_auto from anon;
grant select, insert, update on public.google_auto to authenticated;

-- Prüft den geheimen Wert gegen den gespeicherten Hash. Ob die Automatik an ist,
-- entscheidet der Server (Probelauf geht auch bei ausgeschalteter Automatik).
create or replace function public.google_auto_pruefen(p_schluessel text)
returns boolean language sql stable security definer
set search_path = public
as $$
  select coalesce(length(p_schluessel) >= 32, false)
     and exists (
       select 1 from google_auto
       where id = 1 and schluessel_hash is not null
         and schluessel_hash = encode(sha256(convert_to(p_schluessel, 'UTF8')), 'hex')
     );
$$;
revoke all on function public.google_auto_pruefen(text) from public, anon, authenticated;

create or replace function public.google_auto_daten(p_schluessel text)
returns jsonb language plpgsql stable security definer
set search_path = public
as $$
declare
  v_heute date := (now() at time zone 'Europe/Berlin')::date;
  v_jahr int := extract(year from (now() at time zone 'Europe/Berlin'))::int;
begin
  if not google_auto_pruefen(p_schluessel) then
    return null;
  end if;
  return jsonb_build_object(
    'heute', v_heute,
    'aktiv', (select aktiv from google_auto where id = 1),
    'max', (select max_aenderungen from google_auto where id = 1),
    'token', (select token_verschluesselt from google_zugang where id = 1),
    'staende', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nummer', s.nummer, 'name', s.name, 'google_id', s.google_id) order by s.nummer)
                         from vt_stand s where s.aktiv and s.google_id is not null), '[]'::jsonb),
    'zeiten', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'stand_id', z.stand_id, 'wochentag', z.wochentag, 'halbtag', z.halbtag, 'von', z.von, 'bis', z.bis))
                        from vt_stand_zeit z join vt_stand s on s.id = z.stand_id
                        where s.aktiv and s.google_id is not null), '[]'::jsonb),
    'saison', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'stand_id', x.stand_id, 'saison_jahr', x.saison_jahr, 'eroeffnung', x.eroeffnung, 'schluss', x.schluss))
                        from vt_stand_saison x where x.saison_jahr in (v_jahr, v_jahr + 1)), '[]'::jsonb),
    'feiertage', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'datum', f.datum, 'name', f.name))
                           from vt_feiertag f where f.datum >= v_heute), '[]'::jsonb),
    -- nur geschlossene Halbtage, ohne Personenbezug
    'aenderungen', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'datum', a.datum, 'stand_id', a.stand_id, 'halbtag', a.halbtag, 'geschlossen', true))
                             from vt_tag_aenderung a where a.datum >= v_heute and a.geschlossen), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.google_auto_daten(text) from public;
grant execute on function public.google_auto_daten(text) to anon, authenticated;

create or replace function public.google_auto_protokoll(p_schluessel text, p_lauf jsonb, p_eintraege jsonb)
returns void language plpgsql security definer
set search_path = public
as $$
declare
  e jsonb;
  v_probe boolean := coalesce((p_lauf ->> 'probelauf')::boolean, true);
begin
  if not google_auto_pruefen(p_schluessel) then
    raise exception 'Nicht berechtigt.';
  end if;
  if jsonb_typeof(p_eintraege) <> 'array' or jsonb_array_length(p_eintraege) > 300 then
    raise exception 'Ungültige Einträge.';
  end if;
  for e in select * from jsonb_array_elements(p_eintraege) loop
    insert into vt_google_protokoll (stand_id, probelauf, ok, meldung, gesendet, von)
    values ((e ->> 'stand_id')::bigint, v_probe, coalesce((e ->> 'ok')::boolean, false), left(e ->> 'meldung', 500), e -> 'gesendet', null);
    if not v_probe and coalesce((e ->> 'ok')::boolean, false) and e ? 'soll' then
      insert into vt_google_abgleich (stand_id, soll, art, uebertragen_am, uebertragen_von)
      values ((e ->> 'stand_id')::bigint, e -> 'soll', 'api', now(), null)
      on conflict (stand_id) do update set soll = excluded.soll, art = 'api', uebertragen_am = now(), uebertragen_von = null;
    end if;
  end loop;
  update google_auto set letzter_lauf_am = now(), letzter_lauf = p_lauf where id = 1;
end;
$$;
revoke all on function public.google_auto_protokoll(text, jsonb, jsonb) from public;
grant execute on function public.google_auto_protokoll(text, jsonb, jsonb) to anon, authenticated;
