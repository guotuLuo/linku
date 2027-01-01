-- Optional account sign-in on a new iPhone. Run in the same Supabase project
-- as desktop login. Each installation replaces only its own short-lived offer.
-- The phone and desktop exchange public keys. Chat data and the long-lived
-- device secret never enter this table.
begin;
create table public.linku_phone_directory (
  owner uuid not null references auth.users(id) on delete cascade,
  slot uuid not null,
  invitation uuid not null,
  platform text not null check (platform in ('Windows', 'Mac', 'Linux')),
  relay text not null check (length(relay) <= 400 and relay ~ '^https://[^/@?#[:space:]]+$'),
  desktop_key text not null check (desktop_key ~ '^[A-Za-z0-9_-]{87}$'),
  phone_key text check (phone_key ~ '^[A-Za-z0-9_-]{87}$'),
  expires_at timestamptz not null,
  primary key (owner, slot)
);
alter table public.linku_phone_directory enable row level security;
revoke all on table public.linku_phone_directory from public, anon, authenticated;
grant select, insert, update, delete on public.linku_phone_directory to authenticated;
create policy linku_devices_owner on public.linku_phone_directory
  for all to authenticated
  using (owner = (select auth.uid()))
  with check (
    owner = (select auth.uid())
    and expires_at > now()
    and expires_at <= now() + interval '20 minutes'
  );
commit;
