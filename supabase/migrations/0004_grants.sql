-- Explicit privileges for the API roles.
--
-- Newer Supabase projects no longer grant table access to anon/authenticated/
-- service_role automatically, so every grant the app relies on is spelled out
-- here. Row-level security still decides which rows each user can see.
--
-- Safe to run more than once.

grant usage on schema public to anon, authenticated, service_role;

-- Base tables: logged-in tab staff (limited by RLS) and the server (service_role).
-- anon gets nothing here: the public site reads only the public_* views.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t.tablename);
  end loop;
end $$;

-- Public views: read-only for everyone. (Never grant writes on these: they run
-- with the owner's rights, so a write through them would skip RLS.)
do $$
declare v record;
begin
  for v in select viewname from pg_views where schemaname = 'public' loop
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated, service_role', v.viewname);
    execute format('grant select on public.%I to anon, authenticated, service_role', v.viewname);
  end loop;
end $$;

grant usage, select on all sequences in schema public to authenticated, service_role;

-- Functions used by RLS policies, triggers and the app's RPC calls.
-- judge_submit_ballot stays service_role-only (set in 0003).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    if f.proname = 'judge_submit_ballot' then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;

-- Make PostgREST pick up the new privileges straight away.
notify pgrst, 'reload schema';
