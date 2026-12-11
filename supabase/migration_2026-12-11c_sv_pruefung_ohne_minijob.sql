-- ============================================================================
-- Migration 2026-12-11c: 105-Tage-Prüfung ohne Minijob (Vorschlag #23)
--
-- Nutzer 2026-12-11: Minijob (geringfügig) gehört nicht in die 15-Wochen-/
-- 105-Tage-Prüfung, ebenso wenig wie SV-pflichtige. Geprüft werden damit
-- pauschal, kurzfristig und Lohnsteuerklasse 1. (Personen, die als "StKl 1"
-- erfasst sind, aber eigentlich SV-pflichtig sind, stellt das Personalbüro im
-- Personalstamm auf "SV-pflichtig" um - dann fallen sie ebenfalls heraus.)
--
-- Die View employee_sv_pruefung ist über viele Migrationen gewachsen; ihr
-- Live-Text wird deshalb NICHT neu abgeschrieben, sondern nur die eine
-- Bedingung ersetzt (gleiches Vorgehen wie Migration 2026-11-28 Rechte):
--   abrechnungsart <> 'sozialversicherungspflichtig'
--   -> abrechnungsart <> ALL (ARRAY['sozialversicherungspflichtig', 'minijob'])
-- Optionen der View (security_invoker usw.) bleiben erhalten.
-- Ein einziger DO-Block (Supabase-Konsole), wiederholbar.
-- ============================================================================

do $$
declare
  v_oid oid;
  v_opt text[];
  v_def text;
  v_neu text;
begin
  select c.oid, c.reloptions, pg_get_viewdef(c.oid, false)
    into v_oid, v_opt, v_def
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'employee_sv_pruefung' and c.relkind = 'v';
  if v_oid is null then
    raise exception 'View employee_sv_pruefung nicht gefunden.';
  end if;

  if v_def ~ '''minijob''::(public\.)?abrechnungsart' then
    raise notice 'Minijob ist schon ausgenommen - nichts zu tun.';
    return;
  end if;

  v_neu := regexp_replace(
    v_def,
    '<> ''sozialversicherungspflichtig''::((?:public\.)?abrechnungsart)',
    '<> ALL (ARRAY[''sozialversicherungspflichtig''::\1, ''minijob''::\1])');

  if v_neu = v_def then
    raise exception 'Bedingung auf sozialversicherungspflichtig nicht gefunden - bitte melden, nichts geändert.';
  end if;
  if (length(v_def) - length(replace(v_def, '''sozialversicherungspflichtig''', ''))) / length('''sozialversicherungspflichtig''') <> 1 then
    raise exception 'Bedingung kommt nicht genau einmal vor - bitte melden, nichts geändert.';
  end if;

  execute format('create or replace view public.employee_sv_pruefung as %s', rtrim(rtrim(v_neu), ';'));
  if v_opt is not null then
    execute format('alter view public.employee_sv_pruefung set (%s)', array_to_string(v_opt, ', '));
  end if;
  raise notice 'employee_sv_pruefung: Minijob ausgenommen.';
end $$;

-- Kontrolle: sollte true liefern
select pg_get_viewdef('public.employee_sv_pruefung'::regclass) ~ 'minijob' as minijob_ausgenommen,
       (select reloptions from pg_class where oid = 'public.employee_sv_pruefung'::regclass) as optionen;
