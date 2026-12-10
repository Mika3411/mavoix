create table if not exists public.caregiver_push_tokens (
  channel text not null,
  platform text not null check (platform in ('android', 'ios')),
  token text not null,
  package_name text,
  environment text,
  bundle_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (channel, platform, token)
);

create index if not exists caregiver_push_tokens_channel_platform_idx
  on public.caregiver_push_tokens (channel, platform);

alter table public.caregiver_push_tokens enable row level security;

revoke all on table public.caregiver_push_tokens from anon;
revoke all on table public.caregiver_push_tokens from authenticated;
grant select, insert, update, delete on table public.caregiver_push_tokens to service_role;

create table if not exists public.caregiver_alerts (
  id text primary key,
  room_key text not null,
  channel text not null,
  profile_name text,
  message text not null,
  last_unread_message text,
  created_at timestamptz not null default now()
);

create index if not exists caregiver_alerts_room_created_idx
  on public.caregiver_alerts (room_key, created_at desc);

alter table public.caregiver_alerts enable row level security;

revoke all on table public.caregiver_alerts from anon;
revoke all on table public.caregiver_alerts from authenticated;
grant select, insert, update, delete on table public.caregiver_alerts to service_role;

-- Les appels à l'aidant sont effacés au bout de 30 jours (promesse de la page de confidentialité).
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'purge-caregiver-alerts-30-days',
  '17 3 * * *',
  $$delete from public.caregiver_alerts where created_at < now() - interval '30 days'$$
);

-- Les messages entre la personne et l'aidant ne sont jamais stockés en base :
-- le serveur les garde seulement en mémoire, 24 heures au plus.
