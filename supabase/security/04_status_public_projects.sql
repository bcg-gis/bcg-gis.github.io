-- v254: Status paneli qonaqları (pmdesk.avicom.az / sitesurvey.avicom.az) üçün
-- Status layihələrini (Azərconnect xətləri, NİİM, Digər, BCG) YALNIZ OXUMA rejimində verir.
-- Cədvəllərin özü bağlı qalır: anon heç nə yaza, silə və ya birbaşa oxuya bilmir — yalnız bu funksiyanı çağırır.
-- Supabase → SQL Editor → bu faylın hamısını yapışdırın → Run.

create or replace function public.get_status_projects() returns jsonb
language sql stable security definer set search_path = public as $$
    select coalesce(jsonb_agg(
        to_jsonb(p) || jsonb_build_object(
            'segments', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.segments s where s.project_id = p.id)
        ) order by p.name), '[]'::jsonb)
    from public.projects p
    where p.id not like 'pmo\_%';
$$;

revoke all on function public.get_status_projects() from public;
grant execute on function public.get_status_projects() to anon, authenticated;

-- Yoxlama: neçə layihə qayıdır
select jsonb_array_length(public.get_status_projects()) as layihe_sayi;
