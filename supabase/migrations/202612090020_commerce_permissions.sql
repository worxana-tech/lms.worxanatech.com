-- Commercial choices are made through Super Admin functions, never content writes.
revoke insert (price_paise,free_enrolment,default_access_days),
  update (price_paise,free_enrolment,default_access_days) on public.courses from authenticated;

update public.courses set default_access_days=365 where default_access_days is null;
alter table public.courses alter column default_access_days set default 365, alter column default_access_days set not null,
  add column returning_price_kind text,
  add column returning_price_value integer,
  add constraint valid_returning_price check (
    (returning_price_kind is null and returning_price_value is null) or (returning_price_value is not null and
      (returning_price_kind='fixed' and returning_price_value between 0 and 100000000
        or returning_price_kind='percent' and returning_price_value between 1 and 10000)
      and returning_price_kind is not null)
  );

create table public.checkout_settings (
  singleton boolean primary key default true check (singleton),
  payment_window_hours integer not null default 72 check (payment_window_hours between 1 and 720)
);
insert into public.checkout_settings default values;
alter table public.checkout_settings enable row level security;
revoke all on public.checkout_settings from public, anon, authenticated;
grant select on public.checkout_settings to authenticated;
create policy super_admin_read_checkout_settings on public.checkout_settings for select to authenticated
  using ((select public.is_super_admin()));

create function public.set_payment_window(hours integer, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare previous integer;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if hours is null or hours not between 1 and 720 or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Enter a payment window and a reason' using errcode='22023';
  end if;
  select payment_window_hours into strict previous from public.checkout_settings where singleton for update;
  if previous=hours then return; end if;
  update public.checkout_settings set payment_window_hours=hours where singleton;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),'00000000-0000-4000-8000-000000000020','checkout_settings','UPDATE',
    jsonb_build_object('state','Payment window in hours','before',previous,'after',hours,'reason',btrim(reason)));
end;
$$;

create function public.set_course_commerce(course uuid, price integer, allow_free boolean, access_days integer,
  returning_kind text, returning_value integer, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare before_values public.courses%rowtype; after_values public.courses%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if access_days is null or allow_free is null or (allow_free and price is not null) or
    (price is null and returning_kind is not null) or (returning_kind='fixed' and returning_value>price) or
    reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Check course price, access period and reason' using errcode='22023';
  end if;
  select * into before_values from public.courses where id=course for update;
  if not found then raise exception 'Course not found' using errcode='P0002'; end if;
  if (before_values.price_paise,before_values.free_enrolment,before_values.default_access_days,
      before_values.returning_price_kind,before_values.returning_price_value)
    is not distinct from (price,allow_free,access_days,returning_kind,returning_value) then return; end if;
  update public.courses set price_paise=price,free_enrolment=allow_free,default_access_days=access_days,
    returning_price_kind=returning_kind,returning_price_value=returning_value,
    tax_basis_points=case when price is null then 0 else tax_basis_points end where id=course returning * into after_values;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),course,'course_settings','UPDATE',jsonb_build_object('reason',btrim(reason),
    'before',jsonb_build_object('price_paise',before_values.price_paise,'free_enrolment',before_values.free_enrolment,
      'access_days',before_values.default_access_days,'returning_kind',before_values.returning_price_kind,
      'returning_value',before_values.returning_price_value,'tax_basis_points',before_values.tax_basis_points),
    'after',jsonb_build_object('price_paise',after_values.price_paise,'free_enrolment',after_values.free_enrolment,
      'access_days',after_values.default_access_days,'returning_kind',after_values.returning_price_kind,
      'returning_value',after_values.returning_price_value,'tax_basis_points',after_values.tax_basis_points)));
end;
$$;
revoke all on function public.set_payment_window(integer,text),
  public.set_course_commerce(uuid,integer,boolean,integer,text,integer,text) from public, anon, authenticated;
grant execute on function public.set_payment_window(integer,text),
  public.set_course_commerce(uuid,integer,boolean,integer,text,integer,text) to authenticated;

create table public.course_access_history (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  learner_id uuid not null references public.profiles(id),
  source_order_id uuid references public.course_orders(id),
  granted_at timestamptz not null,
  expires_at timestamptz,
  revoked_at timestamptz
);
alter table public.course_access_history enable row level security;
revoke all on public.course_access_history from public, anon, authenticated;
grant select on public.course_access_history to authenticated;
create policy read_course_access_history on public.course_access_history for select to authenticated using (
  (select public.is_active_account()) and (learner_id=(select auth.uid()) or (select public.is_super_admin())));
create index course_access_history_by_learner on public.course_access_history(learner_id,course_id,granted_at desc);

create function public.record_course_access_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' then
    if (new.granted_at,new.source_order_id,new.revoked_at) is not distinct from
       (old.granted_at,old.source_order_id,old.revoked_at) then return new; end if;
    if new.granted_at is distinct from old.granted_at or new.source_order_id is distinct from old.source_order_id then
      insert into public.course_access_history(course_id,learner_id,source_order_id,granted_at,expires_at,revoked_at)
      values (old.course_id,old.learner_id,old.source_order_id,old.granted_at,old.expires_at,old.revoked_at);
    end if;
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),new.learner_id,'course_enrolments',tg_op,jsonb_build_object('course',new.course_id,
    'before',case when tg_op='UPDATE' then case when old.revoked_at is null then 'Granted' else 'Revoked' end end,
    'after',case when new.revoked_at is null then 'Granted' else 'Revoked' end,
    'previous_expiry',case when tg_op='UPDATE' then old.expires_at end,'expires_at',new.expires_at,
    'source_order',new.source_order_id,'reason',coalesce(new.revoke_reason,new.grant_reason)));
  return new;
end;
$$;
revoke all on function public.record_course_access_change() from public, anon, authenticated;
drop trigger audit_enrolment on public.course_enrolments;
create trigger audit_enrolment after insert or update of granted_at,source_order_id,revoked_at on public.course_enrolments
  for each row execute function public.record_course_access_change();

create or replace function public.grant_course_access(course uuid, learner_email text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid; existing public.course_enrolments%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  select p.id into target from public.profiles p join auth.users u on u.id=p.id
    where u.email=lower(btrim(learner_email)) and u.email_confirmed_at is not null and p.role='learner' and p.deactivated_at is null;
  if target is null then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  perform public.lock_course_account(course,target);
  perform 1 from public.profiles where id=target and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  perform 1 from public.courses where id=course and status='published' for share;
  if not found then raise exception 'Publish the course first' using errcode='22023'; end if;
  select * into existing from public.course_enrolments where learner_id=target and course_id=course for update;
  if found and existing.revoked_at is null and (existing.expires_at is null or existing.expires_at>now()) then return; end if;
  if existing.source_order_id is not null and existing.revoked_at is not null
    and (existing.expires_at is null or existing.expires_at>now())
    and exists (select from public.course_orders o where o.id=existing.source_order_id and o.status='approved') then
    -- Preserve payment linkage and the existing dates when undoing a revocation.
    update public.course_enrolments set revoked_at=null, revoked_by=null, revoke_reason=null, grant_reason=btrim(reason)
      where course_id=course and learner_id=target;
  else
    insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason)
      values (course,target,auth.uid(),btrim(reason))
    on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=excluded.granted_at,
      grant_reason=excluded.grant_reason,source_order_id=null,revoked_at=null,revoked_by=null,revoke_reason=null,expires_at=excluded.expires_at;
  end if;
end;
$$;

create or replace function public.revoke_course_access(course uuid, learner uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  update public.course_enrolments set revoked_at=now(),revoked_by=auth.uid(),revoke_reason=btrim(reason)
    where course_id=course and learner_id=learner and revoked_at is null;
end;
$$;

create or replace function public.set_enrolment_expiry(course uuid, learner uuid, expiry timestamptz, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare previous timestamptz;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  select expires_at into previous from public.course_enrolments where course_id=course and learner_id=learner and revoked_at is null for update;
  if not found then raise exception 'Active enrolment not found' using errcode='P0002'; end if;
  if previous is not distinct from expiry then return; end if;
  update public.course_enrolments set expires_at=expiry where course_id=course and learner_id=learner;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),learner,'course_enrolments','UPDATE',jsonb_build_object('course',course,'before',previous,'after',expiry,'reason',btrim(reason)));
end;
$$;

create or replace function public.staff_restorable_courses(learner uuid) returns table(course_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.course_id from public.course_enrolments e join public.course_orders o on o.id=e.source_order_id
  join public.courses c on c.id=e.course_id where public.is_super_admin() and e.learner_id=learner
    and e.revoked_at is not null and (e.expires_at is null or e.expires_at>now()) and o.status='approved' and c.status='published';
$$;

create or replace function public.staff_restore_paid_access(course uuid, learner uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare email text;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  perform public.lock_course_account(course,learner);
  if not exists (select from public.staff_restorable_courses(learner) r where r.course_id=course) then
    raise exception 'No paid access to restore' using errcode='22023';
  end if;
  select u.email into email from auth.users u where u.id=learner;
  perform public.grant_course_access(course,email,reason);
end;
$$;
