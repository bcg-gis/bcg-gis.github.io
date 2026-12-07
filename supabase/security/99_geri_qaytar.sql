-- =====================================================================
-- BCG GIS — TƏHLÜKƏSİZLİK · GERİ QAYTAR (yalnız problem olarsa!)
-- 01_rls_baglama.sql-dən ƏVVƏLKİ vəziyyəti bərpa edir (cədvəllər yenə hamıya açıq olur).
-- =====================================================================
do $$
declare
    b   record;
    p   record;
    priv text;
begin
    for b in select * from public.bcg_rls_backup loop
        if to_regclass('public.' || b.tablename) is null then continue; end if;
        execute format('drop policy if exists "bcg staff full access" on public.%I', b.tablename);
        for p in select * from public.bcg_policy_backup where tablename = b.tablename loop
            execute format('create policy %I on public.%I as %s for %s to %s %s %s',
                p.policyname, p.tablename, p.permissive, p.cmd, array_to_string(p.roles, ', '),
                case when p.qual is not null then 'using (' || p.qual || ')' else '' end,
                case when p.with_check is not null then 'with check (' || p.with_check || ')' else '' end);
        end loop;
        if not b.rls_enabled then execute format('alter table public.%I disable row level security', b.tablename); end if;
        foreach priv in array coalesce(b.anon_privs, '{}') loop
            execute format('grant %s on public.%I to anon', priv, b.tablename);
        end loop;
    end loop;
end $$;
-- Ehtiyat cədvəllərini təmizlə ki, 01 faylı yenidən düzgün ehtiyat götürə bilsin
delete from public.bcg_rls_backup;
delete from public.bcg_policy_backup;
