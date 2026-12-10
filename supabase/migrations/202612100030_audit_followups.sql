-- Keep each bank movement and explicitly identify refunds and access funding.
alter table public.bank_payment_events
  add column refund_of uuid references public.bank_payment_events(id),
  add column funds_access boolean not null default false,
  add constraint bank_event_payment_links check (
    (refund_of is null or kind='refund') and (not funds_access or kind='payment')
  );
create index bank_refunds_by_credit on public.bank_payment_events(refund_of) where refund_of is not null;

-- The earlier recording API allowed one payment per order. Link only history whose
-- original payment can be determined, without changing references or audit rows.
with prior_credits as (
  select order_id,min(id::text)::uuid as credit_id from public.bank_payment_events
  where kind='payment' group by order_id having count(*)=1
)
update public.bank_payment_events f set refund_of=p.credit_id from prior_credits p
  where f.order_id=p.order_id and f.kind='refund';

update public.bank_payment_events p set funds_access=true from public.course_orders o
  where p.order_id=o.id and p.kind='payment' and o.amount_paise>0
    and (o.status='approved' or o.approved_at is not null);

alter table public.course_orders
  alter column received_paise type bigint,
  alter column refunded_paise type bigint;

create function public.bank_credit_balances(order_reference uuid)
returns table(credit_id uuid, reference text, occurred_on date, remaining_paise bigint, funds_access boolean)
language sql stable set search_path = '' as $$
  select p.id,p.reference,p.occurred_on,p.amount_paise-coalesce(sum(f.amount_paise),0),p.funds_access
  from public.bank_payment_events p left join public.bank_payment_events f on f.refund_of=p.id
  where p.order_id=order_reference and p.kind='payment'
  group by p.id;
$$;
revoke all on function public.bank_credit_balances(uuid) from public,anon,authenticated;

create function public.record_dated_bank_event(order_reference uuid, kind text, amount integer,
  bank_reference text, reason text, bank_date date, refund_credit uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
  previous public.bank_payment_events%rowtype;
  credit record;
  credits uuid[];
  replacement uuid;
  actor uuid := auth.uid();
  normalized text := upper(btrim(bank_reference));
  prior_quote boolean;
  late_quote boolean;
  can_reinstate boolean := false;
  gross bigint;
  full_refund boolean;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if kind is null or kind not in ('payment','refund') or amount is null or amount<1
    or (kind='payment' and refund_credit is not null)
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
    if previous.order_id=entry.id and previous.kind=kind and previous.amount_paise=amount
      and previous.occurred_on=bank_date and (refund_credit is null or previous.refund_of=refund_credit) then return; end if;
    raise exception 'Bank reference was already recorded' using errcode='23505';
  end if;

  if kind='payment' then
    prior_quote := exists (
      select from public.staff_audit_log a where a.resource='course_orders' and a.subject_id=entry.id
        and a.changes->>'state'='Coupon applied to unpaid order'
        and a.changes->'before'->'amount_paise'=to_jsonb(amount)
    );
    late_quote := entry.status='cancelled' and (amount=entry.amount_paise or prior_quote) and exists (
      select from public.staff_audit_log a where a.resource='course_orders' and a.subject_id=entry.id
        and a.changes->>'state' in ('Payment window lapsed, order re-priced','Unpaid quote closed after earlier payment')
        and a.changes->>'reason'=entry.close_reason
    );
    if late_quote then
      can_reinstate := not exists (
        select from public.course_orders o where o.learner_id=entry.learner_id and o.course_id=entry.course_id
          and o.lesson_id is not distinct from entry.lesson_id and o.id<>entry.id
          and (o.status='paid' or (o.status='approved' and o.approved_at>=entry.closed_at))
      );
      if can_reinstate then
        update public.course_orders o set status='cancelled',closed_at=now(),close_reason='Earlier order payment verified'
          where o.learner_id=entry.learner_id and o.course_id=entry.course_id
            and o.lesson_id is not distinct from entry.lesson_id and o.status='pending'
          returning o.id into replacement;
        if replacement is not null then
          insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
          values (actor,replacement,'course_orders','UPDATE',jsonb_build_object('state','Unpaid quote closed after earlier payment',
            'before','pending','after','cancelled','reason','Earlier order payment verified','verified_order',entry.id));
        end if;
      end if;
      insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
      values (actor,entry.id,'course_orders','UPDATE',jsonb_build_object(
        'state',case when can_reinstate then 'Earlier order reinstated after verified payment' else 'Additional payment recorded for refund' end,
        'before','cancelled','after',case when can_reinstate then 'paid' else 'cancelled' end,
        'closed_at',entry.closed_at,'close_reason',entry.close_reason,'replacement_order',replacement,'amount_paise',amount));
    end if;

    insert into public.bank_payment_events(order_id,kind,amount_paise,reference,recorded_by,reason,occurred_on)
      values (entry.id,kind,amount,normalized,actor,btrim(reason),bank_date);
    select sum(b.amount_paise) into gross from public.bank_payment_events b where b.order_id=entry.id and b.kind='payment';
    update public.course_orders set received_paise=gross,paid_at=coalesce(entry.paid_at,now()),
      status=case when entry.status='pending' or can_reinstate then 'paid' else entry.status end,
      closed_at=case when can_reinstate then null else entry.closed_at end,
      close_reason=case when can_reinstate then null else entry.close_reason end,
      coupon_id=case when can_reinstate then null else entry.coupon_id end
      where id=entry.id;

    if amount<>entry.amount_paise then
      insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
      values (actor,entry.id,'course_orders','UPDATE',jsonb_build_object(
        'state',case when prior_quote then 'Payment matched an earlier total' else 'Verified amount differs from order total' end,
        'received_paise',amount,'order_total_paise',entry.amount_paise,'reference',normalized,'reason',btrim(reason)));
    end if;
    return;
  end if;

  if refund_credit is null then
    select array_agg(b.credit_id) into credits from public.bank_credit_balances(entry.id) b where b.remaining_paise>0;
    if cardinality(credits)>1 then raise exception 'Choose the payment to refund' using errcode='22023'; end if;
    refund_credit := credits[1];
  end if;
  select * into credit from public.bank_credit_balances(entry.id) b where b.credit_id=refund_credit;
  if not found or amount>credit.remaining_paise or bank_date<credit.occurred_on then
    raise exception 'Invalid refund amount, date or order stage' using errcode='22023';
  end if;
  insert into public.bank_payment_events(order_id,kind,amount_paise,reference,recorded_by,reason,occurred_on,refund_of)
    values (entry.id,kind,amount,normalized,actor,btrim(reason),bank_date,refund_credit);

  -- Refunds of additional credits cannot consume the funds that granted access.
  full_refund := entry.amount_paise>0 and case
    when entry.status='approved' then credit.funds_access and not exists (
      select from public.bank_credit_balances(entry.id) b where b.funds_access and b.remaining_paise>0)
    else not exists (select from public.bank_credit_balances(entry.id) b where b.remaining_paise>0)
  end;
  update public.course_orders set refunded_paise=entry.refunded_paise+amount,
    status=case when full_refund then 'refunded' else entry.status end where id=entry.id;
  if full_refund and entry.status='approved' then
    perform public.reverse_refunded_entitlement(entry.id,actor,now());
  end if;
end;
$$;
revoke all on function public.record_dated_bank_event(uuid,text,integer,text,text,date,uuid) from public,anon,authenticated;
grant execute on function public.record_dated_bank_event(uuid,text,integer,text,text,date,uuid) to authenticated;

-- Keep earlier app versions and the undated wrapper working for an unambiguous refund.
create or replace function public.record_dated_bank_event(order_reference uuid, kind text, amount integer,
  bank_reference text, reason text, bank_date date)
returns void language sql security definer set search_path = '' as $$
  select public.record_dated_bank_event(order_reference,kind,amount,bank_reference,reason,bank_date,null::uuid);
$$;

create or replace function public.approve_paid_course(order_reference uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype; held bigint;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  select * into entry from public.course_orders where id=order_reference;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  perform public.lock_course_account(entry.course_id,entry.learner_id);
  select * into entry from public.course_orders where id=order_reference for update;
  if entry.status='approved' then return; end if;
  if entry.status<>'paid' then raise exception 'A verified payment is required' using errcode='22023'; end if;
  select coalesce(sum(b.remaining_paise),0) into held from public.bank_credit_balances(entry.id) b;
  if held<>entry.amount_paise then
    raise exception 'Reconcile the verified amount before approving access' using errcode='22023';
  end if;
  perform public.fulfil_course_order(entry,auth.uid(),'Verified bank payment ' || entry.id::text);
  update public.bank_payment_events p set funds_access=true
    from public.bank_credit_balances(entry.id) b where p.id=b.credit_id and b.remaining_paise>0;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    select auth.uid(),entry.id,'course_orders','UPDATE',jsonb_build_object('state','Order payments reconciled',
      'funded_paise',held,'bank_references',jsonb_agg(b.reference order by b.reference))
    from public.bank_credit_balances(entry.id) b where b.funds_access;
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;

-- The learner receipt exposes amounts and dates only. Staff use the private ledger
-- for bank references, refund links, recorder identities and reconciliation notes.
create function public.order_payment_activity(order_reference uuid)
returns table(id uuid, kind text, amount_paise integer, occurred_on date, recorded_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id,b.kind,b.amount_paise,b.occurred_on,b.recorded_at
  from public.bank_payment_events b join public.course_orders o on o.id=b.order_id
  where o.id=order_reference and (public.is_super_admin() or (
    public.is_active_account() and o.learner_id=auth.uid()))
  order by b.occurred_on,b.recorded_at,b.id;
$$;
revoke all on function public.order_payment_activity(uuid) from public,anon,authenticated;
grant execute on function public.order_payment_activity(uuid) to authenticated;

-- Widen the finance projection and expose the original credit reference in exports.
drop function public.finance_checkout_orders(text,uuid,date,date,text,integer,text);
drop function public.finance_checkout_ledger(text,uuid,date,date,text,integer,text);
drop function public.finance_orders(text,uuid,date,date,text,integer,text);

create function public.finance_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid, course_id uuid, course_title text, learner_id uuid, learner_name text, learner_email text,
  amount_paise integer, refunded_paise bigint, status text, placed_at timestamptz)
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

create function public.finance_checkout_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid,course_id uuid,course_title text,learner_id uuid,learner_name text,learner_email text,
  amount_paise integer,refunded_paise bigint,status text,placed_at timestamptz,lesson_id uuid,item_title text,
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
  lesson_id uuid,item_title text,refund_of_reference text)
language sql stable security definer set search_path = '' as $$
  select f.*,o.lesson_id,coalesce(o.item_title,l.title,f.course_title),credit.reference
  from public.finance_dated_ledger(candidate,course,from_date,to_date,stage,amount,reference) f
  join public.course_orders o on o.id=f.order_id left join public.lessons l on l.id=o.lesson_id
  left join public.bank_payment_events event on event.id=f.id
  left join public.bank_payment_events credit on credit.id=event.refund_of;
$$;

revoke all on function public.finance_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_ledger(text,uuid,date,date,text,integer,text) from public,anon,authenticated;
grant execute on function public.finance_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_orders(text,uuid,date,date,text,integer,text),
  public.finance_checkout_ledger(text,uuid,date,date,text,integer,text) to authenticated;

-- A recording's confirmed publication history survives URL changes and deletion.
-- The sequence also orders revisions written in the same database transaction.
alter table public.lesson_revisions add column revision_sequence bigint generated always as identity;

create function public.drive_recording_key(recording text) returns text
language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(
    substring(recording from '^https://drive[.]google[.]com/(?:file/d|drive/folders)/([A-Za-z0-9_-]+)(?:[/?#]|$)'),
    substring(recording from '^https://drive[.]google[.]com/(?:open|uc)[?](?:[^#]*&)?id=([A-Za-z0-9_-]+)(?:[&#]|$)'),
    recording),'UTF8')),'hex');
$$;
revoke all on function public.drive_recording_key(text) from public,anon,authenticated;

create or replace function public.drive_sharing_to_remove()
returns table (learner_id uuid, learner_name text, learner_email text, lesson_id uuid, lesson_title text,
  course_id uuid, course_title text, recording_url text, recording_key text, ended_at timestamptz, end_reason text)
language sql stable security definer set search_path = '' as $$
  with revision_states as (
    select r.lesson_id,r.course_id,r.recorded_at,r.revision_sequence,r.content->>'title' as title,
      r.content->>'drive_url' as url,coalesce((r.content->>'is_special')::boolean,false) as special,
      case when r.operation<>'DELETE' and r.content->>'drive_restricted'='true'
        and r.content->>'drive_url' like 'https://drive.google.com/%'
        then public.drive_recording_key(r.content->>'drive_url') end as file_key
    from public.lesson_revisions r where public.is_super_admin()
  ), timeline as (
    select s.*,lag(s.file_key) over history as previous_key,lag(s.special) over history as previous_special
    from revision_states s
    window history as (partition by s.lesson_id order by s.recorded_at,s.revision_sequence)
  ), recording_periods as (
    select t.*,lead(t.recorded_at) over (partition by t.lesson_id order by t.recorded_at,t.revision_sequence) as retired_at
    from timeline t where (t.file_key,t.special) is distinct from (t.previous_key,t.previous_special)
  ), recordings as (
    select r.lesson_id,r.course_id,r.title,r.url,r.special,r.file_key,r.recorded_at as confirmed_at,r.retired_at
    from recording_periods r where r.file_key is not null and r.retired_at is not null
    union all
    select l.id,l.course_id,l.title,l.drive_url,l.is_special,live.file_key,
      coalesce(r.recorded_at,'-infinity'::timestamptz),null
    from public.lessons l cross join lateral (select public.drive_recording_key(l.drive_url) as file_key) live
    left join recording_periods r on r.lesson_id=l.id and r.file_key=live.file_key and r.retired_at is null
    where public.is_super_admin() and l.drive_restricted and l.drive_url like 'https://drive.google.com/%'
  ), grants as (
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,true as current_grant from public.course_enrolments
    union all
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,false from public.course_access_history
  ), course_periods as (
    select g.*,least(g.expires_at,g.revoked_at,p.deactivated_at) as closed_at,
      case when g.expires_at=least(g.expires_at,g.revoked_at,p.deactivated_at) then 'Expired'
        when g.revoked_at=least(g.expires_at,g.revoked_at,p.deactivated_at) and exists (
          select from public.bank_payment_events b where b.order_id=g.source_order_id and b.kind='refund' and b.recorded_at=g.revoked_at
        ) then 'Refunded' else 'Removed' end as reason
    from grants g join public.profiles p on p.id=g.learner_id and p.role='learner'
    where public.is_super_admin()
  ), entitlements as (
    select e.learner_id,r.*,e.granted_at as starts_at,e.closed_at,e.current_grant,e.reason
    from course_periods e join recordings r on r.course_id=e.course_id and not r.special
    union all
    select a.learner_id,r.*,greatest(a.starts_at,e.granted_at),least(e.closed_at,a.expires_at,a.revoked_at),e.current_grant,
      case when e.closed_at=least(e.closed_at,a.expires_at,a.revoked_at) then e.reason
        when a.expires_at=least(e.closed_at,a.expires_at,a.revoked_at) then 'Expired'
        when o.status='refunded' and exists (
          select from public.bank_payment_events b where b.order_id=a.order_id and b.kind='refund' and b.recorded_at=a.revoked_at
        ) then 'Refunded' else 'Removed' end
    from public.special_lesson_access a
    join course_periods e on e.course_id=a.course_id and e.learner_id=a.learner_id and e.granted_at=a.course_granted_at
    join recordings r on r.lesson_id=a.lesson_id and r.special
    join public.course_orders o on o.id=a.order_id
  ), periods as (
    select e.*,least(e.closed_at,e.retired_at) as stops_at,
      case when e.retired_at=least(e.closed_at,e.retired_at) then 'Recording replaced' else e.reason end as stop_reason
    from entitlements e
    where (e.retired_at is null or e.starts_at<e.retired_at)
      and (e.closed_at is null or greatest(e.starts_at,e.closed_at)>=e.confirmed_at)
  ), latest as (
    select distinct on (p.learner_id,p.file_key) p.* from periods p where p.stops_at<=now()
      and not exists (select from periods active where active.learner_id=p.learner_id and active.file_key=p.file_key
        and active.current_grant and active.starts_at<=now() and (active.stops_at is null or active.stops_at>now()))
    order by p.learner_id,p.file_key,p.stops_at desc,p.lesson_id
  )
  select q.learner_id,nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email::text,q.lesson_id,q.title,
    c.id,c.title,q.url,q.file_key,q.stops_at,q.stop_reason
  from latest q join public.courses c on c.id=q.course_id join auth.users u on u.id=q.learner_id
  where u.email is not null and not exists (select from public.drive_sharing_removals done
    where done.learner_id=q.learner_id and done.recording_key=q.file_key and done.ended_at=q.stops_at);
$$;

-- Use the same eligibility predicate for new attendance and roster entries.
create function public.has_meet_session_access(course uuid, lesson uuid, learner uuid, session_date timestamptz, special boolean)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.course_enrolments e join public.profiles p on p.id=e.learner_id
    where e.course_id=course and e.learner_id=learner and e.revoked_at is null
      and (e.expires_at is null or e.expires_at>session_date) and p.deactivated_at is null
      and (not special or exists (select from public.special_lesson_access a
        where a.lesson_id=lesson and a.learner_id=learner and a.course_granted_at=e.granted_at
          and a.starts_at<=session_date and a.expires_at>session_date
          and (a.revoked_at is null or a.revoked_at>session_date)))
  );
$$;
revoke all on function public.has_meet_session_access(uuid,uuid,uuid,timestamptz,boolean) from public,anon,authenticated;

create or replace function public.set_meet_attendance(course uuid, lesson uuid, learner uuid, attended boolean, reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare session_date timestamptz; previous boolean; special boolean;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if attended is null or (reason is not null and char_length(btrim(reason)) not between 1 and 500) then
    raise exception 'Check attendance and reason' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  select session_starts_at,is_special into session_date,special
    from public.lessons where course_id=course and id=lesson and published and meet_url is not null for share;
  if not found or session_date>now() then raise exception 'A published session must have started' using errcode='22023'; end if;
  select a.present into previous from public.course_attendance a where a.learner_id=learner and a.lesson_id=lesson;
  if not found and not public.has_meet_session_access(course,lesson,learner,coalesce(session_date,now()),special) then
    raise exception 'The learner must have session access' using errcode='22023';
  end if;
  if previous is not null and previous<>attended and reason is null then raise exception 'A correction reason is required' using errcode='22023'; end if;
  insert into public.course_attendance(learner_id,course_id,lesson_id,marked_by,present,correction_reason)
    values (learner,course,lesson,auth.uid(),attended,btrim(reason))
    on conflict (learner_id,lesson_id) do update set marked_by=excluded.marked_by,marked_at=now(),
      present=excluded.present,correction_reason=excluded.correction_reason
    where course_attendance.present is distinct from excluded.present or course_attendance.marked_at<session_date;
end;
$$;

create or replace function public.course_attendance_roster(course uuid, lesson uuid)
returns table(learner_id uuid,present boolean,marked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with candidates as (
    select e.learner_id from public.course_enrolments e where e.course_id=course
    union
    select a.learner_id from public.course_attendance a where a.course_id=course and a.lesson_id=lesson
  )
  select e.learner_id,a.present,a.marked_at from candidates e
  join public.lessons l on l.course_id=course and l.id=lesson and l.meet_url is not null
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and (a.learner_id is not null or (l.published
    and public.has_meet_session_access(course,lesson,e.learner_id,coalesce(l.session_starts_at,now()),l.is_special)));
$$;

-- Expose the configured term and the current learner's course cap with the
-- paywall metadata. The locked lesson contents remain protected by the same gate.
drop function public.learner_lesson_outline(uuid);
create function public.learner_lesson_outline(course uuid)
returns table(id uuid,title text,module_title text,"position" integer,session_starts_at timestamptz,
  is_special boolean,locked boolean,special_price_paise integer,opens_at timestamptz,expires_at timestamptz,
  special_access_days integer,course_expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id,l.title,case when gate.can_open then l.module_title end,l.position,
    case when gate.can_open then l.session_starts_at end,l.is_special,not gate.can_open,l.special_price_paise,
    case when gate.can_open then entitlement.starts_at end,
    case when gate.can_open and l.is_special then least(entitlement.expires_at,e.expires_at) end,
    case when l.is_special then l.special_access_days end,e.expires_at
  from public.lessons l join public.course_enrolments e on e.course_id=l.course_id and e.learner_id=auth.uid()
  left join lateral (
    select a.starts_at,a.expires_at from public.special_lesson_access a where a.lesson_id=l.id and a.learner_id=e.learner_id
      and a.course_granted_at=e.granted_at and a.revoked_at is null and a.expires_at>now()
    order by a.expires_at desc limit 1
  ) entitlement on l.is_special
  cross join lateral (select not l.is_special or entitlement.expires_at is not null as can_open) gate
  where l.course_id=course and l.published and l.archived_at is null and public.has_course_access(course)
  order by l.position,l.id;
$$;
revoke all on function public.learner_lesson_outline(uuid) from public,anon,authenticated;
grant execute on function public.learner_lesson_outline(uuid) to authenticated;
