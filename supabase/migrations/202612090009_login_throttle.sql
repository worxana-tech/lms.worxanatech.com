create table public.login_attempt_budgets (
  key text primary key,
  attempts integer not null,
  expires_at timestamptz not null
);
alter table public.login_attempt_budgets enable row level security;
revoke all on public.login_attempt_budgets from public, anon, authenticated, service_role;
create index login_attempt_budgets_expiry on public.login_attempt_budgets(expires_at);

create function public.reserve_password_attempt(account_key text, source_key text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  instant timestamptz := clock_timestamp();
  source_until timestamptz;
  account_until timestamptz;
begin
  if account_key is null or source_key is null or account_key !~ '^[0-9a-f]{64}$' or source_key !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid login budget key' using errcode='22023';
  end if;
  delete from public.login_attempt_budgets where expires_at < instant - interval '1 hour';
  insert into public.login_attempt_budgets as budget values ('source:' || source_key,1,instant + interval '1 minute')
  on conflict (key) do update set
    attempts = case when budget.expires_at <= instant then 1 else budget.attempts + 1 end,
    expires_at = case when budget.expires_at <= instant then excluded.expires_at else budget.expires_at end
  where budget.expires_at <= instant or budget.attempts < 30;
  if not found then
    select expires_at into source_until from public.login_attempt_budgets where key='source:' || source_key;
    return greatest(1, ceil(extract(epoch from source_until - instant))::integer);
  end if;

  insert into public.login_attempt_budgets as budget values ('account:' || account_key,1,instant + interval '15 minutes')
  on conflict (key) do update set
    attempts = case when budget.expires_at <= instant then 1 else budget.attempts + 1 end,
    expires_at = case when budget.expires_at <= instant then excluded.expires_at else budget.expires_at end
  where budget.expires_at <= instant or budget.attempts < 5;
  if found then return 0; end if;
  select expires_at into account_until from public.login_attempt_budgets where key='account:' || account_key;
  return greatest(1, ceil(extract(epoch from account_until - instant))::integer);
end;
$$;

create function public.clear_password_attempts(account_key text) returns void
language sql security definer set search_path = '' as $$
  delete from public.login_attempt_budgets where key='account:' || account_key;
$$;
revoke all on function public.reserve_password_attempt(text,text), public.clear_password_attempts(text) from public, anon, authenticated;
grant execute on function public.reserve_password_attempt(text,text), public.clear_password_attempts(text) to service_role;
