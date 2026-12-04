-- =============================================================================
-- BCG GIS — Təhlükəsizlik sərtləşdirməsi (2026-12-04)
-- Supabase → SQL Editor-da ADDIM-ADDIM işə salın (hər addımı ayrıca seçib Run).
-- ADDIM 0 və 1 heç nəyi dəyişmir — yalnız yoxlayır.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- ADDIM 0 — YOXLAMA: reyestrdəki hər istifadəçinin Supabase Auth hesabı varmı?
-- has_auth_account = false olan istifadəçi varsa ADDIM 2-ni HƏLƏ işə salmayın:
-- o istifadəçi bazaya yaza bilməyəcək. Əvvəl onu Admin Panelində eyni email və
-- parolla yenidən yaradın (sistem Auth hesabını avtomatik açır), sonra yenə yoxlayın.
-- -----------------------------------------------------------------------------
select r->>'email'          as email,
       r->>'role'           as role,
       (u.id is not null)   as has_auth_account,
       (u.email_confirmed_at is not null) as email_confirmed
from public.share_links l
cross join lateral jsonb_array_elements(coalesce(l.view->'adminUsers', '[]'::jsonb)) r
left join auth.users u on lower(u.email) = lower(r->>'email')
where l.token = '00000000-0000-4000-8000-00000000bc60'
order by has_auth_account, email;


-- -----------------------------------------------------------------------------
-- ADDIM 1 — YOXLAMA: buludda açıq parol qalıbmı?
-- Yeni versiya canlıya çıxandan sonra admin bir dəfə daxil olanda sistem parolları
-- avtomatik hash-ə çevirir. Gözlənən nəticə: plain_passwords = 0.
-- -----------------------------------------------------------------------------
select count(*) filter (where coalesce(r->>'password', '') <> '')        as plain_passwords,
       count(*) filter (where coalesce(r->>'authMode', '') like '%(%)%') as passwords_in_authmode,
       count(*) filter (where r ? 'passHash')                            as hashed_users,
       count(*)                                                          as total_users
from public.share_links l
cross join lateral jsonb_array_elements(coalesce(l.view->'adminUsers', '[]'::jsonb)) r
where l.token = '00000000-0000-4000-8000-00000000bc60';


-- -----------------------------------------------------------------------------
-- ADDIM 2 — Sahə cədvəllərini YALNIZ daxil olmuş istifadəçilərə aç.
-- Anonim (girişsiz) oxuma / yazma / silmə bağlanır. Supabase Auth ilə daxil olan
-- bütün rollar əvvəlki kimi işləyir. Edge Function-lar (service_role) təsirlənmir.
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array[
        'field_inventory', 'optic_faults', 'site_surveys', 'push_subscriptions',
        'audit_logs', 'field_tasks', 'work_permits'
    ] loop
        if to_regclass('public.' || t) is null then continue; end if;
        execute format('alter table public.%I enable row level security', t);
        execute format('drop policy if exists %I on public.%I', t || '_all', t);
        execute format('drop policy if exists %I on public.%I', t || '_auth', t);
        execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_auth', t);
        execute format('revoke all on public.%I from anon', t);
        execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end loop;
end $$;

-- Şəkillər (field-photos): baxış açıq qalır (linklər işləsin), yükləmə/dəyişmə yalnız daxil olmuşlara
drop policy if exists "field_photos_insert" on storage.objects;
create policy "field_photos_insert" on storage.objects
    for insert to authenticated with check (bucket_id = 'field-photos');

drop policy if exists "field_photos_update" on storage.objects;
create policy "field_photos_update" on storage.objects
    for update to authenticated using (bucket_id = 'field-photos');


-- -----------------------------------------------------------------------------
-- ADDIM 3 — YOXLAMA: anonim giriş həqiqətən bağlanıbmı? (hamısı false olmalıdır)
-- -----------------------------------------------------------------------------
select t as table_name,
       has_table_privilege('anon', 'public.' || t, 'select') as anon_select,
       has_table_privilege('anon', 'public.' || t, 'delete') as anon_delete
from unnest(array['field_inventory','optic_faults','site_surveys','push_subscriptions',
                  'audit_logs','field_tasks','work_permits']) t
where to_regclass('public.' || t) is not null;


-- =============================================================================
-- GERİ QAYTARMA (yalnız problem olarsa): əvvəlki açıq vəziyyətə qayıdır
-- =============================================================================
-- do $$
-- declare t text;
-- begin
--     foreach t in array array['field_inventory','optic_faults','site_surveys','push_subscriptions',
--                              'audit_logs','field_tasks','work_permits'] loop
--         if to_regclass('public.' || t) is null then continue; end if;
--         execute format('drop policy if exists %I on public.%I', t || '_auth', t);
--         execute format('create policy %I on public.%I for all using (true) with check (true)', t || '_all', t);
--         execute format('grant all on public.%I to anon, authenticated', t);
--     end loop;
-- end $$;
-- drop policy if exists "field_photos_insert" on storage.objects;
-- create policy "field_photos_insert" on storage.objects for insert with check (bucket_id = 'field-photos');
-- drop policy if exists "field_photos_update" on storage.objects;
-- create policy "field_photos_update" on storage.objects for update using (bucket_id = 'field-photos');
