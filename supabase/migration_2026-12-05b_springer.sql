-- ============================================================================
-- Migration 2026-12-05b: Springer aus der Landwirtschaft im Vertrieb einplanen
--
-- Nutzer 2026-12-05: Personal aus der Landwirtschaft "ausleihen". Ein
-- Häkchen "Springer" am Mitarbeiter: er taucht dann bei den Verkäufern auf
-- und wird ganz normal eingeplant, so als gehörte er zum Vertriebspersonal
-- (Saison-Liste, Verfügbarkeit, Grundplan, Tagesplan, Adressbuch mit
-- Telefonnummer). Lohn bleibt in der Landwirtschaft - an Lohn, Stunden
-- und Bereichs-Rechten ändert sich nichts.
--
-- Häkchen setzen dürfen nur Admin, Geschäftsführer oder HR Landwirtschaft
-- (Rolle "hr" mit Bereich LW).
--
-- Vertriebsplaner ohne Landwirtschafts-Recht sehen die Springer NICHT über
-- die Tabelle employees (Bereichs-Grenze bleibt), sondern nur über
-- vt_springer(): Name, Personalnummer, Führerschein, Geschlecht.
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole).
-- ============================================================================

alter table public.employees add column if not exists springer boolean not null default false;
-- employees hat Spaltenrechte (Stufe 0c): neue Spalte freigeben
grant select (springer), insert (springer), update (springer) on public.employees to authenticated;

-- Wer darf das Häkchen setzen? ---------------------------------------------------
create or replace function public.springer_darf_setzen()
returns boolean language sql stable security definer
set search_path = public
as $$
  select coalesce(public.is_admin(), false)
      or exists (
        select 1
          from profiles p
          join rolle r on r.id = any (p.rollen)
         where p.id = auth.uid() and p.aktiv
           and (r.id = 'geschaeftsfuehrer' or (r.id = 'hr' and 'LW' = any (r.bereiche)))
      );
$$;
revoke all on function public.springer_darf_setzen() from public, anon;
grant execute on function public.springer_darf_setzen() to authenticated;

create or replace function public.springer_pruefen()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  if new.springer is distinct from (case when tg_op = 'INSERT' then false else old.springer end)
     and auth.uid() is not null
     and not public.springer_darf_setzen() then
    raise exception 'Springer setzen dürfen nur Admin, Geschäftsführer oder HR Landwirtschaft.';
  end if;
  return new;
end;
$$;
revoke all on function public.springer_pruefen() from public, anon;
drop trigger if exists trg_springer_pruefen on public.employees;
create trigger trg_springer_pruefen before insert or update of springer on public.employees
  for each row execute function public.springer_pruefen();

-- Einplanen: Vertrieb ODER Springer ------------------------------------------------
create or replace function public.vt_nur_vertrieb_pruefen()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  if not exists (select 1 from employees where id = new.employee_id and (bereich = 'VT' or springer)) then
    raise exception 'Nur Personen aus dem Bereich Vertrieb oder Springer können verplant werden.';
  end if;
  return new;
end;
$$;
revoke all on function public.vt_nur_vertrieb_pruefen() from public, anon;

-- Springer für die Vertriebsplanung (nur Planungsfelder) ---------------------------
create or replace function public.vt_springer()
returns table (id uuid, personal_nr text, name text, vorname text, aktiv boolean, fuehrerschein_b boolean, geschlecht text, bereich text)
language sql stable security definer
set search_path = public
as $$
  select e.id, e.personal_nr, e.name, e.vorname, e.aktiv, e.fuehrerschein_b, e.geschlecht::text, e.bereich
    from employees e
   where e.springer and e.bereich <> 'VT'
     and public.vt_darf(false)
$$;
revoke all on function public.vt_springer() from public, anon;
grant execute on function public.vt_springer() to authenticated;

-- Telefonnummern: Springer wie Verkäufer -------------------------------------------
create or replace function public.vt_verkaeufer_telefone(p_saison int)
returns table (employee_id uuid, telefon text)
language sql stable security definer set search_path = public as $$
  select e.id, e.telefon_privat
    from vt_verkaeufer_saison vs
    join employees e on e.id = vs.employee_id
   where vs.saison_jahr = p_saison
     and (e.bereich = 'VT' or e.springer)
     and nullif(trim(e.telefon_privat), '') is not null
     and public.vt_darf(false)
$$;
revoke all on function public.vt_verkaeufer_telefone(int) from public;
revoke all on function public.vt_verkaeufer_telefone(int) from anon;
grant execute on function public.vt_verkaeufer_telefone(int) to authenticated;

create or replace function public.vt_adressbuch(p_saison int)
returns table (art text, schluessel text, name text, telefon text, zusatz text)
language sql stable security definer set search_path = public as $$
  select 'stand', s.id::text, s.name, f.nummer, nullif(trim(s.adresse), '')
    from vt_stand s
    join firmenhandy f on f.stand_id = s.id and f.aktiv
   where public.vt_darf(true) and s.aktiv
  union all
  select 'person', e.id::text, concat_ws(' ', e.vorname, e.name), e.telefon_privat, null
    from vt_verkaeufer_saison vs
    join employees e on e.id = vs.employee_id
   where public.vt_darf(true)
     and vs.saison_jahr = p_saison
     and (vs.ausgeschieden_ab is null or vs.ausgeschieden_ab > current_date)
     and (e.bereich = 'VT' or e.springer)
     and nullif(trim(e.telefon_privat), '') is not null
$$;
revoke all on function public.vt_adressbuch(int) from public;
revoke all on function public.vt_adressbuch(int) from anon;
grant execute on function public.vt_adressbuch(int) to authenticated;

-- Kontrolle
select count(*) filter (where springer) as springer from public.employees;
