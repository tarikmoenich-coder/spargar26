-- ============================================================================
-- Migration 2026-12-03d: Vertrieb Paket 7 - Standkontrollen (Grundgerüst)
-- (docs/vertrieb-anregungen-plan.md). Nutzer 2026-12-03: Rolle "Kontrolleur"
-- (mehrere Personen), Stände mit Mängeln kommen im Kontrollplan wie bei den
-- Unterkünften häufiger dran. Die Prüfliste wird zum Schluss gemeinsam
-- ausgearbeitet - deshalb ist sie eine versionierte Vorlage (jsonb), keine
-- feste Spaltenliste. Version 1 ist nur ein Entwurf zum Ausprobieren.
--
--  1. Recht "vertrieb.kontrolle" (lesen / schreiben). Rollen mit Vertriebs-
--     planung bekommen es in derselben Stufe. Für die Kontrolleure legt der
--     Admin eine Rolle "Kontrolleur" an (nur dieses Recht, Bereich Vertrieb).
--  2. vt_kontrolle_darf() wie vt_huetten_darf().
--  3. vt_stand.kontroll_tage: Kontrolltakt je Stand (leer = Standard der App).
--  4. vt_kontrolle_vorlage: Prüfliste, versioniert. punkte = jsonb-Liste
--     [{id, bereich, text, typ, hinweis}] - typ z.B. "ok_mangel".
--  5. vt_kontrolle: eine Kontrolle eines Stands (Antworten je Punkt als jsonb,
--     damit eine geänderte Prüfliste alte Kontrollen nicht verfälscht).
--  6. vt_stand_mangel: Mängel mit Foto, offen bis erledigt.
--  7. Stände/Stand-Saison lesbar, Fotos unter "kontrollen/" im Speicher
--     "vertrieb-fotos" (aus Migration 2026-12-03c).
--
-- Jede Anweisung einzeln wiederholbar (Supabase-Konsole führt einzeln aus).
-- ============================================================================

-- 1) Recht ---------------------------------------------------------------------------
insert into public.recht_katalog (id, modul, titel, unter, sensibel, nur_lesen, sortierung)
values ('vertrieb.kontrolle', 'Vertrieb', 'Standkontrollen',
        'Kontrollplan, Stände kontrollieren (Prüfliste, Fotos), Mängel melden und erledigen',
        false, false, 40)
on conflict (id) do nothing;

update public.rolle
   set rechte = rechte || jsonb_build_object('vertrieb.kontrolle', rechte ->> 'vertrieb.planung')
 where not alle_rechte and rechte ? 'vertrieb.planung' and not (rechte ? 'vertrieb.kontrolle');

-- 2) Rechteprüfung ----------------------------------------------------------------------
create or replace function public.vt_kontrolle_darf(p_schreiben boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select darf_any(a) and 'VT' = any (bereiche_fuer(a))
  from (select case when p_schreiben then array['vertrieb.kontrolle:S']
                    else array['vertrieb.kontrolle:L', 'vertrieb.planung:L'] end as a) x;
$$;
revoke all on function public.vt_kontrolle_darf(boolean) from public;
revoke all on function public.vt_kontrolle_darf(boolean) from anon;
grant execute on function public.vt_kontrolle_darf(boolean) to authenticated;

-- 3) Kontrolltakt je Stand --------------------------------------------------------------
alter table public.vt_stand add column if not exists kontroll_tage smallint;
alter table public.vt_stand drop constraint if exists vt_stand_kontroll_tage_check;
alter table public.vt_stand add constraint vt_stand_kontroll_tage_check check (kontroll_tage is null or kontroll_tage between 1 and 365);

-- 4) Prüfliste (Vorlage) -----------------------------------------------------------------
create table if not exists public.vt_kontrolle_vorlage (
  id bigint generated always as identity primary key,
  version int not null unique,
  titel text not null,
  punkte jsonb not null default '[]'::jsonb check (jsonb_typeof(punkte) = 'array'),
  aktiv boolean not null default false,
  entwurf boolean not null default true,
  erstellt_am timestamptz not null default now()
);
-- höchstens eine aktive Vorlage
create unique index if not exists vt_kontrolle_vorlage_eine_aktiv on public.vt_kontrolle_vorlage (aktiv) where aktiv;

insert into public.vt_kontrolle_vorlage (version, titel, aktiv, entwurf, punkte)
select 1, 'Entwurf (wird gemeinsam ausgearbeitet)', true, true, '[
  {"id": "huette", "bereich": "Hütte", "text": "Zustand, sauber, Schäden, Dach/Plane dicht", "typ": "ok_mangel"},
  {"id": "schilder", "bereich": "Auftritt", "text": "Schild und Preisschilder vorhanden und richtig", "typ": "ok_mangel"},
  {"id": "waage", "bereich": "Waage & Kasse", "text": "Waage geeicht (Plakette gültig), sauber, Bon/Kasse funktioniert", "typ": "ok_mangel"},
  {"id": "ware", "bereich": "Ware", "text": "Frische, Präsentation, Kühlung, keine Ware am Boden", "typ": "ok_mangel"},
  {"id": "hygiene", "bereich": "Hygiene", "text": "Handwaschmöglichkeit, Kleidung, Müll", "typ": "ok_mangel"},
  {"id": "kasse", "bereich": "Waage & Kasse", "text": "Kasse und Wechselgeld in Ordnung", "typ": "ok_mangel"},
  {"id": "verkaeufer", "bereich": "Verkauf", "text": "Verkäufer pünktlich, freundlich, Namensschild", "typ": "ok_mangel"},
  {"id": "platz", "bereich": "Platz", "text": "Absprachen mit dem Vermieter eingehalten, Umgebung sauber", "typ": "ok_mangel"},
  {"id": "handy", "bereich": "Auftritt", "text": "Firmenhandy dabei und geladen", "typ": "ok_mangel"}
]'::jsonb
where not exists (select 1 from public.vt_kontrolle_vorlage);

alter table public.vt_kontrolle_vorlage enable row level security;
drop policy if exists "vt_kontrolle_lesen" on public.vt_kontrolle_vorlage;
create policy "vt_kontrolle_lesen" on public.vt_kontrolle_vorlage for select to authenticated
  using ((select public.vt_kontrolle_darf(false)));
-- Prüfliste ändern nur Admin (wird gemeinsam festgelegt)
drop policy if exists "vt_kontrolle_admin" on public.vt_kontrolle_vorlage;
create policy "vt_kontrolle_admin" on public.vt_kontrolle_vorlage for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
revoke all on public.vt_kontrolle_vorlage from anon;
grant select, insert, update, delete on public.vt_kontrolle_vorlage to authenticated;

-- 5) Kontrollen ---------------------------------------------------------------------------
create table if not exists public.vt_kontrolle (
  id bigint generated always as identity primary key,
  stand_id bigint not null references public.vt_stand (id) on delete cascade,
  vorlage_id bigint not null references public.vt_kontrolle_vorlage (id),
  kontrolliert_am timestamptz not null default now(),
  kontrolleur_id uuid default auth.uid() references public.profiles (id) on delete set null,
  -- {"<punkt_id>": {"wert": "ok"|"mangel"|"na", "notiz": "...", "foto_pfad": "..."}}
  antworten jsonb not null default '{}'::jsonb check (jsonb_typeof(antworten) = 'object'),
  -- true = alles in Ordnung (kein Mangel) - für den gestreckten Takt
  alles_ok boolean not null default true,
  notiz text,
  lat double precision,
  lng double precision
);
create index if not exists idx_vt_kontrolle_stand on public.vt_kontrolle (stand_id, kontrolliert_am desc);

alter table public.vt_kontrolle enable row level security;
drop policy if exists "vt_kontrolle_lesen" on public.vt_kontrolle;
create policy "vt_kontrolle_lesen" on public.vt_kontrolle for select to authenticated
  using ((select public.vt_kontrolle_darf(false)));
drop policy if exists "vt_kontrolle_anlegen" on public.vt_kontrolle;
create policy "vt_kontrolle_anlegen" on public.vt_kontrolle for insert to authenticated
  with check ((select public.vt_kontrolle_darf(true)) and kontrolleur_id = auth.uid());
-- Ändern/Löschen: nur Admin (Kontrollen sind Nachweise)
drop policy if exists "vt_kontrolle_admin" on public.vt_kontrolle;
create policy "vt_kontrolle_admin" on public.vt_kontrolle for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
revoke all on public.vt_kontrolle from anon;
grant select, insert, update, delete on public.vt_kontrolle to authenticated;
drop trigger if exists trg_audit_vt_kontrolle on public.vt_kontrolle;
create trigger trg_audit_vt_kontrolle after insert or update or delete on public.vt_kontrolle
  for each row execute function public.write_audit_log();

-- 6) Mängel -----------------------------------------------------------------------------
create table if not exists public.vt_stand_mangel (
  id bigint generated always as identity primary key,
  stand_id bigint not null references public.vt_stand (id) on delete cascade,
  kontrolle_id bigint references public.vt_kontrolle (id) on delete set null,
  punkt_id text,
  beschreibung text not null,
  foto_pfad text,
  gemeldet_am timestamptz not null default now(),
  gemeldet_von uuid default auth.uid() references public.profiles (id) on delete set null,
  status text not null default 'offen' check (status in ('offen', 'erledigt')),
  erledigt_am timestamptz,
  erledigt_von uuid references public.profiles (id) on delete set null,
  erledigt_notiz text,
  constraint vt_stand_mangel_erledigt check (status = 'offen' or erledigt_am is not null)
);
create index if not exists idx_vt_stand_mangel_offen on public.vt_stand_mangel (stand_id) where status = 'offen';

alter table public.vt_stand_mangel enable row level security;
drop policy if exists "vt_kontrolle_lesen" on public.vt_stand_mangel;
create policy "vt_kontrolle_lesen" on public.vt_stand_mangel for select to authenticated
  using ((select public.vt_kontrolle_darf(false)));
-- Mängel melden/erledigen: Kontrolleure und Vertriebsplanung (schreiben)
drop policy if exists "vt_kontrolle_pflegen" on public.vt_stand_mangel;
create policy "vt_kontrolle_pflegen" on public.vt_stand_mangel for all to authenticated
  using ((select public.vt_kontrolle_darf(true) or public.vt_darf(true)))
  with check ((select public.vt_kontrolle_darf(true) or public.vt_darf(true)));
revoke all on public.vt_stand_mangel from anon;
grant select, insert, update, delete on public.vt_stand_mangel to authenticated;
drop trigger if exists trg_audit_vt_stand_mangel on public.vt_stand_mangel;
create trigger trg_audit_vt_stand_mangel after insert or update or delete on public.vt_stand_mangel
  for each row execute function public.write_audit_log();

-- 7) Lesen für Kontrolleure + Fotos -------------------------------------------------------
drop policy if exists "vt_kontrolle_lesen" on public.vt_stand;
create policy "vt_kontrolle_lesen" on public.vt_stand for select to authenticated
  using ((select public.vt_kontrolle_darf(false)));
drop policy if exists "vt_kontrolle_lesen" on public.vt_stand_saison;
create policy "vt_kontrolle_lesen" on public.vt_stand_saison for select to authenticated
  using ((select public.vt_kontrolle_darf(false)));
-- Kontrolltakt je Stand ändern dürfen auch Kontrolleure? Nein - nur Vertriebsplanung
-- (bestehende vt_stand-Policies).

drop policy if exists "vertrieb_fotos_kontrolle_lesen" on storage.objects;
create policy "vertrieb_fotos_kontrolle_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'vertrieb-fotos' and name like 'kontrollen/%' and (select public.vt_kontrolle_darf(false)));
drop policy if exists "vertrieb_fotos_kontrolle_hochladen" on storage.objects;
create policy "vertrieb_fotos_kontrolle_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'vertrieb-fotos' and name like 'kontrollen/%'
              and (select public.vt_kontrolle_darf(true) or public.vt_darf(true)));
