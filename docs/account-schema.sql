-- Optional. Run once in the Supabase project used by the desktop app.
-- An existing table is never replaced. Keep cloud authentication independent
-- from the desktop's local identities and remote device permissions.
begin;
create table public.linku_profiles (
  owner uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null,
  updated_at timestamptz not null default now(),
  content text not null check (
    octet_length(content) between 72 and 870400
    and content ~ '^linku-profile-v1\.[a-zA-Z0-9_-]+$'
  )
);
alter table public.linku_profiles enable row level security;
revoke all on table public.linku_profiles from public, anon, authenticated;
grant select, delete on table public.linku_profiles to authenticated;
grant insert (owner, revision, updated_at, content) on public.linku_profiles to authenticated;
grant update (revision, updated_at, content) on public.linku_profiles to authenticated;
create policy linku_owner on public.linku_profiles for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));
commit;
