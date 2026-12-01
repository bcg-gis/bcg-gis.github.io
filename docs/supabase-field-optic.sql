-- ============================================================================
-- BCG GIS — SAHƏ VƏ OPTİKÇİ MODULLARI ÜÇÜN SUPABASE SQL SXEMİ
-- Supabase SQL Editor-da bir dəfə işə salın.
-- ============================================================================

-- 1) SAHƏ VƏ OPTİKÇİ İNVENTARI (field_inventory)
create table if not exists public.field_inventory (
    id text primary key,
    project_id text,
    project_title text not null,
    region text,
    tsh_no text,
    geom_type text not null check (geom_type in ('point', 'line', 'polygon')),
    kind text not null,
    owner text not null default 'bcg' check (owner in ('bcg', 'other')),
    subfolder text not null,
    label text not null,
    coords jsonb not null,
    length_m numeric default 0,
    handed_to text,
    note text,
    photo_urls jsonb default '[]'::jsonb,
    source_role text not null default 'field' check (source_role in ('field', 'optic', 'admin')),
    work_date date default current_date,
    work_state text default 'partial' check (work_state in ('partial', 'done')),
    approval_status text not null default 'pending' check (approval_status in ('pending', 'map_ok', 'archived')),
    created_by text,
    created_by_name text,
    created_at timestamptz not null default now()
);

create index if not exists idx_field_inventory_project on public.field_inventory (project_id);
create index if not exists idx_field_inventory_status on public.field_inventory (approval_status);
create index if not exists idx_field_inventory_created on public.field_inventory (created_at desc);

-- 2) OPTİK QƏZALAR (optic_faults)
create table if not exists public.optic_faults (
    id text primary key,
    project_id text,
    tsh_no text,
    lat double precision not null,
    lng double precision not null,
    needed_material text,
    note text,
    before_photos jsonb default '[]'::jsonb,
    status text not null default 'active' check (status in ('active', 'resolved')),
    reported_by text,
    reported_by_name text,
    reported_at timestamptz not null default now(),
    resolved_by text,
    resolved_by_name text,
    resolved_at timestamptz,
    used_material text,
    resolve_note text,
    after_photos jsonb default '[]'::jsonb
);

create index if not exists idx_optic_faults_status on public.optic_faults (status);
create index if not exists idx_optic_faults_project on public.optic_faults (project_id);

-- 3) RLS SİYASƏTLƏRİ
alter table public.field_inventory enable row level security;
alter table public.optic_faults enable row level security;

drop policy if exists "field_inventory_all" on public.field_inventory;
create policy "field_inventory_all" on public.field_inventory
    for all using (true) with check (true);

drop policy if exists "optic_faults_all" on public.optic_faults;
create policy "optic_faults_all" on public.optic_faults
    for all using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant all on public.field_inventory to anon, authenticated;
grant all on public.optic_faults to anon, authenticated;

-- 4) STORAGE BUCKET: field-photos
insert into storage.buckets (id, name, public)
values ('field-photos', 'field-photos', true)
on conflict (id) do nothing;

drop policy if exists "field_photos_public_read" on storage.objects;
create policy "field_photos_public_read" on storage.objects
    for select using (bucket_id = 'field-photos');

drop policy if exists "field_photos_insert" on storage.objects;
create policy "field_photos_insert" on storage.objects
    for insert with check (bucket_id = 'field-photos');

drop policy if exists "field_photos_update" on storage.objects;
create policy "field_photos_update" on storage.objects
    for update using (bucket_id = 'field-photos');
