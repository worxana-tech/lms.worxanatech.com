-- Preserve quoted terms within a payment window and refresh stale unpaid quotes when they lapse.
alter table public.course_orders add column quote_terms jsonb;

create function public.checkout_coupon(code text, course uuid, lesson uuid, actor uuid, excluded_order uuid)
returns public.checkout_coupons language plpgsql set search_path = '' as $$
declare voucher public.checkout_coupons%rowtype; uses integer; learner_uses integer;
begin
  select * into voucher from public.checkout_coupons c where c.code=checkout_coupon.code for update;
  if not found or not voucher.enabled then raise exception 'This coupon is not available' using errcode='22023'; end if;
  if voucher.learner_id is not null and voucher.learner_id<>actor then raise exception 'This coupon belongs to another learner' using errcode='22023'; end if;
  if voucher.valid_from>clock_timestamp() then raise exception 'This coupon cannot be used yet' using errcode='22023'; end if;
  if voucher.valid_to<=clock_timestamp() then raise exception 'This coupon has expired' using errcode='22023'; end if;
  if not (voucher.scope='all' or (lesson is null and voucher.scope='courses' and course=any(voucher.course_ids))
    or (lesson is not null and voucher.scope='lessons' and lesson=any(voucher.lesson_ids))) then
    raise exception 'This coupon does not apply to this purchase' using errcode='22023';
  end if;
  select count(*),count(*) filter (where o.learner_id=actor) into uses,learner_uses from public.course_orders o
    where o.coupon_id=voucher.id and o.status not in ('cancelled','failed') and o.id is distinct from excluded_order;
  if uses>=voucher.total_limit or learner_uses>=voucher.learner_limit then
    raise exception 'This coupon has reached its usage limit' using errcode='22023';
  end if;
  return voucher;
end;
$$;

create function public.checkout_coupon_discount(base integer, voucher public.checkout_coupons) returns integer
language sql immutable set search_path = '' as $$
  select coalesce(least(base,case when voucher.discount_kind='percent'
    then round(base::numeric*voucher.discount_value/10000)::integer else voucher.discount_value end),0)
  where voucher.id is not null
$$;
revoke all on function public.checkout_coupon(text,uuid,uuid,uuid,uuid),
  public.checkout_coupon_discount(integer,public.checkout_coupons) from public, anon, authenticated;

create or replace function public.start_checkout(course uuid, lesson uuid default null, code text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  normalized text := nullif(upper(btrim(code)),'');
  entry public.course_orders%rowtype;
  saved public.course_orders%rowtype;
  product public.courses%rowtype;
  unit public.lessons%rowtype;
  current_access public.course_enrolments%rowtype;
  voucher public.checkout_coupons%rowtype;
  replaces uuid;
  due_at timestamptz;
  base integer;
  discount integer := 0;
  tax integer;
  tax_rate integer;
  payable integer;
  caption text;
  terms jsonb;
  expired boolean;
  lapsed boolean;
  invalid_voucher boolean := false;
  reprice_reason constant text := 'Payment window lapsed, order re-priced';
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

  tax_rate := product.tax_basis_points;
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
    terms := jsonb_build_object('price_paise',base,'tax_basis_points',tax_rate);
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
    terms := jsonb_build_object('price_paise',product.price_paise,'tax_basis_points',tax_rate,
      'returning_kind',case when expired then product.returning_price_kind end,
      'returning_value',case when expired then product.returning_price_value end);
  end if;

  select o.* into entry from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.lesson_id is not distinct from lesson and o.status in ('pending','paid') for update;
  if entry.status='paid' or entry.cancellation_requested_at is not null then
    if normalized is not null and normalized is distinct from entry.coupon_code then
      raise exception 'Coupons can only be changed on open, unpaid orders' using errcode='22023';
    end if;
    return entry.id;
  end if;
  lapsed := entry.payment_due_at<=now();
  if entry.id is not null and not lapsed and (normalized is null or normalized=entry.coupon_code) then return entry.id; end if;

  -- Lock both coupons in the same order when a reservation might move between them.
  perform 1 from public.checkout_coupons c where c.id=entry.coupon_id or c.code=normalized order by c.id for update;
  if lapsed and entry.coupon_id is not null then
    begin
      voucher := public.checkout_coupon(entry.coupon_code,course,lesson,actor,entry.id);
      invalid_voucher := voucher.id is distinct from entry.coupon_id;
    exception when sqlstate '22023' then
      invalid_voucher := true;
    end;
    discount := coalesce(public.checkout_coupon_discount(base,voucher),0);
  end if;

  if lapsed and (invalid_voucher or (entry.quote_terms is not null and entry.quote_terms is distinct from terms)
    or coalesce(entry.subtotal_paise,entry.amount_paise+entry.discount_paise-entry.tax_paise) is distinct from base
    or entry.discount_paise is distinct from discount
    or entry.tax_paise is distinct from round((base-discount)::numeric*tax_rate/10000)::integer) then
    replaces := entry.id;
    update public.course_orders set status='cancelled',closed_at=now(),close_reason=reprice_reason where id=replaces;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,replaces,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window lapsed, order re-priced','before','pending','after','cancelled',
        'amount_paise',entry.amount_paise,'reason',reprice_reason));
    entry := null;
  end if;

  if entry.id is not null and not lapsed then
    base := coalesce(entry.subtotal_paise,entry.amount_paise+entry.discount_paise-entry.tax_paise);
    if entry.quote_terms is null and entry.tax_paise<>round((base-entry.discount_paise)::numeric*tax_rate/10000)::integer then
      raise exception 'This order needs a fresh quote before a coupon can be applied' using errcode='22023';
    end if;
    tax_rate := coalesce((entry.quote_terms->>'tax_basis_points')::integer,tax_rate);
    terms := entry.quote_terms;
  end if;
  if base is null then raise exception 'This purchase is not available yet' using errcode='22023'; end if;
  select now()+make_interval(hours=>s.payment_window_hours) into strict due_at from public.checkout_settings s where s.singleton;
  if entry.id is not null and lapsed then
    update public.course_orders set payment_due_at=due_at where id=entry.id;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.id,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window reopened','previous_payment_due_at',entry.payment_due_at,'payment_due_at',due_at));
    if normalized is null or normalized=entry.coupon_code then return entry.id; end if;
  end if;

  voucher := null;
  if normalized is not null then voucher := public.checkout_coupon(normalized,course,lesson,actor,entry.id); end if;
  discount := coalesce(public.checkout_coupon_discount(base,voucher),0);
  tax := round((base-discount)::numeric*tax_rate/10000)::integer;
  payable := base-discount+tax;

  if entry.id is null then
    insert into public.course_orders(course_id,lesson_id,learner_id,item_title,subtotal_paise,discount_paise,tax_paise,amount_paise,
      coupon_id,coupon_code,payment_due_at,status,approved_at,quote_terms)
    values (course,lesson,actor,caption,base,discount,tax,payable,voucher.id,voucher.code,due_at,
      case when payable=0 then 'approved' else 'pending' end,case when payable=0 then now() end,terms)
    returning * into saved;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,saved.id,'course_orders','INSERT',
      jsonb_build_object('state',case when payable=0 then 'Access approved without payment' else 'Order opened' end,
        'course',course,'lesson',lesson,'subtotal_paise',base,'discount_paise',discount,'tax_paise',tax,'amount_paise',payable,
        'payment_due_at',due_at,'replaces_order',replaces));
  else
    update public.course_orders set subtotal_paise=base,discount_paise=discount,tax_paise=tax,amount_paise=payable,
      coupon_id=voucher.id,coupon_code=voucher.code,status=case when payable=0 then 'approved' else 'pending' end,
      approved_at=case when payable=0 then now() end where id=entry.id returning * into saved;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,saved.id,'course_orders','UPDATE',
      jsonb_build_object('state','Coupon applied to unpaid order',
        'before',jsonb_build_object('coupon_code',entry.coupon_code,'discount_paise',entry.discount_paise,'tax_paise',entry.tax_paise,'amount_paise',entry.amount_paise),
        'after',jsonb_build_object('coupon_code',saved.coupon_code,'discount_paise',saved.discount_paise,'tax_paise',saved.tax_paise,'amount_paise',saved.amount_paise)));
    if entry.coupon_id is not null and entry.coupon_id is distinct from voucher.id then
      insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.coupon_id,'checkout_coupons','UPDATE',
        jsonb_build_object('state','Coupon use released','code',entry.coupon_code,'order',entry.id,'reason','Coupon replaced on unpaid order'));
    end if;
  end if;
  if voucher.id is not null and voucher.id is distinct from entry.coupon_id then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,voucher.id,'checkout_coupons','UPDATE',
      jsonb_build_object('state','Coupon redeemed','code',voucher.code,'order',saved.id,'discount_paise',discount));
  end if;
  if payable=0 then perform public.fulfil_course_order(saved,actor,coalesce('Coupon ' || voucher.code,'Returning learner price')); end if;
  return saved.id;
end;
$$;

create function public.apply_order_coupon(order_reference uuid, code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype; actor uuid := auth.uid();
begin
  select * into entry from public.course_orders where id=order_reference and learner_id=actor;
  if not found or not public.is_active_account() then raise exception 'Order access required' using errcode='42501'; end if;
  perform public.lock_course_account(entry.course_id,actor);
  select * into entry from public.course_orders where id=order_reference for update;
  if entry.status='approved' and entry.amount_paise=0 and entry.coupon_code=upper(btrim(code)) then return entry.id; end if;
  if entry.status<>'pending' or entry.cancellation_requested_at is not null or entry.payment_due_at<=now() then
    raise exception 'Coupons can only be changed on open, unpaid orders' using errcode='22023';
  end if;
  if nullif(btrim(code),'') is null then raise exception 'Enter a valid coupon code' using errcode='22023'; end if;
  return public.start_checkout(entry.course_id,entry.lesson_id,code);
end;
$$;
revoke all on function public.apply_order_coupon(uuid,text) from public,anon,authenticated;
grant execute on function public.apply_order_coupon(uuid,text) to authenticated;
