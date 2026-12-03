-- ============================================================================
-- Migration 2026-12-03b: Vertrieb Paket 3 + 4 (docs/vertrieb-anregungen-plan.md)
--
-- Paket 3 - Grundplan "gültig ab":
--   vt_grundplan bleibt der Plan ab Saisonbeginn (unverändert).
--   vt_grundplan_wechsel  "ab Datum X steht Person Y an Stand/Tag/Halbtag"
--                         (employee_id leer = ab da unbesetzt). Für einen Tag
--                         gilt der Grundplan plus der jeweils letzte Wechsel
--                         mit ab_datum <= Tag. Die Vergangenheit bleibt so
--                         unverändert (Nutzer 2026-12-03: "Der Grundplan wird
--                         dann immer nur AB einem Datum verändert").
--   vt_verkaeufer_saison.ausgeschieden_ab  ab diesem Tag kein Kandidat mehr.
--
-- Paket 4 - Telefonnummern:
--   firmenhandy.stand_id   Firmenhandy einem Stand zuordnen (je Stand eins).
--   vt_verkaeufer_telefone(saison)  private Nummern der Verkäufer - nur für
--                          Nutzer mit Vertriebs-Leserecht (telefon_privat ist
--                          sonst gesperrt, Migration 2026-11-24e).
--   vt_firmenhandys()      Nummern-Pool OHNE Inhaber (nur Nummer + Stand),
--                          für die Auswahl im Stand-Formular.
--   vt_firmenhandy_stand_setzen(stand, handy)  Zuordnung, Vertrieb-Schreibrecht.
--   vt_adressbuch(saison)  Inhalt des Nextcloud-Adressbuchs "Vertrieb"
--                          (Stände mit Telefon + Verkäufer mit Privatnummer).
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole führt einzeln aus).
-- ============================================================================

-- --- Paket 3: Wechsel ab Datum ---------------------------------------------------
create table if not exists public.vt_grundplan_wechsel (
  id bigint generated always as identity primary key,
  saison_jahr int not null check (saison_jahr between 2000 and 2100),
  stand_id bigint not null references public.vt_stand (id) on delete cascade,
  wochentag smallint not null check (wochentag between 1 and 7),
  halbtag text not null check (halbtag in ('VM', 'NM')),
  ab_datum date not null,
  employee_id uuid references public.employees (id) on delete cascade,
  geaendert_am timestamptz not null default now(),
  geaendert_von uuid default auth.uid(),
  constraint vt_grundplan_wechsel_feld unique (saison_jahr, stand_id, wochentag, halbtag, ab_datum),
  constraint vt_grundplan_wechsel_jahr check (extract(year from ab_datum) = saison_jahr)
);
create index if not exists idx_vt_grundplan_wechsel_person on public.vt_grundplan_wechsel (employee_id, saison_jahr);

alter table public.vt_grundplan_wechsel enable row level security;
drop policy if exists "vt_lesen" on public.vt_grundplan_wechsel;
create policy "vt_lesen" on public.vt_grundplan_wechsel for select to authenticated
  using ((select public.vt_darf(false)));
drop policy if exists "vt_pflegen" on public.vt_grundplan_wechsel;
create policy "vt_pflegen" on public.vt_grundplan_wechsel for all to authenticated
  using ((select public.vt_darf(true)))
  with check ((select public.vt_darf(true)));
revoke all on public.vt_grundplan_wechsel from anon;
grant select, insert, update, delete on public.vt_grundplan_wechsel to authenticated;

-- Nur Verkäufer (Trigger aus V2) - leer = ab da unbesetzt ist erlaubt
drop trigger if exists trg_vt_nur_vertrieb on public.vt_grundplan_wechsel;
create trigger trg_vt_nur_vertrieb before insert or update of employee_id on public.vt_grundplan_wechsel
  for each row when (new.employee_id is not null) execute function public.vt_nur_vertrieb_pruefen();
drop trigger if exists trg_audit_vt_grundplan_wechsel on public.vt_grundplan_wechsel;
create trigger trg_audit_vt_grundplan_wechsel after insert or update or delete on public.vt_grundplan_wechsel
  for each row execute function public.write_audit_log();

alter table public.vt_verkaeufer_saison add column if not exists ausgeschieden_ab date;

-- --- Paket 4: Firmenhandy am Stand -------------------------------------------------
alter table public.firmenhandy add column if not exists stand_id bigint
  references public.vt_stand (id) on delete set null;
create unique index if not exists firmenhandy_stand_einmal
  on public.firmenhandy (stand_id) where stand_id is not null;

-- Private Nummern der Verkäufer einer Saison (nur Vertriebs-Leserecht)
create or replace function public.vt_verkaeufer_telefone(p_saison int)
returns table (employee_id uuid, telefon text)
language sql stable security definer set search_path = public as $$
  select e.id, e.telefon_privat
    from vt_verkaeufer_saison vs
    join employees e on e.id = vs.employee_id
   where vs.saison_jahr = p_saison
     and e.bereich = 'VT'
     and nullif(trim(e.telefon_privat), '') is not null
     and public.vt_darf(false)
$$;
revoke all on function public.vt_verkaeufer_telefone(int) from public;
revoke all on function public.vt_verkaeufer_telefone(int) from anon;
grant execute on function public.vt_verkaeufer_telefone(int) to authenticated;

-- Nummern-Pool ohne Inhaber: nur aktive Nummern, mit zugeordnetem Stand
create or replace function public.vt_firmenhandys()
returns table (id bigint, nummer text, stand_id bigint)
language sql stable security definer set search_path = public as $$
  select f.id, f.nummer, f.stand_id
    from firmenhandy f
   where f.aktiv and public.vt_darf(false)
   order by f.nummer
$$;
revoke all on function public.vt_firmenhandys() from public;
revoke all on function public.vt_firmenhandys() from anon;
grant execute on function public.vt_firmenhandys() to authenticated;

-- Firmenhandy einem Stand zuordnen (p_handy null = Stand ohne Telefon).
-- Ein Stand hat höchstens ein Handy; ein Handy gehört höchstens zu einem Stand.
create or replace function public.vt_firmenhandy_stand_setzen(p_stand bigint, p_handy bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.vt_darf(true) then
    raise exception 'Keine Berechtigung' using errcode = '42501';
  end if;
  if not exists (select 1 from vt_stand where id = p_stand) then
    raise exception 'Stand % gibt es nicht', p_stand;
  end if;
  if p_handy is not null and not exists (select 1 from firmenhandy where id = p_handy and aktiv) then
    raise exception 'Firmenhandy % gibt es nicht oder ist nicht aktiv', p_handy;
  end if;
  update firmenhandy set stand_id = null
   where stand_id = p_stand and (p_handy is null or id <> p_handy);
  if p_handy is not null then
    update firmenhandy set stand_id = p_stand where id = p_handy;
  end if;
end $$;
revoke all on function public.vt_firmenhandy_stand_setzen(bigint, bigint) from public;
revoke all on function public.vt_firmenhandy_stand_setzen(bigint, bigint) from anon;
grant execute on function public.vt_firmenhandy_stand_setzen(bigint, bigint) to authenticated;

-- Inhalt des Adressbuchs "Vertrieb": aktive Stände mit Firmenhandy und
-- Verkäufer der Saison mit Privatnummer (ohne Ausgeschiedene). Nur mit
-- Vertriebs-Schreibrecht (wird nur vom Sync-Knopf gebraucht).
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
     and e.bereich = 'VT'
     and nullif(trim(e.telefon_privat), '') is not null
$$;
revoke all on function public.vt_adressbuch(int) from public;
revoke all on function public.vt_adressbuch(int) from anon;
grant execute on function public.vt_adressbuch(int) to authenticated;
