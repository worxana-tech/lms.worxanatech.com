-- Require policy acceptance for newly provisioned Google accounts.
-- Linked identities reuse the existing profile and its access history.
alter table public.profiles
  add column terms_required boolean not null default false,
  add column terms_accepted_at timestamptz;
grant select (terms_required) on public.profiles to authenticated;

create or replace function public.create_learner_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, terms_required)
  values (new.id, coalesce(new.raw_app_meta_data->>'provider' = 'google', false));
  return new;
end;
$$;

create or replace function public.is_active_account() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.profiles p where p.id=auth.uid() and p.deactivated_at is null and not p.terms_required and (
      not p.require_live_session or exists (
        select from auth.sessions s where s.user_id=p.id and s.id=nullif(auth.jwt()->>'session_id','')::uuid
      )
    )
  );
$$;

create function public.accept_account_policies() returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles p set terms_required=false,terms_accepted_at=now()
    where p.id=auth.uid() and p.terms_required and p.deactivated_at is null and (
      not p.require_live_session or exists (
        select from auth.sessions s where s.user_id=p.id and s.id=nullif(auth.jwt()->>'session_id','')::uuid
      )
    );
  return public.is_active_account();
end;
$$;
revoke all on function public.accept_account_policies() from public,anon,authenticated;
grant execute on function public.accept_account_policies() to authenticated;
