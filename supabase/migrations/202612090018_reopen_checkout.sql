create or replace function public.start_course_order(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry public.course_orders%rowtype;
  price integer;
  tax integer;
  due_at timestamptz;
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles where id=actor and role='learner') then
    raise exception 'Active learner required' using errcode='42501';
  end if;
  perform public.lock_course_account(course,actor);
  if exists (select 1 from public.course_enrolments where learner_id=actor and course_id=course and revoked_at is null) then
    raise exception 'Already enrolled. Contact Worxana to renew access.' using errcode='22023';
  end if;
  select o.* into entry from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.status in ('pending','paid','approved') for update;
  if entry.status='approved' then
    raise exception 'Contact Worxana to restore this paid enrolment' using errcode='22023';
  end if;
  if entry.id is not null and (entry.status<>'pending' or entry.cancellation_requested_at is not null or entry.payment_due_at>now()) then
    return entry.id;
  end if;

  select price_paise,round(price_paise::numeric*tax_basis_points/10000)::integer into price,tax
    from public.courses where id=course and status='published' for share;
  if price is null then raise exception 'Course is not available for payment' using errcode='22023'; end if;
  if entry.id is not null then
    due_at := now()+interval '72 hours';
    update public.course_orders set payment_due_at=due_at where id=entry.id;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (actor,entry.id,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window reopened','previous_payment_due_at',entry.payment_due_at,'payment_due_at',due_at));
    return entry.id;
  end if;

  insert into public.course_orders(course_id,learner_id,amount_paise,tax_paise) values (course,actor,price+tax,tax) returning id into entry.id;
  return entry.id;
end;
$$;
