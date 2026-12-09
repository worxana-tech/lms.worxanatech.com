alter table public.course_enrolments add column source_order_id uuid references public.course_orders(id);
alter table public.course_certificates add column revoked_at timestamptz, add column revocation_reason text;
alter table public.course_certificates drop constraint course_certificates_learner_id_course_id_key;
create unique index one_valid_course_certificate on public.course_certificates(learner_id,course_id) where revoked_at is null;
alter policy own_course_certificates on public.course_certificates using (learner_id=(select auth.uid()) and revoked_at is null);

update public.course_enrolments e set source_order_id=o.id from public.course_orders o
  where o.course_id=e.course_id and o.learner_id=e.learner_id and e.grant_reason='Verified bank payment ' || o.id::text;

create function public.reverse_refunded_entitlement(order_id uuid, actor uuid, ended_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.course_enrolments set revoked_at=ended_at,revoked_by=actor,revoke_reason='Order fully refunded'
    where source_order_id=order_id and revoked_at is null;
  update public.course_certificates c set revoked_at=ended_at,revocation_reason='Order fully refunded'
    where c.revoked_at is null and exists (select 1 from public.course_enrolments e
      where e.source_order_id=order_id and e.learner_id=c.learner_id and e.course_id=c.course_id);
end;
$$;
revoke all on function public.reverse_refunded_entitlement(uuid,uuid,timestamptz) from public, anon, authenticated;

do $$
declare entry record;
begin
  for entry in select o.id, coalesce(b.recorded_by,o.approved_by) actor,coalesce(b.recorded_at,now()) ended_at
    from public.course_orders o left join lateral (select e.recorded_by,e.recorded_at from public.bank_payment_events e
      where e.order_id=o.id and e.kind='refund' order by e.recorded_at desc,e.id limit 1) b on true where o.status='refunded'
  loop
    perform public.reverse_refunded_entitlement(entry.id,entry.actor,entry.ended_at);
  end loop;
end;
$$;

create function public.close_order_after_grant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revoked_at is null and new.source_order_id is null then
    update public.course_orders set status='cancelled',closed_at=now(),close_reason='Worxana granted access without payment.'
      where course_id=new.course_id and learner_id=new.learner_id and status='pending';
  end if;
  return new;
end;
$$;
revoke all on function public.close_order_after_grant() from public, anon, authenticated;
create trigger close_order_after_grant after insert or update of revoked_at on public.course_enrolments
  for each row execute function public.close_order_after_grant();

update public.course_orders o set status='cancelled',closed_at=now(),close_reason='Worxana granted access without payment.'
  where o.status='pending' and exists (select 1 from public.course_enrolments e
    where e.learner_id=o.learner_id and e.course_id=o.course_id and e.revoked_at is null and e.source_order_id is null);

create function public.lock_course_account(course uuid, learner uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(course::text || ':' || learner::text,0));
$$;
revoke all on function public.lock_course_account(uuid,uuid) from public, anon, authenticated;

create or replace function public.grant_course_access(course uuid, learner_email text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid; price integer; paid_order uuid;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  select p.id into target from public.profiles p join auth.users u on u.id=p.id
    where u.email=lower(btrim(learner_email)) and u.email_confirmed_at is not null and p.role='learner' and p.deactivated_at is null;
  if target is null then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  perform public.lock_course_account(course,target);
  perform 1 from public.profiles where id=target and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  select price_paise into price from public.courses where id=course and status='published' for share;
  if not found then raise exception 'Publish the course first' using errcode='22023'; end if;
  select o.id into paid_order from public.course_orders o where o.course_id=course and o.learner_id=target
    and o.status='approved' and o.refunded_paise<o.amount_paise;
  if price is not null and paid_order is null and not public.is_super_admin() then
    raise exception 'Super Admin approval required for an unpaid course grant' using errcode='42501';
  end if;
  insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason,source_order_id)
    values (course,target,auth.uid(),btrim(reason),paid_order)
  on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=now(),
    grant_reason=excluded.grant_reason,source_order_id=excluded.source_order_id,revoked_at=null,revoked_by=null,revoke_reason=null
  where course_enrolments.revoked_at is not null;
end;
$$;

create or replace function public.revoke_course_access(course uuid, learner uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  update public.course_enrolments set revoked_at=now(),revoked_by=auth.uid(),revoke_reason=btrim(reason)
    where course_id=course and learner_id=learner and revoked_at is null;
end;
$$;

create or replace function public.start_course_order(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); price integer; order_id uuid; stage text;
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles where id=actor and role='learner')
  then raise exception 'Active learner required' using errcode='42501'; end if;
  perform public.lock_course_account(course,actor);
  if exists (select 1 from public.course_enrolments where learner_id=actor and course_id=course and revoked_at is null)
  then raise exception 'Already enrolled' using errcode='22023'; end if;
  select o.id,o.status into order_id,stage from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.status in ('pending','paid','approved');
  if stage='approved' then raise exception 'Contact Worxana to restore this paid enrolment' using errcode='22023'; end if;
  if order_id is not null then return order_id; end if;
  select price_paise into price from public.courses where id=course and status='published' for share;
  if price is null then raise exception 'Course is not available for payment' using errcode='22023'; end if;
  insert into public.course_orders(course_id,learner_id,amount_paise) values (course,actor,price) returning id into order_id;
  return order_id;
end;
$$;

create or replace function public.approve_paid_course(order_reference uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  select * into entry from public.course_orders where id=order_reference;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  perform public.lock_course_account(entry.course_id,entry.learner_id);
  select * into entry from public.course_orders where id=order_reference for update;
  if entry.status='approved' then return; end if;
  if entry.status is distinct from 'paid' then raise exception 'A verified payment is required' using errcode='22023'; end if;
  perform 1 from public.courses where id=entry.course_id and status='published' for share;
  if not found then raise exception 'A published course is required' using errcode='22023'; end if;
  perform 1 from public.profiles where id=entry.learner_id and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'An active learner is required' using errcode='22023'; end if;
  insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason,source_order_id)
    values (entry.course_id,entry.learner_id,auth.uid(),'Verified bank payment ' || entry.id::text,entry.id)
  on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=now(),grant_reason=excluded.grant_reason,
    source_order_id=excluded.source_order_id,revoked_at=null,revoked_by=null,revoke_reason=null
  where course_enrolments.revoked_at is not null;
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;

alter table public.bank_payment_events add column occurred_on date;
update public.bank_payment_events set occurred_on=(recorded_at at time zone 'Asia/Kolkata')::date;
alter table public.bank_payment_events alter column occurred_on set not null;
create index bank_payment_events_occurred_on on public.bank_payment_events(occurred_on,order_id);

create function public.record_dated_bank_event(order_reference uuid, kind text, amount integer, bank_reference text, reason text, bank_date date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
  previous public.bank_payment_events%rowtype;
  normalized text := upper(btrim(bank_reference));
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if kind is null or kind not in ('payment','refund') or amount is null or amount<1
    or normalized is null or normalized !~ '^[A-Z0-9][A-Z0-9-]{5,79}$'
    or reason is null or char_length(btrim(reason)) not between 1 and 500 or bank_date is null
    or bank_date<'2000-01-01' or bank_date>(now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Invalid payment record' using errcode='22023';
  end if;
  select * into entry from public.course_orders where id=order_reference;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  perform public.lock_course_account(entry.course_id,entry.learner_id);
  select * into entry from public.course_orders where id=order_reference for update;
  select * into previous from public.bank_payment_events where reference=normalized;
  if found then
    if previous.order_id=entry.id and previous.kind=kind and previous.amount_paise=amount and previous.occurred_on=bank_date then return; end if;
    raise exception 'Bank reference was already recorded' using errcode='23505';
  end if;
  if kind='payment' then
    if entry.status<>'pending' or amount<>entry.amount_paise then
      raise exception 'Payment must match a pending order' using errcode='22023';
    end if;
    update public.course_orders set status='paid',paid_at=now() where id=entry.id;
  else
    if entry.status not in ('paid','approved') or amount>entry.amount_paise-entry.refunded_paise
      or exists (select 1 from public.bank_payment_events where order_id=entry.id and bank_payment_events.kind='payment' and occurred_on>bank_date) then
      raise exception 'Invalid refund amount, date or order stage' using errcode='22023';
    end if;
    update public.course_orders set refunded_paise=entry.refunded_paise+amount,
      status=case when entry.refunded_paise+amount=entry.amount_paise then 'refunded' else entry.status end where id=entry.id;
    if entry.refunded_paise+amount=entry.amount_paise then
      perform public.reverse_refunded_entitlement(entry.id,auth.uid(),now());
    end if;
  end if;
  insert into public.bank_payment_events(order_id,kind,amount_paise,reference,recorded_by,reason,occurred_on)
    values (entry.id,kind,amount,normalized,auth.uid(),btrim(reason),bank_date);
end;
$$;
revoke all on function public.record_dated_bank_event(uuid,text,integer,text,text,date) from public, anon, authenticated;
grant execute on function public.record_dated_bank_event(uuid,text,integer,text,text,date) to authenticated;

create or replace function public.record_bank_event(order_reference uuid, kind text, amount integer, bank_reference text, reason text)
returns void language sql security definer set search_path = '' as $$
  select public.record_dated_bank_event(order_reference,kind,amount,bank_reference,reason,(now() at time zone 'Asia/Kolkata')::date);
$$;

create or replace function public.finance_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  amount_paise integer, refunded_paise integer, status text, placed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id,o.course_id,c.title,o.learner_id,left(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),120),u.email::text,
    o.amount_paise,o.refunded_paise,o.status,o.placed_at
  from public.course_orders o join public.courses c on c.id=o.course_id join auth.users u on u.id=o.learner_id
  where public.is_super_admin() and (course is null or o.course_id=course)
    and (stage is null or o.status=stage) and (amount is null or o.amount_paise=amount)
    and (candidate is null or strpos(lower(coalesce(u.email,'')),lower(left(candidate,254)))>0
      or strpos(lower(coalesce(u.raw_user_meta_data->>'full_name','')),lower(left(candidate,254)))>0)
    and (reference is null or strpos(o.id::text,lower(left(reference,80)))>0 or exists (
      select 1 from public.bank_payment_events b where b.order_id=o.id and strpos(b.reference,upper(left(reference,80)))>0))
    and ((from_date is null and to_date is null) or exists (
      select 1 from public.bank_payment_events b where b.order_id=o.id
        and (from_date is null or b.occurred_on>=from_date) and (to_date is null or b.occurred_on<=to_date)
    ) or (o.status in ('pending','failed','cancelled')
      and (from_date is null or (coalesce(o.closed_at,o.placed_at) at time zone 'Asia/Kolkata')::date>=from_date)
      and (to_date is null or (coalesce(o.closed_at,o.placed_at) at time zone 'Asia/Kolkata')::date<=to_date)));
$$;

create function public.finance_dated_ledger(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, order_id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  kind text, bank_reference text, amount_paise integer, recorded_at timestamptz, recorded_by uuid, reason text, occurred_on date)
language sql stable security definer set search_path = '' as $$
  select b.id,b.order_id,o.course_id,o.course_title,o.learner_id,o.learner_name,o.learner_email,
    b.kind,b.reference,b.amount_paise,b.recorded_at,b.recorded_by,b.reason,b.occurred_on
  from public.bank_payment_events b join public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference) o on o.id=b.order_id
  where (from_date is null or b.occurred_on>=from_date) and (to_date is null or b.occurred_on<=to_date);
$$;
revoke all on function public.finance_dated_ledger(text,uuid,date,date,text,integer,text) from public, anon, authenticated;
grant execute on function public.finance_dated_ledger(text,uuid,date,date,text,integer,text) to authenticated;

create or replace function public.finance_ledger(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, order_id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  kind text, bank_reference text, amount_paise integer, recorded_at timestamptz, recorded_by uuid, reason text)
language sql stable security definer set search_path = '' as $$
  select b.id,b.order_id,b.course_id,b.course_title,b.learner_id,b.learner_name,b.learner_email,b.kind,b.bank_reference,
    b.amount_paise,b.recorded_at,b.recorded_by,b.reason from public.finance_dated_ledger(candidate,course,from_date,to_date,stage,amount,reference) b;
$$;

create or replace function public.finance_summary(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with orders as (select * from public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference)), movements as (
    select b.order_id,b.amount_paise,b.kind,o.course_id,o.course_title,b.occurred_on as day
    from public.bank_payment_events b join orders o on o.id=b.order_id
    where (from_date is null or b.occurred_on>=from_date) and (to_date is null or b.occurred_on<=to_date)
  ), by_course as (
    select course_id,course_title,sum(amount_paise) filter (where kind='payment') gross,
      sum(amount_paise) filter (where kind='refund') refunds from movements group by course_id,course_title
  ), by_day as (
    select day,sum(amount_paise) filter (where kind='payment') gross,
      sum(amount_paise) filter (where kind='refund') refunds from movements group by day order by day desc limit 30
  )
  select jsonb_build_object('gross',(select coalesce(sum(amount_paise),0) from movements where kind='payment'),
    'refunds',(select coalesce(sum(amount_paise),0) from movements where kind='refund'),
    'successful',(select count(distinct order_id) from movements where kind='payment'),
    'pending',(select count(*) from orders where status='pending'), 'failed',(select count(*) from orders where status='failed'),
    'cancelled',(select count(*) from orders where status='cancelled'),
    'courses',coalesce((select jsonb_agg(to_jsonb(by_course) order by course_title,course_id) from by_course),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(to_jsonb(by_day) order by day desc) from by_day),'[]'::jsonb))
  where public.is_super_admin();
$$;

create function public.staff_restore_paid_access(course uuid, learner uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare email text;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  perform public.lock_course_account(course,learner);
  if not exists (select 1 from public.course_enrolments e join public.course_orders o on o.course_id=e.course_id and o.learner_id=e.learner_id
    where e.course_id=course and e.learner_id=learner and e.revoked_at is not null and o.status='approved') then
    raise exception 'No paid access to restore' using errcode='22023';
  end if;
  select u.email into email from auth.users u where u.id=learner;
  perform public.grant_course_access(course,email,reason);
end;
$$;
revoke all on function public.staff_restore_paid_access(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.staff_restore_paid_access(uuid,uuid,text) to authenticated;

create function public.staff_restorable_courses(learner uuid) returns table(course_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.course_id from public.course_enrolments e join public.course_orders o on o.course_id=e.course_id and o.learner_id=e.learner_id
  join public.courses c on c.id=e.course_id where public.is_course_staff() and e.learner_id=learner
    and e.revoked_at is not null and o.status='approved' and c.status='published';
$$;
revoke all on function public.staff_restorable_courses(uuid) from public, anon, authenticated;
grant execute on function public.staff_restorable_courses(uuid) to authenticated;
