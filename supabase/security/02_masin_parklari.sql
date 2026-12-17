-- =====================================================================
-- BCG GIS — v217: MAŞIN PARKLARI (🚗 BCG / 🚚 Avicom) İCAZƏSİ
-- Supabase → SQL Editor-da BİR DƏFƏ işə salın (təkrar işə salmaq zərərsizdir).
--   bcg_staff.fleets : 'bcg' | 'avicom' | 'both'
--   Admin Paneldə "Maşınlar" seçimi dəyişəndə sayt bcg_set_staff_fleets() çağırır.
--   gps-vehicles funksiyası Avicom maşınlarını yalnız icazəsi olana qaytarır.
-- =====================================================================

alter table public.bcg_staff add column if not exists fleets text;

-- Hazırkı işçilər: admin → hər ikisi, qalanları → BCG (reyestrdə seçim varsa o götürülür)
update public.bcg_staff s
set fleets = coalesce(
    (select lower(u->>'fleets')
       from public.share_links, jsonb_array_elements(coalesce(view->'adminUsers', '[]'::jsonb)) u
      where token = '00000000-0000-4000-8000-00000000bc60'
        and lower(u->>'email') = s.email
        and lower(u->>'fleets') in ('bcg', 'avicom', 'both')
      limit 1),
    case when s.role = 'admin' then 'both' else 'bcg' end)
where s.fleets is null;

alter table public.bcg_staff alter column fleets set default 'bcg';

create or replace function public.bcg_set_staff_fleets(p_email text, p_fleets text) returns void
language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'Yalnız admin'; end if;
    if lower(coalesce(p_fleets, '')) not in ('bcg', 'avicom', 'both') then raise exception 'fleets: bcg | avicom | both'; end if;
    update public.bcg_staff set fleets = lower(p_fleets) where email = lower(trim(p_email));
end;
$$;
revoke execute on function public.bcg_set_staff_fleets(text, text) from public, anon;
grant execute on function public.bcg_set_staff_fleets(text, text) to authenticated;

-- Yoxlama
select email, role, fleets, active from public.bcg_staff order by role, email;
