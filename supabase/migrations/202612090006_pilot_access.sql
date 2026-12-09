alter table public.profiles
  add column deactivated_at timestamptz,
  add column deactivation_reason text,
  add column require_live_session boolean not null default false;

create function public.is_active_account() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id=auth.uid() and p.deactivated_at is null and (
    not p.require_live_session or exists (
      select 1 from auth.sessions s where s.user_id=p.id and s.id=nullif(auth.jwt()->>'session_id','')::uuid
    )
  ));
$$;
revoke all on function public.is_active_account() from public, anon, authenticated;
grant execute on function public.is_active_account() to authenticated;

create or replace function public.is_course_staff() returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin','super_admin') and (select public.is_active_account()));
$$;

create or replace function public.is_super_admin() returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.profiles
    where id = (select auth.uid()) and role = 'super_admin' and (select public.is_active_account()));
$$;

create function public.set_account_active(target uuid, active boolean, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prior timestamptz;
  lms_ban constant timestamptz := '9999-12-31 00:00:00+00';
begin
  perform pg_advisory_xact_lock(271216005);
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  if target = auth.uid() or active is null or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Another account and a reason are required' using errcode = '22023';
  end if;
  select deactivated_at into prior from public.profiles where id = target for update;
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  if active = (prior is null) then return; end if;
  update public.profiles set require_live_session=true, deactivated_at = case when not active then now() end,
    deactivation_reason = btrim(reason) where id = target;
  if active then
    update auth.users set banned_until = null where id = target and banned_until = lms_ban;
  else
    update auth.users set banned_until = greatest(banned_until,lms_ban) where id = target;
    delete from auth.sessions where user_id = target;
  end if;
end;
$$;
revoke all on function public.set_account_active(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.set_account_active(uuid,boolean,text) to authenticated;

create function public.set_account_active_by_email(account_email text, active boolean, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  select p.id into target from public.profiles p join auth.users u on u.id=p.id where u.email=lower(btrim(account_email));
  if target is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform public.set_account_active(target,active,reason);
end;
$$;
revoke all on function public.set_account_active_by_email(text,boolean,text) from public, anon, authenticated;
grant execute on function public.set_account_active_by_email(text,boolean,text) to authenticated;

-- Staff operate across the courses they already manage. Finance remains Super Admin only.
create function public.staff_people(ids uuid[]) returns table (id uuid, full_name text, email text, deactivated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id,left(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),120),u.email::text,p.deactivated_at
  from public.profiles p join auth.users u on u.id = p.id
  where public.is_course_staff() and (p.role = 'learner' or public.is_super_admin())
    and p.id = any(ids) and cardinality(ids) <= 500;
$$;

create function public.list_learners(search text, page_offset integer, course uuid default null)
returns table (id uuid, full_name text, email text, deactivated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id,left(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),120),u.email::text,p.deactivated_at
  from public.profiles p join auth.users u on u.id = p.id
  where public.is_course_staff() and p.role = 'learner' and (
    strpos(lower(coalesce(u.email,'')), lower(left(coalesce(search,''),254))) > 0 or
    strpos(lower(coalesce(u.raw_user_meta_data->>'full_name','')),lower(left(coalesce(search,''),254))) > 0
  ) and (course is null or exists (select 1 from public.course_enrolments e where e.course_id=course and e.learner_id=p.id))
  order by u.email,p.id limit 26 offset greatest(page_offset,0);
$$;
revoke all on function public.staff_people(uuid[]), public.list_learners(text,integer,uuid) from public, anon, authenticated;
grant execute on function public.staff_people(uuid[]), public.list_learners(text,integer,uuid) to authenticated;

do $$
declare relation text;
begin
  foreach relation in array array['course_enrolments','lesson_progress','quiz_attempts','course_certificates','course_attendance'] loop
    execute format('create policy staff_read_learning_records on public.%I for select to authenticated using ((select public.is_course_staff()))', relation);
  end loop;
  foreach relation in array array['course_enrolments','lessons','lesson_progress','course_quizzes','quiz_questions','quiz_attempts','course_certificates','course_attendance','course_orders','bank_payment_events','staff_audit_log'] loop
    execute format('create policy active_accounts_only on public.%I as restrictive for all to authenticated using ((select public.is_active_account())) with check ((select public.is_active_account()))', relation);
  end loop;
end;
$$;

alter table public.course_enrolments add column revoked_at timestamptz,
  add column revoked_by uuid references public.profiles(id), add column revoke_reason text;
grant select (granted_at,revoked_at) on public.course_enrolments to authenticated;
create index course_enrolment_roster on public.course_enrolments(course_id,learner_id);

create function public.protect_paid_course_access() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.price_paise is not null and new.price_paise is null and auth.uid() is not null and not public.is_super_admin() then
    raise exception 'Only Super Admin can remove a paid course price' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_paid_course_access() from public, anon, authenticated;
create trigger protect_paid_course_access before update of price_paise on public.courses
  for each row execute function public.protect_paid_course_access();

create function public.has_course_access(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_account() and exists (
    select 1 from public.course_enrolments e join public.courses c on c.id = e.course_id
    where e.learner_id = auth.uid() and e.course_id = course and e.revoked_at is null and c.status = 'published'
  );
$$;
revoke all on function public.has_course_access(uuid) from public, anon, authenticated;
grant execute on function public.has_course_access(uuid) to authenticated;

alter policy learner_read_lessons on public.lessons using (published and public.has_course_access(course_id));

create or replace function public.grant_course_access(course uuid, learner_email text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid; price integer;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode = '42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode = '22023';
  end if;
  select price_paise into price from public.courses where id = course and status = 'published' for share;
  if not found then raise exception 'Publish the course first' using errcode = '22023'; end if;
  if price is not null and not public.is_super_admin() then
    raise exception 'Super Admin approval required for a paid course' using errcode = '42501';
  end if;
  select p.id into target from public.profiles p join auth.users u on u.id = p.id
  where u.email = lower(btrim(learner_email)) and u.email_confirmed_at is not null and p.role = 'learner'
    and p.deactivated_at is null for share of p;
  if target is null then raise exception 'Active verified learner not found' using errcode = 'P0002'; end if;
  insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason)
  values (course,target,auth.uid(),btrim(reason))
  on conflict (learner_id,course_id) do update set granted_by = excluded.granted_by,
    granted_at = now(),grant_reason = excluded.grant_reason,revoked_at = null,revoked_by = null,revoke_reason = null
  where course_enrolments.revoked_at is not null;
end;
$$;

create function public.revoke_course_access(course uuid, learner uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode = '42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode = '22023';
  end if;
  update public.course_enrolments set revoked_at = now(),revoked_by = auth.uid(),revoke_reason = btrim(reason)
    where course_id = course and learner_id = learner and revoked_at is null;
end;
$$;
revoke all on function public.revoke_course_access(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.revoke_course_access(uuid,uuid,text) to authenticated;

create or replace function public.join_free_course(course uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = actor and p.role = 'learner' and p.deactivated_at is null and u.email_confirmed_at is not null)
  then raise exception 'Active verified learner required' using errcode = '42501'; end if;
  perform 1 from public.courses where id = course and status = 'published' and free_enrolment for share;
  if not found then raise exception 'Free enrolment is unavailable' using errcode = '22023'; end if;
  if exists (select 1 from public.course_enrolments where course_id=course and learner_id=actor and revoked_at is not null)
  then raise exception 'Contact staff to restore course access' using errcode = '42501'; end if;
  insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason)
    values (course,actor,actor,'Free self-enrolment') on conflict do nothing;
end;
$$;

create or replace function public.record_lesson_progress(course uuid, lesson uuid, complete boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_course_access(course) or not exists (
    select 1 from public.lessons where course_id = course and id = lesson and published
  ) then raise exception 'Lesson access required' using errcode = '42501'; end if;
  insert into public.lesson_progress (learner_id,course_id,lesson_id,completed_at)
    values (auth.uid(),course,lesson,case when complete then now() end)
    on conflict (learner_id,lesson_id) do update set viewed_at = now(),
      completed_at = coalesce(lesson_progress.completed_at,excluded.completed_at);
end;
$$;

create or replace function public.can_take_quiz(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_course_access(course) and exists (
    select 1 from public.course_quizzes where course_id = course and published
  );
$$;

create or replace function public.mark_meet_attendance(course uuid, lesson uuid, learner_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode = '42501'; end if;
  select e.learner_id into target from public.course_enrolments e
    join auth.users u on u.id = e.learner_id join public.profiles p on p.id = e.learner_id
    where e.course_id = course and u.email = lower(btrim(learner_email))
      and e.revoked_at is null and p.deactivated_at is null for share of e;
  if target is null or not exists (select 1 from public.lessons where course_id = course and id = lesson and meet_url is not null)
  then raise exception 'Enrolled learner and Google Meet lesson required' using errcode = '22023'; end if;
  insert into public.course_attendance (learner_id,course_id,lesson_id,marked_by)
    values (target,course,lesson,auth.uid()) on conflict do nothing;
end;
$$;

alter table public.courses add column certificate_lessons integer not null default 100 check (certificate_lessons between 0 and 100),
  add column certificate_quiz text not null default 'if_configured' check (certificate_quiz in ('none','if_configured','required')),
  add column certificate_attendance integer not null default 0 check (certificate_attendance between 0 and 100);
grant insert (certificate_lessons,certificate_quiz,certificate_attendance),
  update (certificate_lessons,certificate_quiz,certificate_attendance) on public.courses to authenticated;

drop function public.issue_course_certificate(uuid);
create function public.issue_course_certificate(course uuid, learner uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := coalesce(learner,auth.uid());
  certification uuid;
  rules public.courses%rowtype;
  total_lessons integer; done_lessons integer;
  total_sessions integer; attended integer;
begin
  if not public.is_active_account() or (learner is not null and not public.is_course_staff()) then
    raise exception 'Certificate access required' using errcode = '42501';
  end if;
  select id into certification from public.course_certificates where course_id = course and learner_id = target;
  if found then return certification; end if;
  select c.* into rules from public.courses c join public.course_enrolments e on e.course_id=c.id
    join public.profiles p on p.id=e.learner_id
    where c.id=course and c.status='published' and e.learner_id=target and e.revoked_at is null and p.deactivated_at is null
    for share of c,e,p;
  if not found then raise exception 'An active course enrolment is required' using errcode = '22023'; end if;
  select count(*),count(p.completed_at),count(l.meet_url),count(a.lesson_id) filter (where l.meet_url is not null)
    into total_lessons,done_lessons,total_sessions,attended
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=target
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=target where l.course_id=course and l.published;
  if (rules.certificate_lessons > 0 and (total_lessons=0 or done_lessons*100 < rules.certificate_lessons*total_lessons))
    or (rules.certificate_attendance > 0 and (total_sessions=0 or attended*100 < rules.certificate_attendance*total_sessions))
    or ((rules.certificate_quiz='required' or (rules.certificate_quiz='if_configured' and exists (
      select 1 from public.course_quizzes where course_id=course
    ))) and not exists (select 1 from public.quiz_attempts where course_id=course and learner_id=target and passed))
  then raise exception 'Certificate requirements are incomplete' using errcode = '22023'; end if;

  insert into public.course_certificates (course_id,learner_id,learner_name,course_title)
    select rules.id,target,left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1),'Learner'),120),rules.title
    from auth.users u where u.id=target
    on conflict (learner_id,course_id) do update set issued_at=course_certificates.issued_at returning id into certification;
  return certification;
end;
$$;
revoke all on function public.issue_course_certificate(uuid,uuid) from public, anon, authenticated;
grant execute on function public.issue_course_certificate(uuid,uuid) to authenticated;

create function public.audit_pilot_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'profiles' then
    if old.deactivated_at is not distinct from new.deactivated_at then return new; end if;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),new.id,'account_status',tg_op,jsonb_build_object('before',old.deactivated_at is null,
      'after',new.deactivated_at is null,'reason',new.deactivation_reason));
  elsif tg_table_name = 'course_enrolments' then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),new.learner_id,'course_enrolments',tg_op,jsonb_build_object('after',
      case when new.revoked_at is null then 'Granted' else 'Revoked' end, 'course',new.course_id,
      'reason',coalesce(new.revoke_reason,new.grant_reason)));
  elsif tg_table_name = 'bank_payment_events' then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (new.recorded_by,new.order_id,'bank_payment_events',tg_op,jsonb_build_object('after',new.kind,
      'amount_paise',new.amount_paise,'reference',new.reference,'reason',new.reason));
  elsif tg_table_name = 'course_orders' and old.status is distinct from new.status then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),new.id,'course_orders',tg_op,jsonb_build_object('before',old.status,'after',new.status));
  end if;
  return new;
end;
$$;
revoke all on function public.audit_pilot_change() from public, anon, authenticated;
alter table public.bank_payment_events add column reason text check (char_length(btrim(reason)) between 1 and 500);
create trigger audit_account_status after update of deactivated_at on public.profiles for each row execute function public.audit_pilot_change();
create trigger audit_enrolment after insert or update of revoked_at on public.course_enrolments for each row execute function public.audit_pilot_change();
create trigger audit_bank_event after insert on public.bank_payment_events for each row execute function public.audit_pilot_change();
create trigger audit_order_status after update of status on public.course_orders for each row execute function public.audit_pilot_change();
