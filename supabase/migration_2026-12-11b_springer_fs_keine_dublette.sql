-- ============================================================================
-- Migration 2026-12-11b: Vorschläge #28 und #26
--
-- #28 (Vertrieb → Verfügbarkeit): Springer sind Landwirtschafts-Personal, der
--     Vertrieb darf deren Stammsatz nicht ändern (Bereichsgrenze). Den
--     Führerschein-HAKEN (Planungsangabe) soll die Vertriebsplanung trotzdem
--     setzen können - nur diese eine Spalte, nur bei Springern. Die Kopie
--     (Nachweis) bleibt Sache der Personalakte.
--
-- #26 (Personal → Zusammenführen): "keine Dublette" galt nur bis zum
--     Neuladen. Jetzt dauerhaft gespeichert (Tabelle personal_keine_dublette),
--     zurücknehmbar.
--
-- Rechte: ohne Login nichts. Springer-Haken nur mit Vertrieb-Schreibrecht
-- (vt_darf(true)). Dubletten-Liste nur mit personal.verwaltung:S und nur für
-- Personen der eigenen Bereiche.
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- ============================================================================

-- ---------- #28 Springer: Führerschein-Haken ----------------------------------
create or replace function public.vt_springer_fuehrerschein_setzen(p_id uuid, p_wert boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.vt_darf(true) then
    raise exception 'Keine Berechtigung.';
  end if;
  update employees
     set fuehrerschein_b = coalesce(p_wert, false)
   where id = p_id
     and springer
     and bereich <> 'VT';
  if not found then
    raise exception 'Kein Springer gefunden.';
  end if;
end;
$$;
revoke all on function public.vt_springer_fuehrerschein_setzen(uuid, boolean) from public, anon;
grant execute on function public.vt_springer_fuehrerschein_setzen(uuid, boolean) to authenticated;

-- ---------- #26 "keine Dublette" dauerhaft -----------------------------------
create table if not exists public.personal_keine_dublette (
  id bigint generated always as identity primary key,
  employee_a uuid not null references public.employees (id) on delete cascade,
  employee_b uuid not null references public.employees (id) on delete cascade,
  erstellt_von uuid default auth.uid() references public.profiles (id) on delete set null,
  erstellt_am timestamptz not null default now(),
  constraint personal_keine_dublette_reihenfolge check (employee_a < employee_b),
  constraint personal_keine_dublette_eindeutig unique (employee_a, employee_b)
);

alter table public.personal_keine_dublette enable row level security;

drop policy if exists "keine_dublette_lesen" on public.personal_keine_dublette;
create policy "keine_dublette_lesen" on public.personal_keine_dublette for select to authenticated
  using ((select public.darf_any(array['personal.verwaltung:S']))
         and public.darf_mitarbeiter(employee_a) and public.darf_mitarbeiter(employee_b));

drop policy if exists "keine_dublette_eintragen" on public.personal_keine_dublette;
create policy "keine_dublette_eintragen" on public.personal_keine_dublette for insert to authenticated
  with check ((select public.darf_any(array['personal.verwaltung:S']))
              and erstellt_von = auth.uid()
              and public.darf_mitarbeiter(employee_a) and public.darf_mitarbeiter(employee_b));

drop policy if exists "keine_dublette_loeschen" on public.personal_keine_dublette;
create policy "keine_dublette_loeschen" on public.personal_keine_dublette for delete to authenticated
  using ((select public.darf_any(array['personal.verwaltung:S']))
         and public.darf_mitarbeiter(employee_a) and public.darf_mitarbeiter(employee_b));

revoke all on public.personal_keine_dublette from anon;
grant select, insert, delete on public.personal_keine_dublette to authenticated;
