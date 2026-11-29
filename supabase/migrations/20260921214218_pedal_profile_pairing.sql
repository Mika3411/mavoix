-- Private capability-based relay. No table or RPC access from public clients.
create table public.pedal_pairing_profiles (
  id text primary key check (id ~ '^[a-f0-9]{32}$'),
  owner_hash text not null check (owner_hash ~ '^[a-f0-9]{64}$'),
  reader_token text not null check (reader_token ~ '^[a-f0-9]{64}$'),
  snapshot jsonb not null,
  assignments jsonb not null default '{}'::jsonb,
  code_hash text unique,
  code_expires_at timestamptz,
  updated_at timestamptz not null default now()
);
create table public.pedal_pairing_limits (
  id text primary key,
  count integer not null,
  expires_at timestamptz not null
);
alter table public.pedal_pairing_profiles enable row level security;
alter table public.pedal_pairing_limits enable row level security;
revoke all on public.pedal_pairing_profiles, public.pedal_pairing_limits from public, anon, authenticated;
grant select, insert, update, delete on public.pedal_pairing_profiles, public.pedal_pairing_limits to service_role;

create function public.pedal_pairing_request(p_action text, p_body jsonb, p_client text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_row public.pedal_pairing_profiles%rowtype;
  v_count integer;
  v_limit integer;
  v_bucket text;
begin
  v_limit := case when p_action = 'claim' then 30 when p_action = 'code' then 30 else 1500 end;
  v_bucket := p_action || ':' || p_client || ':' || floor(extract(epoch from now()) / 600)::text;
  delete from public.pedal_pairing_limits where expires_at < now();
  insert into public.pedal_pairing_limits values (v_bucket,1,now()+interval '11 minutes')
    on conflict (id) do update set count=public.pedal_pairing_limits.count+1 returning count into v_count;
  if v_count > v_limit then return jsonb_build_object('error','rate_limit'); end if;
  if p_action = 'claim' then
    -- Row lock makes the short-lived code single-use, even for concurrent claims.
    select * into v_row from public.pedal_pairing_profiles where code_hash=p_body->>'codeHash' and code_expires_at > now() for update;
    if not found then return jsonb_build_object('error','invalid_code'); end if;
    update public.pedal_pairing_profiles set code_hash=null,code_expires_at=null where id=v_row.id;
    return jsonb_build_object('id',v_row.id,'readerToken',v_row.reader_token,'snapshot',v_row.snapshot);
  end if;
  if p_action = 'publish' then
    insert into public.pedal_pairing_profiles(id,owner_hash,reader_token,snapshot,assignments)
    values (p_body->>'id',p_body->>'ownerHash',p_body->>'readerToken',p_body->'snapshot',
      (select coalesce(jsonb_object_agg(k,''),'{}'::jsonb) from jsonb_array_elements_text(p_body->'snapshot'->'reservedKeys') k) ||
      (select coalesce(jsonb_object_agg(n->>'functionKey',n->>'id'),'{}'::jsonb) from jsonb_array_elements(p_body->'snapshot'->'entries') n)) on conflict (id) do nothing;
  end if;
  select * into v_row from public.pedal_pairing_profiles where id=p_body->>'id' for update;
  if not found then return jsonb_build_object('error','not_linked'); end if;
  if p_action = 'read' then
    if v_row.reader_token <> coalesce(p_body->>'readerToken','') then return jsonb_build_object('error','not_linked'); end if;
    return jsonb_build_object('snapshot',v_row.snapshot);
  end if;
  if v_row.owner_hash <> coalesce(p_body->>'ownerHash','') then return jsonb_build_object('error','forbidden'); end if;
  if p_action = 'publish' then
    -- Stable identity and assignments may not be silently repurposed.
    if v_row.snapshot->>'profileId' <> p_body->'snapshot'->>'profileId' then return jsonb_build_object('error','profile_changed'); end if;
    if exists (
      select 1 from jsonb_array_elements(p_body->'snapshot'->'entries') n
      where (v_row.assignments ? (n->>'functionKey') and v_row.assignments->>(n->>'functionKey') <> n->>'id')
      or exists(select 1 from jsonb_each_text(v_row.assignments) a where a.value=n->>'id' and a.key <> n->>'functionKey')
    ) then return jsonb_build_object('error','assignment_changed'); end if;
    -- Preserve tombstones even if a stale client drops them.
    update public.pedal_pairing_profiles set assignments=
      (select coalesce(jsonb_object_agg(k,''),'{}'::jsonb) from jsonb_array_elements_text(p_body->'snapshot'->'reservedKeys') k) || v_row.assignments ||
      (select coalesce(jsonb_object_agg(n->>'functionKey',n->>'id'),'{}'::jsonb) from jsonb_array_elements(p_body->'snapshot'->'entries') n),snapshot=jsonb_set(p_body->'snapshot','{reservedKeys}',
      (select coalesce(jsonb_agg(k),'[]'::jsonb) from (select distinct value as k from jsonb_array_elements((v_row.snapshot->'reservedKeys') || (p_body->'snapshot'->'reservedKeys'))) r)),updated_at=now() where id=v_row.id;
    return jsonb_build_object('ok',true);
  elsif p_action = 'code' then
    update public.pedal_pairing_profiles set code_hash=p_body->>'codeHash',code_expires_at=now()+interval '10 minutes' where id=v_row.id;
    return jsonb_build_object('expiresIn',600);
  elsif p_action = 'revoke' then
    delete from public.pedal_pairing_profiles where id=v_row.id;
    return jsonb_build_object('ok',true);
  end if;
  return jsonb_build_object('error','invalid_request');
end;
$$;
revoke all on function public.pedal_pairing_request(text,jsonb,text) from public, anon, authenticated;
grant execute on function public.pedal_pairing_request(text,jsonb,text) to service_role;
