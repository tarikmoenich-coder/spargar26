-- ============================================================================
-- Migration 2026-12-11: Antwort an den Ersteller + "erledigt"-Zähler
--
-- Nutzer 2026-12-11: Beim Erledigen soll der Admin einen Text hinterlegen
-- können, den der Ersteller sieht (was war das Problem, wie wurde es
-- behoben). Landet ein eigener Vorschlag auf "erledigt", zeigt ein grüner
-- Zähler im Menü das an, bis der Ersteller seine Vorschläge angesehen hat.
--
--   antwort              Text an den Ersteller (admin_notiz bleibt intern)
--   antwort_am           wann die Antwort zuletzt geändert wurde (Trigger)
--   ersteller_gesehen_am wann der Ersteller seine Liste zuletzt angesehen hat
--
-- Zähler = eigene Vorschläge mit Status erledigt, deren Erledigung oder
-- Antwort neuer ist als ersteller_gesehen_am.
-- Rechte: Antwort schreibt nur Admin (bestehende Update-Policy). Ersteller
-- lesen/quittieren nur über security-definer-Funktionen, nur eigene Zeilen,
-- nur mit aktiver Rolle. Ohne Login nichts.
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- ============================================================================

alter table public.verbesserungsvorschlag add column if not exists antwort text;
alter table public.verbesserungsvorschlag add column if not exists antwort_am timestamptz;
alter table public.verbesserungsvorschlag add column if not exists ersteller_gesehen_am timestamptz;

-- antwort_am automatisch setzen, wenn sich die Antwort ändert
create or replace function public.vorschlag_antwort_zeit()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.antwort is distinct from old.antwort then
    new.antwort_am := case when nullif(trim(coalesce(new.antwort, '')), '') is null then null else now() end;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_vorschlag_antwort_zeit on public.verbesserungsvorschlag;
create trigger trg_vorschlag_antwort_zeit before update on public.verbesserungsvorschlag
  for each row execute function public.vorschlag_antwort_zeit();

-- Eigene Vorschläge lesen, jetzt mit Antwort und "neu"-Kennzeichen.
-- Rückgabetyp ändert sich -> erst löschen (Fehler danach: Anweisung einfach
-- erneut ausführen).
drop function if exists public.meine_vorschlaege();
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
  erledigt_am timestamptz,
  antwort text,
  antwort_am timestamptz,
  neu boolean
)
language sql stable security definer set search_path = public as $$
  select v.id, v.erstellt_am, v.seite, v.seite_titel, v.art, v.text, v.screenshot, v.status, v.erledigt_am,
         v.antwort, v.antwort_am,
         (v.status = 'erledigt'
           and (v.ersteller_gesehen_am is null
                or v.ersteller_gesehen_am < greatest(v.erledigt_am, v.antwort_am))) as neu
    from public.verbesserungsvorschlag v
   where auth.uid() is not null
     and v.erstellt_von = auth.uid()
     and public.hat_aktive_rolle()
   order by v.erstellt_am desc
   limit 500;
$$;
revoke all on function public.meine_vorschlaege() from public, anon;
grant execute on function public.meine_vorschlaege() to authenticated;

-- Zahl für den grünen Zähler im Menü
create or replace function public.meine_vorschlaege_neu_erledigt()
returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int
    from public.verbesserungsvorschlag v
   where auth.uid() is not null
     and v.erstellt_von = auth.uid()
     and public.hat_aktive_rolle()
     and v.status = 'erledigt'
     and (v.ersteller_gesehen_am is null
          or v.ersteller_gesehen_am < greatest(v.erledigt_am, v.antwort_am));
$$;
revoke all on function public.meine_vorschlaege_neu_erledigt() from public, anon;
grant execute on function public.meine_vorschlaege_neu_erledigt() to authenticated;

-- Ersteller hat seine Liste angesehen -> Zähler weg (nur eigene Zeilen,
-- nur diese eine Spalte)
create or replace function public.meine_vorschlaege_gesehen()
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.hat_aktive_rolle() then
    raise exception 'Nicht angemeldet.';
  end if;
  update public.verbesserungsvorschlag
     set ersteller_gesehen_am = now()
   where erstellt_von = auth.uid()
     and status = 'erledigt';
end;
$$;
revoke all on function public.meine_vorschlaege_gesehen() from public, anon;
grant execute on function public.meine_vorschlaege_gesehen() to authenticated;
