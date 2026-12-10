-- ============================================================================
-- Migration 2026-12-10: Eigene Vorschläge für alle Nutzer
--
-- Nutzer 2026-12-10: Die Seite /vorschlaege auch für andere Nutzer, aber sehr
-- eingeschränkt: jeder sieht NUR seine eigenen Vorschläge mit Status (offen,
-- in Arbeit, …) und darf sie nur lesen oder stornieren.
--
-- Umsetzung ohne neue Tabellenrechte: Lesen und Stornieren laufen über zwei
-- Funktionen, die nur die eigenen Zeilen (erstellt_von = auth.uid()) und nur
-- unkritische Spalten liefern - die Notiz des Admins bleibt intern.
-- Die bestehenden Admin-Policies bleiben unverändert.
-- Ohne Login, ohne aktive Rolle oder inaktiv: nichts.
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

-- Neuer Status "storniert" (vom Nutzer selbst zurückgezogen)
alter table public.verbesserungsvorschlag drop constraint if exists verbesserungsvorschlag_status_check;
alter table public.verbesserungsvorschlag add constraint verbesserungsvorschlag_status_check
  check (status in ('offen', 'in_arbeit', 'erledigt', 'abgelehnt', 'storniert'));

-- Eigene Vorschläge lesen (ohne admin_notiz)
create or replace function public.meine_vorschlaege()
returns table (
  id bigint,
  erstellt_am timestamptz,
  seite text,
  seite_titel text,
  art text,
  text text,
  screenshot text,
  status text,
  erledigt_am timestamptz
)
language sql stable security definer set search_path = public as $$
  select v.id, v.erstellt_am, v.seite, v.seite_titel, v.art, v.text, v.screenshot, v.status, v.erledigt_am
    from public.verbesserungsvorschlag v
   where auth.uid() is not null
     and v.erstellt_von = auth.uid()
     and public.hat_aktive_rolle()
   order by v.erstellt_am desc
   limit 500;
$$;
revoke all on function public.meine_vorschlaege() from public, anon;
grant execute on function public.meine_vorschlaege() to authenticated;

-- Eigenen Vorschlag stornieren (nur solange offen oder in Arbeit)
create or replace function public.vorschlag_stornieren(p_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  if auth.uid() is null or not public.hat_aktive_rolle() then
    raise exception 'Nicht angemeldet.';
  end if;
  select status into v_status from public.verbesserungsvorschlag
   where id = p_id and erstellt_von = auth.uid()
   for update;
  if not found then raise exception 'Vorschlag nicht gefunden.'; end if;
  if v_status not in ('offen', 'in_arbeit') then
    raise exception 'Dieser Vorschlag ist schon abgeschlossen.';
  end if;
  update public.verbesserungsvorschlag
     set status = 'storniert', erledigt_am = now()
   where id = p_id;
end;
$$;
revoke all on function public.vorschlag_stornieren(bigint) from public, anon;
grant execute on function public.vorschlag_stornieren(bigint) to authenticated;
