do $$
begin
  if to_regclass('public.app_state') is not null then
    execute 'alter table public.app_state enable row level security';
    execute 'revoke all on table public.app_state from anon';
    execute 'revoke all on table public.app_state from authenticated';
    execute 'revoke all on table public.app_state from public';
    execute 'grant select, insert, update, delete on table public.app_state to service_role';
  end if;
end $$;
