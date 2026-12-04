-- ============================================================================
-- Migration 2026-12-04e: zuletzt bei Google gelesener Stand je Verkaufsstand
--
-- Nutzer 2026-12-04: In der Stände-Liste soll man sehen, ob Google aktuell
-- ist - ohne dass die Seite jedes Mal Google fragt. Gespeichert wird, was
-- Google zuletzt gemeldet hat (Öffnungszeiten, Sondertage, Status), und wann.
-- Die App vergleicht das live mit ihren eigenen Zeiten.
--
-- Geschrieben wird:
--   - beim Öffnen der Google-Seite (wer Vertriebsplanung schreiben darf),
--   - nach jedem erfolgreichen Senden,
--   - beim täglichen Lauf (google_auto_ist, mit CRON_SECRET wie
--     google_auto_daten - kein Supabase-Generalschlüssel).
--
-- Nur Google-Öffnungsdaten, keine Personendaten. Kein Änderungsprotokoll-
-- Trigger (wird täglich überschrieben). Jede Anweisung einzeln wiederholbar.
-- ============================================================================

create table if not exists public.vt_google_ist (
  stand_id bigint primary key references public.vt_stand (id) on delete cascade,
  google_id text not null,
  ist jsonb not null,
  geprueft_am timestamptz not null default now()
);

alter table public.vt_google_ist enable row level security;
revoke all on public.vt_google_ist from anon;
grant select, insert, update on public.vt_google_ist to authenticated;
drop policy if exists "vt_lesen" on public.vt_google_ist;
create policy "vt_lesen" on public.vt_google_ist for select to authenticated
  using ((select public.vt_darf(false)));
drop policy if exists "vt_schreiben" on public.vt_google_ist;
create policy "vt_schreiben" on public.vt_google_ist for insert to authenticated
  with check ((select public.vt_darf(true)));
drop policy if exists "vt_aendern" on public.vt_google_ist;
create policy "vt_aendern" on public.vt_google_ist for update to authenticated
  using ((select public.vt_darf(true)))
  with check ((select public.vt_darf(true)));

-- Täglicher Lauf: Liste [{stand_id, google_id, ist}] speichern.
create or replace function public.google_auto_ist(p_schluessel text, p_ist jsonb)
returns void language plpgsql security definer
set search_path = public
as $$
declare
  e jsonb;
begin
  if not google_auto_pruefen(p_schluessel) then
    raise exception 'Nicht berechtigt.';
  end if;
  if jsonb_typeof(p_ist) <> 'array' or jsonb_array_length(p_ist) > 500 then
    raise exception 'Ungültige Einträge.';
  end if;
  for e in select * from jsonb_array_elements(p_ist) loop
    if jsonb_typeof(e -> 'ist') <> 'object' then
      continue;
    end if;
    insert into vt_google_ist (stand_id, google_id, ist, geprueft_am)
    select s.id, left(e ->> 'google_id', 40), e -> 'ist', now()
    from vt_stand s
    where s.id = (e ->> 'stand_id')::bigint
    on conflict (stand_id) do update
      set google_id = excluded.google_id, ist = excluded.ist, geprueft_am = excluded.geprueft_am;
  end loop;
end;
$$;
revoke all on function public.google_auto_ist(text, jsonb) from public;
grant execute on function public.google_auto_ist(text, jsonb) to anon, authenticated;

-- Kontrolle
select count(*) as gespeichert from public.vt_google_ist;
