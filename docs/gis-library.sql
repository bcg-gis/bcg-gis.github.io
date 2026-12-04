-- =============================================================================
-- BCG GIS — "🌍 Mənim Xəritəm" (HOME → Baza) — Google Earth tipli qovluq kitabxanası
-- Supabase → SQL Editor-da BİR DƏFƏ işə salın (təkrar işə salmaq zərərsizdir).
-- Oxuma: hamı (HOME-u görən bütün rollar) · Yazma: yalnız admin (is_admin()).
-- =============================================================================

create table if not exists public.gis_library (
    id          text primary key,
    parent_id   text,                                   -- null = kök səviyyə
    kind        text not null check (kind in ('folder', 'point', 'line', 'polygon')),
    name        text not null default '',
    description text not null default '',
    style       jsonb not null default '{}'::jsonb,     -- { icon, color, scale, width, fillOpacity }
    coords      jsonb,                                  -- point: [lng,lat] · line: [[lng,lat],...] · polygon: [[lng,lat],...]
    visible     boolean not null default true,
    open        boolean not null default false,         -- qovluq açıq/bağlı
    sort_order  double precision not null default 0,
    created_by  text,
    updated_by  text,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create index if not exists idx_gis_library_parent on public.gis_library (parent_id);

alter table public.gis_library enable row level security;

drop policy if exists "gis_library_read" on public.gis_library;
create policy "gis_library_read" on public.gis_library
    for select to anon, authenticated using (true);

drop policy if exists "gis_library_admin_write" on public.gis_library;
create policy "gis_library_admin_write" on public.gis_library
    for all to authenticated using (is_admin()) with check (is_admin());

grant select on public.gis_library to anon, authenticated;
grant insert, update, delete on public.gis_library to authenticated;

-- Canlı yenilənmə (başqa kompüterdə dəyişən dərhal görünsün)
do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'gis_library'
    ) then
        alter publication supabase_realtime add table public.gis_library;
    end if;
end $$;

-- Yoxlama: cədvəl hazırdır? (0 sətir qaytarmalıdır, xəta yox)
select count(*) as gis_library_rows from public.gis_library;
