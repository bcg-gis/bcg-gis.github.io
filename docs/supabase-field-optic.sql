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

-- 5) NÖQTƏ TƏYİNİ / İLKİN BAXIŞ SXEMLƏRİ (site_surveys — İcra bazasından TAM AYRI!)
create table if not exists public.site_surveys (
    id text primary key,
    project_id text,
    project_title text not null,
    region text,
    point_name text not null,
    lat double precision,
    lng double precision,
    optic_source text,
    electric_source text,
    note text,
    photo_urls jsonb default '[]'::jsonb,
    items jsonb not null default '[]'::jsonb,
    created_by text,
    created_by_name text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists idx_site_surveys_project on public.site_surveys (project_title);
create index if not exists idx_site_surveys_point on public.site_surveys (point_name);
create index if not exists idx_site_surveys_created on public.site_surveys (created_at desc);

alter table public.site_surveys enable row level security;

drop policy if exists "site_surveys_all" on public.site_surveys;
create policy "site_surveys_all" on public.site_surveys
    for all using (true) with check (true);

grant all on public.site_surveys to anon, authenticated;

-- 6) PWA WEB PUSH ABUNƏLƏRİ (push_subscriptions — Sayt bağlı olanda belə səsli ekran bildirişi üçün)
create table if not exists public.push_subscriptions (
    endpoint text primary key,
    p256dh text not null,
    auth text not null,
    user_email text,
    user_name text,
    user_role text not null default 'admin',
    user_agent text,
    updated_at timestamptz not null default now()
);

create index if not exists idx_push_subs_role on public.push_subscriptions (user_role);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions_all" on public.push_subscriptions;
create policy "push_subscriptions_all" on public.push_subscriptions
    for all using (true) with check (true);

grant all on public.push_subscriptions to anon, authenticated;
