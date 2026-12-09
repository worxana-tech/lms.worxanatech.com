create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  role text not null default 'learner' check (role in ('learner', 'admin', 'super_admin'))
);
alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant select, update, delete on public.profiles to service_role;
create policy own_profile on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create function public.create_learner_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;
revoke all on function public.create_learner_profile() from public, anon, authenticated;
create trigger after_user_registration after insert on auth.users
  for each row execute function public.create_learner_profile();
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  title text not null check (title ~ '[^[:space:]]'),
  summary text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published', 'unpublished', 'archived'))
);
alter table public.courses enable row level security;
revoke all on public.courses from public, anon, authenticated;
grant select on public.courses to anon, authenticated;
grant select, insert, update, delete on public.courses to service_role;
create policy published_catalogue on public.courses for select to anon, authenticated
  using (status = 'published');
