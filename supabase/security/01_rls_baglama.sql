-- =====================================================================
-- BCG GIS — TƏHLÜKƏSİZLİK · ADDIM 1: BAZANI KƏNARDAN BAĞLA
-- Supabase → SQL Editor → bu faylı yapışdırın → Run.  (Bir dəfə işə salınır; təkrar işə salmaq zərərsizdir.)
--
-- Nə edir:
--   1) bcg_staff — işçilər siyahısı (email → rol). Hazırkı bütün Supabase hesabları avtomatik əlavə olunur.
--   2) 8 cədvəl (field_inventory, gis_library, optic_faults, audit_logs, site_surveys, work_permits,
--      field_tasks, push_subscriptions): GİRİŞ ETMƏYƏN heç kim oxuya/yaza/silə bilməz;
--      yalnız bcg_staff-da AKTİV olan, Supabase hesabı ilə girmiş işçilər.
--   3) Köhnə qaydalar bcg_policy_backup cədvəlinə saxlanır → 99_geri_qaytar.sql ilə bərpa olunur.
--   4) İstifadəçi reyestri (parol hash-ləri) artıq giriş etməyənlərə göstərilmir.
-- Xəritə paylaşım linkləri (Paylaşım) əvvəlki kimi işləyir.
-- =====================================================================

-- 1) İŞÇİLƏR SİYAHISI ---------------------------------------------------
create table if not exists public.bcg_staff (
    email      text primary key check (email = lower(email)),
    role       text not null default 'staff',
    name       text,
    active     boolean not null default true,
    created_at timestamptz not null default now()
);
alter table public.bcg_staff enable row level security;

create or replace function public.bcg_is_staff() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.bcg_staff s
        where s.email = lower(coalesce(auth.jwt() ->> 'email', ''))
          and s.active
    );
$$;
revoke execute on function public.bcg_is_staff() from public, anon;
grant execute on function public.bcg_is_staff() to authenticated;

drop policy if exists "staff reads staff" on public.bcg_staff;
create policy "staff reads staff" on public.bcg_staff for select to authenticated using (public.bcg_is_staff());

-- Hazırkı TƏSDİQLƏNMİŞ Supabase hesablarını əlavə et (admin profili → admin); reyestrdəki rol və adlar götürülür
insert into public.bcg_staff (email, role, name)
select lower(au.email),
       coalesce(reg.role, case when p.role = 'admin' then 'admin' else 'staff' end),
       reg.name
from auth.users au
left join public.profiles p on p.id = au.id
left join (
    select lower(u->>'email') as email, u->>'role' as role, u->>'name' as name
    from public.share_links, jsonb_array_elements(coalesce(view->'adminUsers', '[]'::jsonb)) u
    where token = '00000000-0000-4000-8000-00000000bc60'
) reg on reg.email = lower(au.email)
where au.email is not null
  and au.email_confirmed_at is not null   -- yalnız təsdiqlənmiş hesablar
on conflict (email) do nothing;

-- Admin paneldən yeni istifadəçi yaradılanda sayt bunu çağırır (yalnız admin)
create or replace function public.bcg_add_staff(p_email text, p_role text default 'staff', p_name text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'Yalnız admin işçi əlavə edə bilər'; end if;
    insert into public.bcg_staff (email, role, name, active)
    values (lower(trim(p_email)), coalesce(nullif(p_role, ''), 'staff'), p_name, true)
    on conflict (email) do update set role = excluded.role, name = coalesce(excluded.name, bcg_staff.name), active = true;
end;
$$;
revoke execute on function public.bcg_add_staff(text, text, text) from public, anon;
grant execute on function public.bcg_add_staff(text, text, text) to authenticated;

-- Admin paneldən istifadəçi silinəndə sayt bunu çağırır (giriş bağlanır)
create or replace function public.bcg_set_staff_active(p_email text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'Yalnız admin'; end if;
    update public.bcg_staff set active = p_active where email = lower(trim(p_email));
end;
$$;
revoke execute on function public.bcg_set_staff_active(text, boolean) from public, anon;
grant execute on function public.bcg_set_staff_active(text, boolean) to authenticated;

-- 2) KÖHNƏ QAYDALARIN EHTİYAT NÜSXƏSİ ------------------------------------
create table if not exists public.bcg_policy_backup (
    tablename text, policyname text, permissive text, roles text[], cmd text, qual text, with_check text,
    saved_at timestamptz not null default now()
);
create table if not exists public.bcg_rls_backup (
    tablename text primary key, rls_enabled boolean, anon_privs text[], saved_at timestamptz not null default now()
);
alter table public.bcg_policy_backup enable row level security;  -- heç kimə açıq deyil (yalnız SQL Editor)
alter table public.bcg_rls_backup enable row level security;

-- 3) 8 CƏDVƏLİ BAĞLA -----------------------------------------------------
do $$
declare
    t   text;
    pol record;
begin
    foreach t in array array['field_inventory','gis_library','optic_faults','audit_logs','site_surveys','work_permits','field_tasks','push_subscriptions'] loop
        if to_regclass('public.' || t) is null then
            raise notice 'Cədvəl tapılmadı, keçildi: %', t;
            continue;
        end if;

        -- ehtiyat (yalnız ilk dəfə)
        if not exists (select 1 from public.bcg_rls_backup b where b.tablename = t) then
            insert into public.bcg_rls_backup (tablename, rls_enabled, anon_privs)
            select t, c.relrowsecurity,
                   coalesce((select array_agg(privilege_type::text) from information_schema.role_table_grants g
                             where g.table_schema = 'public' and g.table_name = t and g.grantee = 'anon'), '{}')
            from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
            where c.relname = t;
            insert into public.bcg_policy_backup (tablename, policyname, permissive, roles, cmd, qual, with_check)
            select tablename, policyname, permissive, roles::text[], cmd, qual, with_check
            from pg_policies where schemaname = 'public' and tablename = t;
        end if;

        -- köhnə qaydaları sil
        for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
            execute format('drop policy %I on public.%I', pol.policyname, t);
        end loop;

        execute format('alter table public.%I enable row level security', t);
        execute format('create policy "bcg staff full access" on public.%I for all to authenticated using (public.bcg_is_staff()) with check (public.bcg_is_staff())', t);
        execute format('revoke all on public.%I from anon', t);
        execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end loop;
end $$;

-- 4) İSTİFADƏÇİ REYESTRİ (parol hash-ləri) — giriş etməyənlərə göstərilmir; paylaşım linkləri dəyişmir
create or replace function public.get_shared_extras(link uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
    select jsonb_build_object('drawings', drawings, 'view', view) into r
    from public.share_links
    where token = link and (expires_at is null or expires_at > now());
    if r is null then return null; end if;
    if link = '00000000-0000-4000-8000-00000000bc60'::uuid and not coalesce(public.bcg_is_staff(), false) then
        r := jsonb_set(r, '{view}', coalesce(r -> 'view', '{}'::jsonb) - 'adminUsers');
    end if;
    return r;
end;
$$;
grant execute on function public.get_shared_extras(uuid) to anon, authenticated;

-- 5) NƏTİCƏ: işçilər siyahısı — tanımadığınız email varsa söndürün:
--    update public.bcg_staff set active = false where email = 'tanimadigim@mail.com';
select email, role, name, active from public.bcg_staff order by role, email;
