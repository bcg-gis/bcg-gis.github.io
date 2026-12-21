-- v248: Xəritə redaktələri (xətt / nöqtə koordinatları) üçün ORTAQ cədvəl
-- Admin "Xəritədə redaktə" → "Yadda saxla" edəndə buraya yazılır.
-- Hamı (o cümlədən pmdesk / sitesurvey-dəki parolsuz Status baxışı) buradan oxuyur.
-- Supabase → SQL Editor → bu faylın hamısını yapışdırın → Run.

create table if not exists public.pmo_geom_overrides (
  key        text primary key,
  coords     jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.pmo_geom_overrides enable row level security;

drop policy if exists pmo_geom_read_all on public.pmo_geom_overrides;
create policy pmo_geom_read_all on public.pmo_geom_overrides
  for select to anon, authenticated
  using (true);

drop policy if exists pmo_geom_write_admin on public.pmo_geom_overrides;
create policy pmo_geom_write_admin on public.pmo_geom_overrides
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select on public.pmo_geom_overrides to anon, authenticated;
grant insert, update, delete on public.pmo_geom_overrides to authenticated;
