-- Ma Voix device linking ("un seul code pour tous les produits").
-- The server only stores opaque, end-to-end encrypted blobs. Devices hold a
-- group token (only its SHA-256 is stored) and a group key that never leaves
-- the devices except inside a code-wrapped invitation the server cannot open.
create table public.mavoix_sync_groups (
  id text primary key check (id ~ '^[a-f0-9]{32}$'),
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create table public.mavoix_sync_items (
  group_id text not null references public.mavoix_sync_groups(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9:_-]{1,64}$'),
  rev bigint not null check (rev > 0),
  data text not null check (length(data) <= 8000000),
  updated_at timestamptz not null default now(),
  primary key (group_id, name)
);
create table public.mavoix_sync_invites (
  lookup_hash text primary key check (lookup_hash ~ '^[a-f0-9]{64}$'),
  group_id text not null references public.mavoix_sync_groups(id) on delete cascade,
  box text not null check (length(box) <= 4096),
  expires_at timestamptz not null
);
create index mavoix_sync_invites_group on public.mavoix_sync_invites(group_id);
create table public.mavoix_sync_limits (
  id text primary key,
  count integer not null,
  expires_at timestamptz not null
);
alter table public.mavoix_sync_groups enable row level security;
alter table public.mavoix_sync_items enable row level security;
alter table public.mavoix_sync_invites enable row level security;
alter table public.mavoix_sync_limits enable row level security;
revoke all on public.mavoix_sync_groups, public.mavoix_sync_items, public.mavoix_sync_invites, public.mavoix_sync_limits from public, anon, authenticated;
grant select, insert, update, delete on public.mavoix_sync_groups, public.mavoix_sync_items, public.mavoix_sync_invites, public.mavoix_sync_limits to service_role;

create function public.mavoix_sync_request(p_action text, p_body jsonb, p_client text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_group public.mavoix_sync_groups%rowtype;
  v_invite public.mavoix_sync_invites%rowtype;
  v_count integer;
  v_limit integer;
  v_rev bigint;
  v_result jsonb;
begin
  v_limit := case when p_action in ('join','invite','open') then 30 else 3000 end;
  delete from public.mavoix_sync_limits where expires_at < now();
  insert into public.mavoix_sync_limits values (p_action || ':' || p_client || ':' || floor(extract(epoch from now()) / 600)::text, 1, now() + interval '11 minutes')
    on conflict (id) do update set count = public.mavoix_sync_limits.count + 1 returning count into v_count;
  if v_count > v_limit then return jsonb_build_object('error','rate_limit'); end if;
  delete from public.mavoix_sync_invites where expires_at < now();

  if p_action = 'join' then
    -- One code links every product during its 10 minutes (phone, PC, keyboard, pedals).
    -- Guessing is bounded by the 50-bit code, the expiry and the per-client rate limit.
    select * into v_invite from public.mavoix_sync_invites where lookup_hash = p_body->>'lookupHash';
    if not found then return jsonb_build_object('error','invalid_code'); end if;
    return jsonb_build_object('box', v_invite.box);
  end if;

  if p_action = 'open' then
    insert into public.mavoix_sync_groups(id, token_hash) values (p_body->>'id', p_body->>'tokenHash') on conflict (id) do nothing;
  end if;
  select * into v_group from public.mavoix_sync_groups where id = p_body->>'id' for update;
  if not found then return jsonb_build_object('error','not_linked'); end if;
  if v_group.token_hash <> coalesce(p_body->>'tokenHash','') then return jsonb_build_object('error','forbidden'); end if;
  update public.mavoix_sync_groups set seen_at = now() where id = v_group.id and seen_at < now() - interval '1 hour';

  if p_action = 'open' then
    return jsonb_build_object('ok', true);
  elsif p_action = 'invite' then
    delete from public.mavoix_sync_invites where group_id = v_group.id;
    insert into public.mavoix_sync_invites values (p_body->>'lookupHash', v_group.id, p_body->>'box', now() + interval '10 minutes');
    return jsonb_build_object('expiresIn', 600);
  elsif p_action = 'status' then
    select coalesce(jsonb_object_agg(name, rev), '{}'::jsonb) into v_result from public.mavoix_sync_items where group_id = v_group.id;
    return jsonb_build_object('items', v_result);
  elsif p_action = 'get' then
    select coalesce(jsonb_object_agg(name, jsonb_build_object('rev', rev, 'data', data)), '{}'::jsonb) into v_result
      from public.mavoix_sync_items where group_id = v_group.id and name in (select jsonb_array_elements_text(p_body->'items'));
    return jsonb_build_object('items', v_result);
  elsif p_action = 'put' then
    -- Optimistic concurrency: a device must have seen the latest revision before replacing it.
    select rev into v_rev from public.mavoix_sync_items where group_id = v_group.id and name = p_body->>'item' for update;
    if coalesce(v_rev, 0) <> (p_body->>'baseRev')::bigint then
      return jsonb_build_object('error','conflict','rev', coalesce(v_rev, 0));
    end if;
    insert into public.mavoix_sync_items(group_id, name, rev, data) values (v_group.id, p_body->>'item', coalesce(v_rev, 0) + 1, p_body->>'data')
      on conflict (group_id, name) do update set rev = excluded.rev, data = excluded.data, updated_at = now();
    return jsonb_build_object('rev', coalesce(v_rev, 0) + 1);
  elsif p_action = 'forget' then
    delete from public.mavoix_sync_groups where id = v_group.id;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error','invalid_request');
end;
$$;
revoke all on function public.mavoix_sync_request(text,jsonb,text) from public, anon, authenticated;
grant execute on function public.mavoix_sync_request(text,jsonb,text) to service_role;
