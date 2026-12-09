alter table public.courses add column price_paise integer
  check (price_paise between 100 and 100000000);
grant insert (price_paise), update (price_paise) on public.courses to authenticated;

create function public.is_super_admin() returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'super_admin');
$$;
revoke all on function public.is_super_admin() from public;
grant execute on function public.is_super_admin() to authenticated;

create table public.course_orders (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  learner_id uuid not null references public.profiles(id),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'pending' check (status in ('pending','paid','approved','refunded')),
  refunded_paise integer not null default 0 check (refunded_paise between 0 and amount_paise),
  placed_at timestamptz not null default now(),
  paid_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references public.profiles(id)
);
create unique index one_open_course_order on public.course_orders (learner_id,course_id)
  where status in ('pending','paid','approved');
alter table public.course_orders enable row level security;
revoke all on public.course_orders from public, anon, authenticated;
grant select on public.course_orders to authenticated;
create policy read_course_orders on public.course_orders for select to authenticated
  using (learner_id = (select auth.uid()) or (select public.is_super_admin()));

create table public.bank_payment_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.course_orders(id),
  kind text not null check (kind in ('payment','refund')),
  reference text not null check (reference ~ '^[A-Z0-9][A-Z0-9-]{5,79}$'),
  amount_paise integer not null check (amount_paise > 0),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  unique (reference)
);
alter table public.bank_payment_events enable row level security;
revoke all on public.bank_payment_events from public, anon, authenticated;
grant select on public.bank_payment_events to authenticated;
create policy read_bank_payment_events on public.bank_payment_events for select to authenticated
  using ((select public.is_super_admin()));

create function public.start_course_order(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  price integer;
  order_id uuid;
begin
  if not exists (select 1 from public.profiles where id = actor and role = 'learner') then
    raise exception 'Learner account required' using errcode = '42501';
  end if;
  select o.id into order_id from public.course_orders o
    where o.learner_id = actor and o.course_id = course and o.status in ('pending','paid','approved');
  if order_id is not null then return order_id; end if;
  if exists (select 1 from public.course_enrolments where learner_id = actor and course_id = course) then
    raise exception 'Already enrolled' using errcode = '22023';
  end if;
  select price_paise into price from public.courses where id = course and status = 'published';
  if price is null then raise exception 'Course is not available for payment' using errcode = '22023'; end if;
  insert into public.course_orders (course_id,learner_id,amount_paise) values (course,actor,price)
  on conflict (learner_id,course_id) where status in ('pending','paid','approved')
    do update set amount_paise = course_orders.amount_paise
  returning id into order_id;
  return order_id;
end;
$$;

create function public.record_bank_event(order_reference uuid, kind text, amount integer, bank_reference text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
  previous public.bank_payment_events%rowtype;
  normalized text := upper(btrim(bank_reference));
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  if kind is null or kind not in ('payment','refund') or amount is null or amount < 1
     or normalized is null or normalized !~ '^[A-Z0-9][A-Z0-9-]{5,79}$' then
    raise exception 'Invalid payment record' using errcode = '22023';
  end if;
  select * into entry from public.course_orders where id = order_reference for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  select * into previous from public.bank_payment_events where reference = normalized;
  if found then
    if previous.order_id = entry.id and previous.kind = kind and previous.amount_paise = amount then return; end if;
    raise exception 'Bank reference was already recorded' using errcode = '23505';
  end if;
  if kind = 'payment' then
    if entry.status <> 'pending' or amount <> entry.amount_paise then
      raise exception 'Payment must match the original order amount' using errcode = '22023';
    end if;
    update public.course_orders set status = 'paid', paid_at = now() where id = entry.id;
  else
    if entry.status not in ('paid','approved') or amount > entry.amount_paise - entry.refunded_paise then
      raise exception 'Refund exceeds the available amount' using errcode = '22023';
    end if;
    update public.course_orders set refunded_paise = entry.refunded_paise + amount,
      status = case when entry.refunded_paise + amount = entry.amount_paise then 'refunded' else entry.status end
      where id = entry.id;
  end if;
  insert into public.bank_payment_events (order_id, kind, amount_paise, reference, recorded_by)
    values (entry.id, kind, amount, normalized, auth.uid());
end;
$$;

create function public.approve_paid_course(order_reference uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  select * into entry from public.course_orders where id = order_reference for update;
  if entry.status = 'approved' then return; end if;
  if entry.status is distinct from 'paid' or not exists (
    select 1 from public.courses where id = entry.course_id and status = 'published'
  ) then raise exception 'A verified payment and published course are required' using errcode = '22023'; end if;
  insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason)
    values (entry.course_id,entry.learner_id,auth.uid(),'Verified bank payment ' || entry.id::text)
    on conflict do nothing;
  update public.course_orders set status = 'approved', approved_at = now(), approved_by = auth.uid() where id = entry.id;
end;
$$;

revoke all on function public.start_course_order(uuid), public.record_bank_event(uuid,text,integer,text),
  public.approve_paid_course(uuid) from public;
grant execute on function public.start_course_order(uuid), public.record_bank_event(uuid,text,integer,text),
  public.approve_paid_course(uuid) to authenticated;
