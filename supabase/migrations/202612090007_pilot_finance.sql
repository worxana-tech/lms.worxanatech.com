alter table public.course_orders drop constraint course_orders_status_check;
alter table public.course_orders add constraint course_orders_status_check
  check (status in ('pending','paid','approved','refunded','failed','cancelled'));
alter table public.course_orders add column closed_at timestamptz,
  add column close_reason text check (char_length(btrim(close_reason)) between 1 and 500);

create function public.close_pending_order(order_reference uuid, outcome text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype;
begin
  if not public.is_active_account() then raise exception 'Active account required' using errcode = '42501'; end if;
  if outcome is null or outcome not in ('cancelled','failed') or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Invalid order outcome or reason' using errcode = '22023';
  end if;
  select * into entry from public.course_orders where id=order_reference for update;
  if not found or (not public.is_super_admin() and (entry.learner_id <> auth.uid() or outcome <> 'cancelled')) then
    raise exception 'Order access required' using errcode = '42501';
  end if;
  if entry.status=outcome then return; end if;
  if entry.status <> 'pending' then raise exception 'Order is no longer pending' using errcode = '22023'; end if;
  update public.course_orders set status=outcome,closed_at=now(),close_reason=btrim(reason) where id=entry.id;
end;
$$;
revoke all on function public.close_pending_order(uuid,text,text) from public, anon, authenticated;
grant execute on function public.close_pending_order(uuid,text,text) to authenticated;

create or replace function public.start_course_order(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); price integer; order_id uuid;
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles where id=actor and role='learner')
  then raise exception 'Active learner required' using errcode = '42501'; end if;
  select o.id into order_id from public.course_orders o
    where o.learner_id=actor and o.course_id=course and o.status in ('pending','paid','approved');
  if order_id is not null then return order_id; end if;
  if exists (select 1 from public.course_enrolments where learner_id=actor and course_id=course and revoked_at is null)
  then raise exception 'Already enrolled' using errcode = '22023'; end if;
  select price_paise into price from public.courses where id=course and status='published' for share;
  if price is null then raise exception 'Course is not available for payment' using errcode = '22023'; end if;
  insert into public.course_orders(course_id,learner_id,amount_paise) values (course,actor,price)
  on conflict (learner_id,course_id) where status in ('pending','paid','approved')
    do update set amount_paise=course_orders.amount_paise returning id into order_id;
  return order_id;
end;
$$;

create or replace function public.approve_paid_course(order_reference uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  select * into entry from public.course_orders where id=order_reference for update;
  if entry.status='approved' then return; end if;
  if entry.status is distinct from 'paid' then raise exception 'A verified payment is required' using errcode = '22023'; end if;
  perform 1 from public.courses where id=entry.course_id and status='published' for share;
  if not found then raise exception 'A published course is required' using errcode = '22023'; end if;
  perform 1 from public.profiles where id=entry.learner_id and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'An active learner is required' using errcode = '22023'; end if;
  insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason)
    values (entry.course_id,entry.learner_id,auth.uid(),'Verified bank payment ' || entry.id::text)
  on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,
    granted_at=now(),grant_reason=excluded.grant_reason,revoked_at=null,revoked_by=null,revoke_reason=null
  where course_enrolments.revoked_at is not null;
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;

drop function public.record_bank_event(uuid,text,integer,text);
create function public.record_bank_event(order_reference uuid, kind text, amount integer, bank_reference text, reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
  previous public.bank_payment_events%rowtype;
  normalized text := upper(btrim(bank_reference));
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  if kind is null or kind not in ('payment','refund') or amount is null or amount < 1
    or normalized is null or normalized !~ '^[A-Z0-9][A-Z0-9-]{5,79}$'
    or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Invalid payment record' using errcode = '22023';
  end if;
  select * into entry from public.course_orders where id=order_reference for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  select * into previous from public.bank_payment_events where reference=normalized;
  if found then
    if previous.order_id=entry.id and previous.kind=kind and previous.amount_paise=amount then return; end if;
    raise exception 'Bank reference was already recorded' using errcode = '23505';
  end if;
  if kind='payment' then
    if entry.status <> 'pending' or amount <> entry.amount_paise then
      raise exception 'Payment must match a pending order' using errcode = '22023';
    end if;
    update public.course_orders set status='paid',paid_at=now() where id=entry.id;
  else
    if entry.status not in ('paid','approved') or amount > entry.amount_paise-entry.refunded_paise then
      raise exception 'Refund exceeds the available amount' using errcode = '22023';
    end if;
    update public.course_orders set refunded_paise=entry.refunded_paise+amount,
      status=case when entry.refunded_paise+amount=entry.amount_paise then 'refunded' else entry.status end where id=entry.id;
  end if;
  insert into public.bank_payment_events(order_id,kind,amount_paise,reference,recorded_by,reason)
    values (entry.id,kind,amount,normalized,auth.uid(),btrim(reason));
end;
$$;
revoke all on function public.record_bank_event(uuid,text,integer,text,text) from public, anon, authenticated;
grant execute on function public.record_bank_event(uuid,text,integer,text,text) to authenticated;

-- Filters cover the manual bank channel and apply to order dates in India.
create function public.finance_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  amount_paise integer, refunded_paise integer, status text, placed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id,o.course_id,c.title,o.learner_id,left(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),120),u.email::text,
    o.amount_paise,o.refunded_paise,o.status,o.placed_at
  from public.course_orders o join public.courses c on c.id=o.course_id join auth.users u on u.id=o.learner_id
  where public.is_super_admin() and (course is null or o.course_id=course)
    and (from_date is null or o.placed_at >= from_date::timestamp at time zone 'Asia/Kolkata')
    and (to_date is null or o.placed_at < (to_date+1)::timestamp at time zone 'Asia/Kolkata')
    and (stage is null or o.status=stage) and (amount is null or o.amount_paise=amount)
    and (candidate is null or strpos(lower(coalesce(u.email,'')),lower(left(candidate,254))) > 0
      or strpos(lower(coalesce(u.raw_user_meta_data->>'full_name','')),lower(left(candidate,254))) > 0)
    and (reference is null or strpos(o.id::text,lower(left(reference,80))) > 0 or exists (
      select 1 from public.bank_payment_events b where b.order_id=o.id and strpos(b.reference,upper(left(reference,80))) > 0));
$$;

create function public.finance_summary(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with orders as (select * from public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference)),
  movements as (
    select b.amount_paise,b.kind,o.course_id,o.course_title,(b.recorded_at at time zone 'Asia/Kolkata')::date as day
    from public.bank_payment_events b join orders o on o.id=b.order_id
  ), by_course as (
    select course_id,course_title,sum(amount_paise) filter (where kind='payment') gross,
      sum(amount_paise) filter (where kind='refund') refunds from movements group by course_id,course_title
  ), by_day as (
    select day,sum(amount_paise) filter (where kind='payment') gross,
      sum(amount_paise) filter (where kind='refund') refunds from movements group by day
    order by day desc limit 30
  )
  select jsonb_build_object('gross',(select coalesce(sum(amount_paise),0) from movements where kind='payment'),
    'refunds',(select coalesce(sum(amount_paise),0) from movements where kind='refund'),
    'successful',(select count(distinct o.id) from orders o join public.bank_payment_events b on b.order_id=o.id where b.kind='payment'),
    'pending',(select count(*) from orders where status='pending'), 'failed',(select count(*) from orders where status='failed'),
    'cancelled',(select count(*) from orders where status='cancelled'),
    'courses',coalesce((select jsonb_agg(to_jsonb(by_course) order by course_title,course_id) from by_course),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(to_jsonb(by_day) order by day desc) from by_day),'[]'::jsonb))
  where public.is_super_admin();
$$;

create function public.finance_ledger(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, order_id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  kind text, bank_reference text, amount_paise integer, recorded_at timestamptz, recorded_by uuid, reason text)
language sql stable security definer set search_path = '' as $$
  select b.id,b.order_id,o.course_id,o.course_title,o.learner_id,o.learner_name,o.learner_email,
    b.kind,b.reference,b.amount_paise,b.recorded_at,b.recorded_by,b.reason
  from public.bank_payment_events b join public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference) o on o.id=b.order_id;
$$;
revoke all on function public.finance_orders(text,uuid,date,date,text,integer,text),
  public.finance_summary(text,uuid,date,date,text,integer,text), public.finance_ledger(text,uuid,date,date,text,integer,text)
  from public, anon, authenticated;
grant execute on function public.finance_orders(text,uuid,date,date,text,integer,text),
  public.finance_summary(text,uuid,date,date,text,integer,text), public.finance_ledger(text,uuid,date,date,text,integer,text) to authenticated;
create index bank_payment_events_order on public.bank_payment_events(order_id,recorded_at,id);
