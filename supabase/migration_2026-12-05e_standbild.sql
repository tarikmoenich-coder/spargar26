-- ============================================================================
-- Migration 2026-12-05e: Standbild (aus Google übernommen oder hochgeladen)
--
-- Nutzer 2026-12-05: Je Stand ein Bild - von Hand aus den Fotos des Google-
-- Unternehmensprofils gewählt (oder selbst hochgeladen). Angezeigt in der
-- Stände-Liste, in der Karte und auf dem Personenzettel. Die App speichert
-- eine KOPIE im eigenen Speicher (Bucket vertrieb-fotos, Ordner staende/),
-- damit das Bild bleibt, auch wenn es bei Google gelöscht wird.
-- Nichts läuft automatisch.
--
-- Lesen: Vertriebsplanung lesen; setzen: Vertriebsplanung schreiben.
-- Jede Anweisung einzeln wiederholbar.
-- ============================================================================

alter table public.vt_stand add column if not exists bild_pfad text;
alter table public.vt_stand add column if not exists bild_quelle text;
alter table public.vt_stand add column if not exists bild_google_name text;
alter table public.vt_stand add column if not exists bild_am timestamptz;
alter table public.vt_stand drop constraint if exists vt_stand_bild_quelle_check;
alter table public.vt_stand add constraint vt_stand_bild_quelle_check
  check (bild_quelle is null or bild_quelle in ('google', 'upload'));
alter table public.vt_stand drop constraint if exists vt_stand_bild_pfad_check;
alter table public.vt_stand add constraint vt_stand_bild_pfad_check
  check (bild_pfad is null or bild_pfad ~ '^staende/[0-9]+/[A-Za-z0-9_-]+\.(jpg|png|webp)$');

-- Bucket gibt es seit 2026-12-03c (privat); hier nur der Ordner staende/
insert into storage.buckets (id, name, public)
values ('vertrieb-fotos', 'vertrieb-fotos', false)
on conflict (id) do nothing;

drop policy if exists "vertrieb_standbild_lesen" on storage.objects;
create policy "vertrieb_standbild_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'vertrieb-fotos' and name like 'staende/%' and (select public.vt_darf(false)));
drop policy if exists "vertrieb_standbild_hochladen" on storage.objects;
create policy "vertrieb_standbild_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'vertrieb-fotos' and name like 'staende/%' and (select public.vt_darf(true)));
drop policy if exists "vertrieb_standbild_loeschen" on storage.objects;
create policy "vertrieb_standbild_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'vertrieb-fotos' and name like 'staende/%' and (select public.vt_darf(true)));

-- Kontrolle
select count(*) filter (where bild_pfad is not null) as mit_bild, count(*) as staende from public.vt_stand;
