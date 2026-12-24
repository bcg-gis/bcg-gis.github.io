-- v257: PMO (DİN Layihələri) ehtiyat nüsxəsi — PM Desk / Sitesurvey qonaqlarında "DİN Layihələri 0" qalmasın.
-- Admin və ya PMO brauzeri Google Sheets-i uğurla oxuyanda nəticəni bura yazır;
-- Google-a çata bilməyən qonaq (ofis şəbəkəsi, Google limiti) nəticəni buradan götürür.
-- Cədvəl bağlıdır: oxuma və yazma YALNIZ aşağıdakı 2 funksiya ilə.
-- Supabase → SQL Editor → bu faylın hamısını yapışdırın → Run.

create table if not exists public.pmo_snapshot (
    id smallint primary key default 1 check (id = 1),
    build text not null,
    ver text not null,
    projects jsonb not null,
    updated_at timestamptz not null default now(),
    updated_by text
);
alter table public.pmo_snapshot enable row level security;
revoke all on public.pmo_snapshot from anon, authenticated;

-- Oxuma: hamı (qonaq da). have_ver eynidirsə məlumat göndərilmir (trafik qənaəti).
create or replace function public.get_pmo_snapshot(have_ver text default null) returns jsonb
language sql stable security definer set search_path = public as $$
    select jsonb_build_object(
        'build', s.build, 'ver', s.ver, 'updated_at', s.updated_at,
        'projects', case when have_ver is not null and have_ver = s.ver then null else s.projects end)
    from public.pmo_snapshot s where s.id = 1;
$$;
revoke all on function public.get_pmo_snapshot(text) from public;
grant execute on function public.get_pmo_snapshot(text) to anon, authenticated;

-- Yazma: yalnız aktiv admin və pmo istifadəçiləri
create or replace function public.put_pmo_snapshot(p_build text, p_ver text, p_projects jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare em text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
    if not exists (select 1 from public.bcg_staff s where s.email = em and s.active and s.role in ('admin', 'pmo')) then
        return false;
    end if;
    if p_projects is null or jsonb_typeof(p_projects) <> 'array' or jsonb_array_length(p_projects) = 0 then
        return false;
    end if;
    insert into public.pmo_snapshot (id, build, ver, projects, updated_at, updated_by)
    values (1, p_build, p_ver, p_projects, now(), em)
    on conflict (id) do update set build = excluded.build, ver = excluded.ver, projects = excluded.projects,
        updated_at = now(), updated_by = excluded.updated_by;
    return true;
end;
$$;
revoke all on function public.put_pmo_snapshot(text, text, jsonb) from public, anon;
grant execute on function public.put_pmo_snapshot(text, text, jsonb) to authenticated;

-- Yoxlama (ilk dəfə boş olacaq — admin saytı açandan 1–2 dəq sonra dolur)
select build, ver, updated_at, updated_by, jsonb_array_length(projects) as layihe_sayi from public.pmo_snapshot;
