-- A quote describes a sale. The bank may have received a previously quoted amount.
alter table public.course_orders
  add column received_paise integer check (received_paise is null or (received_paise > 0 and paid_at is not null)),
  drop constraint course_orders_check,
  add constraint valid_order_refund check (refunded_paise between 0 and coalesce(received_paise,amount_paise));

create or replace function public.record_dated_bank_event(order_reference uuid, kind text, amount integer, bank_reference text, reason text, bank_date date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  entry public.course_orders%rowtype;
  previous public.bank_payment_events%rowtype;
  replacement uuid;
  actor uuid := auth.uid();
  normalized text := upper(btrim(bank_reference));
  received integer;
  late_payment boolean;
  can_reinstate boolean;
  full_refund boolean;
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
    late_payment := entry.status='cancelled' and exists (
      select from public.staff_audit_log a where a.resource='course_orders' and a.subject_id=entry.id
        and a.changes->>'state' in ('Payment window lapsed, order re-priced','Unpaid quote closed after earlier payment')
        and a.changes->>'reason'=entry.close_reason
    );
    if entry.paid_at is not null
      or not (entry.status='pending' or late_payment or (entry.status='approved' and entry.amount_paise=0)) then
      raise exception 'Payment cannot be recorded at this order stage' using errcode='22023';
    end if;
    if amount<>entry.amount_paise and not exists (
      select from public.staff_audit_log a where a.resource='course_orders' and a.subject_id=entry.id
        and a.changes->>'state'='Coupon applied to unpaid order'
        and a.changes->'before'->'amount_paise'=to_jsonb(amount)
    ) then
      raise exception 'Payment must match the current or an earlier order total' using errcode='22023';
    end if;

    if late_payment then
      -- Keep a later paid purchase intact. The extra credit belongs on the original
      -- order, where staff can refund it without issuing access twice.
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

    update public.course_orders set received_paise=amount,paid_at=now(),
      status=case when entry.status='pending' or can_reinstate then 'paid' else entry.status end,
      closed_at=case when can_reinstate then null else entry.closed_at end,
      close_reason=case when can_reinstate then null else entry.close_reason end,
      -- Keep the quoted discount and code for history. The old reservation was released.
      coupon_id=case when can_reinstate then null else entry.coupon_id end
      where id=entry.id;

    if amount<>entry.amount_paise then
      insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
      values (actor,entry.id,'course_orders','UPDATE',jsonb_build_object('state','Payment matched an earlier total',
        'received_paise',amount,'order_total_paise',entry.amount_paise,'reason',btrim(reason)));
    end if;
  else
    received := coalesce(entry.received_paise,entry.amount_paise);
    if (entry.status not in ('paid','approved') and not (entry.status='cancelled' and entry.received_paise is not null))
      or amount>received-entry.refunded_paise
      or exists (select from public.bank_payment_events where order_id=entry.id and bank_payment_events.kind='payment' and occurred_on>bank_date) then
      raise exception 'Invalid refund amount, date or order stage' using errcode='22023';
    end if;
    full_refund := entry.refunded_paise+amount=received and entry.amount_paise>0;
    update public.course_orders set refunded_paise=entry.refunded_paise+amount,
      status=case when full_refund then 'refunded' else entry.status end where id=entry.id;
    if full_refund then
      perform public.reverse_refunded_entitlement(entry.id,actor,now());
    end if;
  end if;
  insert into public.bank_payment_events(order_id,kind,amount_paise,reference,recorded_by,reason,occurred_on)
    values (entry.id,kind,amount,normalized,actor,btrim(reason),bank_date);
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
  if entry.status<>'paid' then raise exception 'A verified payment is required' using errcode='22023'; end if;
  if entry.received_paise<>entry.amount_paise and entry.received_paise-entry.refunded_paise<>entry.amount_paise then
    raise exception 'Reconcile the verified amount before approving access' using errcode='22023';
  end if;
  perform public.fulfil_course_order(entry,auth.uid(),'Verified bank payment ' || entry.id::text);
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;

create or replace function public.guard_special_lesson() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_special and not new.is_special and exists (select from public.course_orders where lesson_id=old.id) then
    raise exception 'Archive a special lesson that already has an order' using errcode='22023';
  end if;
  if not old.is_special and new.is_special and (
    exists (select from public.lesson_progress where lesson_id=old.id)
    or exists (select from public.course_attendance where lesson_id=old.id)
  ) then
    raise exception 'Create a new special lesson instead' using errcode='22023';
  end if;
  return new;
end;
$$;
