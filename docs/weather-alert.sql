-- =============================================================================
-- BCG GIS — Səhər hava təhlükəsizliyi bildirişi (Sahə mühəndisi + Optikçi)
-- Supabase → SQL Editor-da işə salın (bir dəfə).
-- =============================================================================

-- 1) İstifadəçinin son yeri (telefon saytı açanda avtomatik yazılır)
alter table public.push_subscriptions add column if not exists lat double precision;
alter table public.push_subscriptions add column if not exists lng double precision;
alter table public.push_subscriptions add column if not exists loc_at timestamptz;

-- 2) Planlaşdırıcı genişlənmələri
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3) Hər gün səhər 07:30 (Bakı vaxtı = 03:30 UTC) funksiyanı çağır.
--    DİQQƏT: 'BURAYA_SECRET' yerinə Supabase → Edge Functions → Secrets-də
--    WEATHER_CRON_SECRET üçün yazdığınız eyni gizli sözü yazın (koda/sənədə yazmayın).
select cron.unschedule('bcg-weather-alert') where exists (select 1 from cron.job where jobname = 'bcg-weather-alert');
select cron.schedule(
    'bcg-weather-alert',
    '30 3 * * *',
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

-- Vaxtı dəyişmək üçün (məs. 07:00 Bakı = 03:00 UTC): yuxarıdakı '30 3 * * *' → '0 3 * * *'
-- Söndürmək üçün: select cron.unschedule('bcg-weather-alert');
