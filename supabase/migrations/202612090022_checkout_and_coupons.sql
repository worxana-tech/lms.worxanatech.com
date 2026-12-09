create table public.checkout_coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'),
  discount_kind text not null check (discount_kind in ('percent','fixed')),
  discount_value integer not null check (discount_value>0 and
    (discount_kind='percent' and discount_value<=10000 or discount_kind='fixed' and discount_value<=100000000)),
  scope text not null check (scope in ('all','courses','lessons')),
  course_ids uuid[] not null default '{}',
  lesson_ids uuid[] not null default '{}',
  learner_id uuid references public.profiles(id),
  valid_from timestamptz not null,
  valid_to timestamptz not null check (valid_to>valid_from),
  total_limit integer not null check (total_limit between 1 and 100000),
  learner_limit integer not null check (learner_limit between 1 and total_limit),
  enabled boolean not null default true,
  check ((scope='all' and cardinality(course_ids)=0 and cardinality(lesson_ids)=0)
    or (scope='courses' and cardinality(course_ids) between 1 and 100 and cardinality(lesson_ids)=0)
    or (scope='lessons' and cardinality(lesson_ids) between 1 and 100 and cardinality(course_ids)=0))
);
alter table public.checkout_coupons enable row level security;
revoke all on public.checkout_coupons from public, anon, authenticated;
grant select on public.checkout_coupons to authenticated;
create policy super_admin_read_coupons on public.checkout_coupons for select to authenticated using ((select public.is_super_admin()));

alter table public.course_orders drop constraint course_orders_amount_paise_check,
  drop constraint course_orders_check1,
  add constraint valid_order_total check (amount_paise>0 or (amount_paise=0 and status='approved')),
  add constraint valid_order_tax check (tax_paise>=0 and tax_paise<=amount_paise),
  add column item_title text,
  add column subtotal_paise integer check (subtotal_paise>=0),
  add column coupon_id uuid references public.checkout_coupons(id),
  add column coupon_code text,
  add column discount_paise integer not null default 0 check (discount_paise>=0),
  add constraint checkout_breakdown check (subtotal_paise is null or
    (discount_paise<=subtotal_paise and amount_paise=subtotal_paise-discount_paise+tax_paise));
create index checkout_coupon_usage on public.course_orders(coupon_id,learner_id)
  where coupon_id is not null and status not in ('cancelled','failed');

alter table public.learner_notifications drop constraint learner_notifications_kind_check,
  add constraint learner_notifications_kind_check check (kind in ('account','enrolment','payment','assessment','coupon'));

create function public.save_checkout_coupon(coupon uuid, configuration jsonb, reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare requested public.checkout_coupons%rowtype; before_values public.checkout_coupons%rowtype; result public.checkout_coupons%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if jsonb_typeof(configuration) is distinct from 'object' or length(configuration::text)>12000 or
      reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Check the coupon details and reason' using errcode='22023';
  end if;
  requested := jsonb_populate_record(null::public.checkout_coupons,configuration);
  requested.code := upper(btrim(requested.code));
  requested.course_ids := coalesce(requested.course_ids,'{}');
  requested.lesson_ids := coalesce(requested.lesson_ids,'{}');
  if exists (select from unnest(requested.course_ids) as target(id) where not exists (select from public.courses c where c.id=target.id))
     or exists (select from unnest(requested.lesson_ids) as target(id) where not exists (select from public.lessons l where l.id=target.id and l.is_special))
     or (requested.learner_id is not null and not exists (select from public.profiles p where p.id=requested.learner_id
       and p.role='learner' and p.deactivated_at is null)) then
    raise exception 'Choose valid courses, special lessons or an active learner' using errcode='22023';
  end if;
  if coupon is null then
    insert into public.checkout_coupons(code,discount_kind,discount_value,scope,course_ids,lesson_ids,learner_id,valid_from,valid_to,total_limit,learner_limit,enabled)
    values (requested.code,requested.discount_kind,requested.discount_value,requested.scope,requested.course_ids,requested.lesson_ids,
      requested.learner_id,requested.valid_from,requested.valid_to,requested.total_limit,requested.learner_limit,coalesce(requested.enabled,true))
    returning * into result;
  else
    select * into before_values from public.checkout_coupons where id=coupon for update;
    if not found then raise exception 'Coupon not found' using errcode='P0002'; end if;
    if (select count(*) from public.course_orders o where o.coupon_id=coupon and o.status not in ('cancelled','failed'))>requested.total_limit
      or exists (select from public.course_orders o where o.coupon_id=coupon and o.status not in ('cancelled','failed')
        group by o.learner_id having count(*)>requested.learner_limit)
      or (before_values.learner_id is distinct from requested.learner_id
        and exists (select from public.course_orders o where o.coupon_id=coupon)) then
      raise exception 'The coupon cannot be changed below its counted uses or reassigned after use' using errcode='22023';
    end if;
    update public.checkout_coupons set code=requested.code,discount_kind=requested.discount_kind,discount_value=requested.discount_value,
      scope=requested.scope,course_ids=requested.course_ids,lesson_ids=requested.lesson_ids,learner_id=requested.learner_id,
      valid_from=requested.valid_from,valid_to=requested.valid_to,total_limit=requested.total_limit,learner_limit=requested.learner_limit,
      enabled=coalesce(requested.enabled,true) where id=coupon returning * into result;
    if before_values=result then return result.id; end if;
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),result.id,'checkout_coupons',case when coupon is null then 'INSERT' else 'UPDATE' end,
    jsonb_build_object('state',case when not result.enabled then 'Coupon disabled' when coupon is null and result.learner_id is not null
      then 'Reward coupon issued' when coupon is null then 'Coupon created' else 'Coupon updated' end,
      'before',case when coupon is not null then to_jsonb(before_values) end,'after',to_jsonb(result),'reason',btrim(reason)));
  if result.enabled and result.learner_id is not null and (coupon is null or before_values.learner_id is distinct from result.learner_id
    or before_values.code is distinct from result.code) then
    insert into public.learner_notifications(learner_id,kind,message)
      values (result.learner_id,'coupon','Worxana issued you a reward coupon. Your code is ' || result.code || '.');
  end if;
  return result.id;
end;
$$;

-- Access starts at approval, using the configuration that applies at that moment.
create function public.fulfil_course_order(entry public.course_orders, actor uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare definition public.lessons%rowtype; current_access public.course_enrolments%rowtype; deadline timestamptz;
begin
  perform 1 from public.courses where id=entry.course_id and status='published' for share;
  if not found then raise exception 'A published course is required' using errcode='22023'; end if;
  perform 1 from public.profiles where id=entry.learner_id and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'An active learner is required' using errcode='22023'; end if;
  if entry.lesson_id is null then
    insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason,source_order_id)
      values (entry.course_id,entry.learner_id,actor,reason,entry.id)
    on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=excluded.granted_at,
      grant_reason=excluded.grant_reason,source_order_id=excluded.source_order_id,
      revoked_at=null,revoked_by=null,revoke_reason=null,expires_at=excluded.expires_at
    where course_enrolments.revoked_at is not null or course_enrolments.expires_at<=now();
    if not found then raise exception 'This learner already has course access' using errcode='22023'; end if;
    return;
  end if;
  select * into definition from public.lessons where id=entry.lesson_id and course_id=entry.course_id and is_special and published for share;
  if not found then raise exception 'A published special lesson is required' using errcode='22023'; end if;
  select * into current_access from public.course_enrolments where course_id=entry.course_id and learner_id=entry.learner_id
    and revoked_at is null and (expires_at is null or expires_at>now()) for update;
  if not found then raise exception 'The learner needs active course access for this lesson' using errcode='22023'; end if;
  if exists (select from public.special_lesson_access a where a.learner_id=entry.learner_id and a.lesson_id=entry.lesson_id
    and a.revoked_at is null and a.expires_at>now() and a.course_granted_at=current_access.granted_at) then
    raise exception 'This learner already has access to the special lesson' using errcode='22023';
  end if;
  deadline := least(now()+make_interval(days=>definition.special_access_days),current_access.expires_at);
  insert into public.special_lesson_access(order_id,learner_id,course_id,lesson_id,course_granted_at,starts_at,expires_at)
    values (entry.id,entry.learner_id,entry.course_id,entry.lesson_id,current_access.granted_at,now(),deadline);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (actor,entry.id,'special_lesson_access','INSERT',jsonb_build_object('lesson',entry.lesson_id,'learner',entry.learner_id,
      'after','Granted','expires_at',deadline,'reason',reason));
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    values (entry.learner_id,'payment',entry.id,'Your special lesson is unlocked.');
end;
$$;

create function public.start_checkout(course uuid, lesson uuid default null, code text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  normalized text := nullif(upper(btrim(code)),'');
  entry public.course_orders%rowtype;
  product public.courses%rowtype;
  unit public.lessons%rowtype;
  current_access public.course_enrolments%rowtype;
  voucher public.checkout_coupons%rowtype;
  due_at timestamptz;
  base integer;
  discount integer := 0;
  tax integer;
  payable integer;
  caption text;
  expired boolean;
begin
  if not public.is_active_account() or not exists (select from public.profiles p where p.id=actor and p.role='learner') then
    raise exception 'Active learner required' using errcode='42501';
  end if;
  if normalized is not null and normalized !~ '^[A-Z0-9][A-Z0-9-]{2,31}$' then
    raise exception 'Enter a valid coupon code' using errcode='22023';
  end if;
  perform public.lock_course_account(course,actor);
  select * into current_access from public.course_enrolments where course_id=course and learner_id=actor;
  expired := coalesce(current_access.expires_at<=now(),false);
  select * into product from public.courses where id=course and status='published' for share;
  if not found then raise exception 'This course is not available for payment' using errcode='22023'; end if;

  if lesson is not null then
    if not public.has_course_access(course) then raise exception 'You need active course access to buy this lesson' using errcode='42501'; end if;
    select * into unit from public.lessons where id=lesson and course_id=course and is_special and published for share;
    if not found then raise exception 'This special lesson is not available' using errcode='22023'; end if;
    if public.has_lesson_access(course,lesson) then
      select o.* into entry from public.special_lesson_access a join public.course_orders o on o.id=a.order_id
        where a.lesson_id=lesson and a.learner_id=actor and a.course_granted_at=current_access.granted_at
          and a.revoked_at is null and a.expires_at>now() and o.amount_paise=0
          and normalized is not null and o.coupon_code=normalized limit 1;
      if found then return entry.id; end if;
      raise exception 'You already have access to this lesson' using errcode='22023';
    end if;
    base := unit.special_price_paise;
    caption := unit.title;
  else
    if current_access.course_id is not null and current_access.revoked_at is null and not expired then
      select * into entry from public.course_orders o where o.id=current_access.source_order_id and o.amount_paise=0
        and normalized is not null and o.coupon_code=normalized;
      if found then return entry.id; end if;
      raise exception 'You already have access to this course' using errcode='22023';
    end if;
    if not expired and exists (select from public.course_orders o where o.course_id=course and o.learner_id=actor
      and o.lesson_id is null and o.status='approved') then
      raise exception 'Contact Worxana to restore your course access' using errcode='22023';
    end if;
    base := case when expired and product.returning_price_kind='fixed' then product.returning_price_value
      when expired and product.returning_price_kind='percent' then product.price_paise -
        round(product.price_paise::numeric*product.returning_price_value/10000)::integer else product.price_paise end;
    caption := product.title;
  end if;

  select o.* into entry from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.lesson_id is not distinct from lesson and o.status in ('pending','paid') for update;
  if found and (entry.status='paid' or entry.cancellation_requested_at is not null or entry.payment_due_at>now()) then return entry.id; end if;
  if base is null then raise exception 'This purchase is not available yet' using errcode='22023'; end if;
  select now()+make_interval(hours=>s.payment_window_hours) into strict due_at from public.checkout_settings s where s.singleton;
  if entry.id is not null then
    update public.course_orders set payment_due_at=due_at where id=entry.id;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.id,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window reopened','previous_payment_due_at',entry.payment_due_at,'payment_due_at',due_at));
    return entry.id;
  end if;

  if normalized is not null then
    select * into voucher from public.checkout_coupons where checkout_coupons.code=normalized for update;
    if not found or not voucher.enabled then raise exception 'This coupon is not available' using errcode='22023'; end if;
    if voucher.learner_id is not null and voucher.learner_id<>actor then raise exception 'This coupon belongs to another learner' using errcode='22023'; end if;
    if voucher.valid_from>clock_timestamp() then raise exception 'This coupon cannot be used yet' using errcode='22023'; end if;
    if voucher.valid_to<=clock_timestamp() then raise exception 'This coupon has expired' using errcode='22023'; end if;
    if not (voucher.scope='all' or (lesson is null and voucher.scope='courses' and course=any(voucher.course_ids))
      or (lesson is not null and voucher.scope='lessons' and lesson=any(voucher.lesson_ids))) then
      raise exception 'This coupon does not apply to this purchase' using errcode='22023';
    end if;
    if (select count(*) from public.course_orders o where coupon_id=voucher.id and status not in ('cancelled','failed'))>=voucher.total_limit
      or (select count(*) from public.course_orders o where coupon_id=voucher.id and learner_id=actor and status not in ('cancelled','failed'))>=voucher.learner_limit then
      raise exception 'This coupon has reached its usage limit' using errcode='22023';
    end if;
    discount := least(base,case when voucher.discount_kind='percent'
      then round(base::numeric*voucher.discount_value/10000)::integer else voucher.discount_value end);
  end if;
  tax := round((base-discount)::numeric*product.tax_basis_points/10000)::integer;
  payable := base-discount+tax;
  insert into public.course_orders(course_id,lesson_id,learner_id,item_title,subtotal_paise,discount_paise,tax_paise,amount_paise,
    coupon_id,coupon_code,payment_due_at,status,approved_at)
  values (course,lesson,actor,caption,base,discount,tax,payable,voucher.id,voucher.code,due_at,
    case when payable=0 then 'approved' else 'pending' end,case when payable=0 then now() end)
  returning * into entry;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.id,'course_orders','INSERT',
    jsonb_build_object('state',case when payable=0 then 'Access approved without payment' else 'Order opened' end,
      'course',course,'lesson',lesson,'subtotal_paise',base,'discount_paise',discount,'tax_paise',tax,'amount_paise',payable,'payment_due_at',due_at));
  if voucher.id is not null then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,voucher.id,'checkout_coupons','UPDATE',
      jsonb_build_object('state','Coupon redeemed','code',voucher.code,'order',entry.id,'discount_paise',discount));
  end if;
  if payable=0 then perform public.fulfil_course_order(entry,actor,coalesce('Coupon ' || voucher.code,'Returning learner price')); end if;
  return entry.id;
end;
$$;

create or replace function public.start_course_order(course uuid) returns uuid
language sql security definer set search_path = '' as $$
  select public.start_checkout(course,null,null);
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
  if entry.status<>'paid' then raise exception 'A verified payment is required' using errcode='22023'; end if;
  perform public.fulfil_course_order(entry,auth.uid(),'Verified bank payment ' || entry.id::text);
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;

alter table public.course_certificates add column source_order_id uuid references public.course_orders(id);
update public.course_certificates c set source_order_id=e.source_order_id
from public.course_enrolments e where e.learner_id=c.learner_id and e.course_id=c.course_id and e.source_order_id is not null
  and c.issued_at>=e.granted_at;

create or replace function public.reverse_refunded_entitlement(order_id uuid, actor uuid, ended_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare affected record;
begin
  update public.course_enrolments set revoked_at=ended_at,revoked_by=actor,revoke_reason='Order fully refunded'
    where source_order_id=order_id and revoked_at is null;
  update public.course_certificates set revoked_at=ended_at,revocation_reason='Order fully refunded'
    where source_order_id=order_id and revoked_at is null;
  for affected in update public.special_lesson_access a set revoked_at=ended_at
    where a.order_id=reverse_refunded_entitlement.order_id and a.revoked_at is null returning a.lesson_id,a.learner_id
  loop
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (actor,order_id,'special_lesson_access','UPDATE',jsonb_build_object('before','Granted','after','Revoked',
      'lesson',affected.lesson_id,'learner',affected.learner_id,'reason','Order fully refunded'));
  end loop;
end;
$$;

create or replace function public.close_order_after_grant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revoked_at is null and new.source_order_id is null then
    update public.course_orders set status='cancelled',closed_at=now(),close_reason='Worxana granted access without payment.'
    where course_id=new.course_id and learner_id=new.learner_id and lesson_id is null and status='pending';
  end if;
  return new;
end;
$$;

create function public.audit_coupon_release() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status='pending' and new.status in ('cancelled','failed') and new.coupon_id is not null then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values
      (auth.uid(),new.coupon_id,'checkout_coupons','UPDATE',jsonb_build_object('state','Coupon use released',
        'order',new.id,'code',new.coupon_code,'before',old.status,'after',new.status,'reason',new.close_reason));
  end if;
  return new;
end;
$$;
create trigger audit_coupon_release after update of status on public.course_orders for each row execute function public.audit_coupon_release();

revoke all on function public.save_checkout_coupon(uuid,jsonb,text),public.fulfil_course_order(public.course_orders,uuid,text),
  public.start_checkout(uuid,uuid,text),public.audit_coupon_release() from public, anon, authenticated;
grant execute on function public.save_checkout_coupon(uuid,jsonb,text),public.start_checkout(uuid,uuid,text) to authenticated;

create function public.capture_certificate_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select e.source_order_id into new.source_order_id from public.course_enrolments e
    where e.course_id=new.course_id and e.learner_id=new.learner_id;
  return new;
end;
$$;
revoke all on function public.capture_certificate_order() from public, anon, authenticated;
create trigger capture_certificate_order before insert on public.course_certificates
  for each row execute function public.capture_certificate_order();

create function public.set_special_order_access(order_reference uuid, expiry timestamptz, revoke_access boolean, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare entitlement public.special_lesson_access%rowtype; parent_access public.course_enrolments%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if revoke_access is null or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  select * into entitlement from public.special_lesson_access where order_id=order_reference;
  if not found then raise exception 'Lesson access not found' using errcode='P0002'; end if;
  perform public.lock_course_account(entitlement.course_id,entitlement.learner_id);
  select * into entitlement from public.special_lesson_access where order_id=order_reference for update;
  if entitlement.revoked_at is not null then return; end if;
  if revoke_access then
    update public.special_lesson_access set revoked_at=now() where order_id=order_reference;
  else
    select * into parent_access from public.course_enrolments where learner_id=entitlement.learner_id
      and course_id=entitlement.course_id and granted_at=entitlement.course_granted_at and revoked_at is null;
    if not found or expiry is null or expiry<=entitlement.starts_at or expiry>parent_access.expires_at then
      raise exception 'The lesson access date must fit within the course access period' using errcode='22023';
    end if;
    if expiry=entitlement.expires_at then return; end if;
    if expiry>now() and exists (select from public.special_lesson_access a where a.order_id<>order_reference
      and a.lesson_id=entitlement.lesson_id and a.learner_id=entitlement.learner_id and a.revoked_at is null
      and a.course_granted_at=entitlement.course_granted_at and a.expires_at>now()) then
      raise exception 'Change the latest active lesson purchase' using errcode='22023';
    end if;
    update public.special_lesson_access set expires_at=expiry where order_id=order_reference;
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),order_reference,'special_lesson_access','UPDATE',jsonb_build_object('lesson',entitlement.lesson_id,
    'before',entitlement.expires_at,'after',case when revoke_access then null else expiry end,
    'state',case when revoke_access then 'Access revoked' else 'Access expiry changed' end,'reason',btrim(reason)));
end;
$$;
revoke all on function public.set_special_order_access(uuid,timestamptz,boolean,text) from public, anon, authenticated;
grant execute on function public.set_special_order_access(uuid,timestamptz,boolean,text) to authenticated;

create function public.finance_checkout_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid,course_id uuid,course_title text,learner_id uuid,learner_name text,learner_email text,
  amount_paise integer,refunded_paise integer,status text,placed_at timestamptz,lesson_id uuid,item_title text,
  payment_due_at timestamptz,cancellation_requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.*,o.lesson_id,coalesce(o.item_title,l.title,f.course_title),o.payment_due_at,o.cancellation_requested_at
  from public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference) f
  join public.course_orders o on o.id=f.id left join public.lessons l on l.id=o.lesson_id;
$$;

create function public.finance_checkout_ledger(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid,order_id uuid,course_id uuid,course_title text,learner_id uuid,learner_name text,learner_email text,
  kind text,bank_reference text,amount_paise integer,recorded_at timestamptz,recorded_by uuid,reason text,occurred_on date,
  lesson_id uuid,item_title text)
language sql stable security definer set search_path = '' as $$
  select f.*,o.lesson_id,coalesce(o.item_title,l.title,f.course_title)
  from public.finance_dated_ledger(candidate,course,from_date,to_date,stage,amount,reference) f
  join public.course_orders o on o.id=f.order_id left join public.lessons l on l.id=o.lesson_id;
$$;

create function public.finance_checkout_summary(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with items as (
    select b.course_id,b.course_title,b.lesson_id,b.item_title,
      sum(b.amount_paise) filter (where b.kind='payment') gross,sum(b.amount_paise) filter (where b.kind='refund') refunds
    from public.finance_checkout_ledger(candidate,course,from_date,to_date,stage,amount,reference) b
    group by b.course_id,b.course_title,b.lesson_id,b.item_title
  )
  select public.finance_summary(candidate,course,from_date,to_date,stage,amount,reference) ||
    jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(items) order by course_title,lesson_id,item_title) from items),'[]'::jsonb))
  where public.is_super_admin();
$$;
revoke all on function public.finance_checkout_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_ledger(text,uuid,date,date,text,integer,text),
  public.finance_checkout_summary(text,uuid,date,date,text,integer,text) from public,anon,authenticated;
grant execute on function public.finance_checkout_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_ledger(text,uuid,date,date,text,integer,text),
  public.finance_checkout_summary(text,uuid,date,date,text,integer,text) to authenticated;

create function public.find_coupon_learner(email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p join auth.users u on u.id=p.id
  where public.is_super_admin() and p.role='learner' and p.deactivated_at is null and u.email=lower(btrim(find_coupon_learner.email));
$$;
revoke all on function public.find_coupon_learner(text) from public,anon,authenticated;
grant execute on function public.find_coupon_learner(text) to authenticated;
