-- =============================================================================
-- BCG GIS — Səhər hava təhlükəsizliyi bildirişi (Sahə mühəndisi + Optikçi)
-- Supabase → SQL Editor-da işə salın (bir dəfə).
-- =============================================================================

-- 1) İstifadəçinin son yeri (telefon saytı açanda avtomatik yazılır)
alter table public.push_subscriptions add column if not exists lat double precision;
alter table public.push_subscriptions add column if not exists lng double precision;
alter table public.push_subscriptions add column if not exists loc_at timestamptz;
-- bu gün hansı hava xəbərdarlıqları göndərilib (13:00-da təkrar olmasın, yalnız YENİ risk)
alter table public.push_subscriptions add column if not exists wx_sig text;
alter table public.push_subscriptions add column if not exists wx_date date;

-- 2) Planlaşdırıcı genişlənmələri
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3) Hər gün 10:00 və 13:00 (Bakı vaxtı = 06:00 və 09:00 UTC) funksiyanı çağır.
--    10:00 — işçilər artıq sahədədir (yer düzgündür); 13:00 — hava dəyişibsə yenidən xəbərdarlıq.
--    DİQQƏT: 'BURAYA_SECRET' yerinə Supabase → Edge Functions → Secrets-də
--    WEATHER_CRON_SECRET üçün yazdığınız eyni gizli sözü yazın (koda/sənədə yazmayın).
select cron.unschedule('bcg-weather-alert') where exists (select 1 from cron.job where jobname = 'bcg-weather-alert');
select cron.schedule(
    'bcg-weather-alert',
    '0 6,9 * * *',
    $$
    select net.http_post(
        url := 'https://olbzelzdkqqmaapaugjs.supabase.co/functions/v1/weather-alert',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'BURAYA_SECRET'),
        body := '{}'::jsonb
    );
    $$
);

-- 4) Yoxlama: planlaşdırılmış iş
select jobid, jobname, schedule from cron.job where jobname = 'bcg-weather-alert';

-- Vaxtı dəyişmək üçün: '0 6,9 * * *' (UTC). Məs. 09:30 və 14:00 Bakı → '30 5 * * *' və '0 10 * * *' (iki ayrı iş).
-- Söndürmək üçün: select cron.unschedule('bcg-weather-alert');
