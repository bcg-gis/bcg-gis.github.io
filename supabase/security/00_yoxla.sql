-- =====================================================================
-- BCG GIS — TƏHLÜKƏSİZLİK · ADDIM 0: YALNIZ BAXIŞ (heç nəyi dəyişmir)
-- Supabase → SQL Editor → bu faylı yapışdırın → Run.
-- Məqsəd: hamı Supabase hesabı ilə girə bilirmi? Kənar (tanımadığınız) hesab varmı?
-- =====================================================================

-- 0.1  Admin paneldə yaradılmış istifadəçilər (reyestr) ↔ Supabase hesabı
--      supabase_hesabi_var = false və ya tesdiqlenib = false olanlar ADDIM 1-dən SONRA
--      məlumat görə bilməyəcək → əvvəlcə onları düzəldin (aşağıdakı izaha baxın).
with reg as (
    select lower(u->>'email') as email, u->>'role' as role, u->>'name' as name
    from public.share_links, jsonb_array_elements(coalesce(view->'adminUsers', '[]'::jsonb)) u
    where token = '00000000-0000-4000-8000-00000000bc60'
)
select r.name, r.email, r.role,
       au.id is not null                  as supabase_hesabi_var,
       au.email_confirmed_at is not null  as tesdiqlenib,
       au.last_sign_in_at                 as son_giris
from reg r
left join auth.users au on lower(au.email) = r.email
order by supabase_hesabi_var, tesdiqlenib, r.email;

-- 0.2  Supabase-dəki BÜTÜN hesablar — tanımadığınız email varsa, ADDIM 1-dən sonra
--      onu bcg_staff-da söndürün (01 faylının sonunda nümunə var).
select au.email,
       p.role                             as profil_rolu,
       au.email_confirmed_at is not null  as tesdiqlenib,
       au.created_at                      as yaradilib,
       au.last_sign_in_at                 as son_giris
from auth.users au
left join public.profiles p on p.id = au.id
order by au.created_at;

-- 0.3  Hazırkı qaydalar (RLS) — kimin nəyə icazəsi var
select c.relname as cedvel, c.relrowsecurity as rls_aktiv,
       pol.policyname, pol.cmd, pol.roles, pol.qual, pol.with_check
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
left join pg_policies pol on pol.schemaname = 'public' and pol.tablename = c.relname
where c.relname in ('field_inventory','gis_library','optic_faults','audit_logs','site_surveys','work_permits','field_tasks','push_subscriptions')
order by c.relname, pol.policyname;
