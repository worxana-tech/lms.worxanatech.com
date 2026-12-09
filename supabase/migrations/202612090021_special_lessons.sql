alter table public.lessons add column is_special boolean not null default false,
  add column special_price_paise integer check (special_price_paise between 100 and 100000000),
  add column special_access_days integer not null default 30 check (special_access_days between 1 and 3650);
grant select(is_special,special_price_paise,special_access_days), insert(is_special), update(is_special) on public.lessons to authenticated;

alter table public.course_orders add column lesson_id uuid,
  add constraint checkout_lesson_in_course foreign key(course_id,lesson_id) references public.lessons(course_id,id);
drop index public.one_open_course_order;
create unique index one_open_course_order on public.course_orders(learner_id,course_id)
  where lesson_id is null and status in ('pending','paid');
create unique index one_open_lesson_order on public.course_orders(learner_id,lesson_id)
  where lesson_id is not null and status in ('pending','paid');

create table public.special_lesson_access (
  order_id uuid primary key references public.course_orders(id),
  learner_id uuid not null references public.profiles(id),
  course_id uuid not null,
  lesson_id uuid not null,
  course_granted_at timestamptz not null,
  starts_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>starts_at),
  revoked_at timestamptz,
  foreign key (course_id,lesson_id) references public.lessons(course_id,id)
);
alter table public.special_lesson_access enable row level security;
revoke all on public.special_lesson_access from public, anon, authenticated;
grant select on public.special_lesson_access to authenticated;
create policy read_special_access on public.special_lesson_access for select to authenticated using (
  (select public.is_active_account()) and (learner_id=(select auth.uid()) or (select public.is_super_admin())));
create index special_lesson_access_lookup on public.special_lesson_access(lesson_id,learner_id,expires_at desc)
  where revoked_at is null;

create function public.set_special_lesson_commerce(course uuid, lesson uuid, price integer, access_days integer, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare old_values public.lessons%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if price is null or access_days is null or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Enter a lesson price, access period and reason' using errcode='22023';
  end if;
  select * into old_values from public.lessons where course_id=course and id=lesson and is_special for update;
  if not found then raise exception 'Special lesson not found' using errcode='P0002'; end if;
  if (old_values.special_price_paise,old_values.special_access_days) is not distinct from (price,access_days) then return; end if;
  update public.lessons set special_price_paise=price,special_access_days=access_days where id=lesson;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),lesson,'special_lesson_settings','UPDATE',jsonb_build_object('course',course,'reason',btrim(reason),
    'before',jsonb_build_object('price_paise',old_values.special_price_paise,'access_days',old_values.special_access_days),
    'after',jsonb_build_object('price_paise',price,'access_days',access_days)));
end;
$$;

create function public.guard_special_lesson() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_special and not new.is_special and exists (select from public.course_orders where lesson_id=old.id) then
    raise exception 'Archive a special lesson that already has an order' using errcode='22023';
  end if;
  return new;
end;
$$;
create trigger guard_special_lesson before update of is_special on public.lessons for each row execute function public.guard_special_lesson();

create function public.has_lesson_access(course uuid, lesson uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_course_access(course) and exists (
    select from public.lessons l where l.id=lesson and l.course_id=course and l.published and l.archived_at is null
      and (not l.is_special or exists (
        select from public.special_lesson_access a
        join public.course_enrolments e on e.course_id=a.course_id and e.learner_id=a.learner_id
        where a.lesson_id=l.id and a.learner_id=auth.uid() and a.revoked_at is null
          and a.course_granted_at=e.granted_at and a.expires_at>now()
      )));
$$;

create function public.can_read_own_lesson_activity(lesson uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.lessons l where l.id=lesson
    and (not l.is_special or public.has_lesson_access(l.course_id,l.id)));
$$;

create function public.learner_lesson_outline(course uuid)
returns table(id uuid,title text,module_title text,"position" integer,session_starts_at timestamptz,
  is_special boolean,locked boolean,special_price_paise integer,opens_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id,l.title,case when gate.can_open then l.module_title end,l.position,
    case when gate.can_open then l.session_starts_at end,l.is_special,not gate.can_open,l.special_price_paise,
    case when gate.can_open then entitlement.starts_at end,
    case when gate.can_open and l.is_special then least(entitlement.expires_at,e.expires_at) end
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
revoke all on function public.guard_special_lesson(),public.set_special_lesson_commerce(uuid,uuid,integer,integer,text),
  public.has_lesson_access(uuid,uuid),public.can_read_own_lesson_activity(uuid),public.learner_lesson_outline(uuid)
  from public, anon, authenticated;
grant execute on function public.set_special_lesson_commerce(uuid,uuid,integer,integer,text),public.has_lesson_access(uuid,uuid),
  public.can_read_own_lesson_activity(uuid),public.learner_lesson_outline(uuid) to authenticated;

alter policy learner_read_lessons on public.lessons using (published and public.has_lesson_access(course_id,id));
alter policy own_progress on public.lesson_progress
  using (learner_id=(select auth.uid()) and public.can_read_own_lesson_activity(lesson_id));
alter policy learner_attendance on public.course_attendance
  using (learner_id=(select auth.uid()) and public.can_read_own_lesson_activity(lesson_id));

-- Avoid signing special handout URLs that could outlive the learner's entitlement.
alter policy course_handout_access on storage.objects using (bucket_id='course-handouts' and (
  (select public.is_course_staff()) or exists (select 1 from public.lessons l where l.published and l.has_handout
    and public.has_lesson_access(l.course_id,l.id)
    and (not l.is_special or storage.allow_only_operation('object.get_authenticated'))
    and storage.objects.name=l.course_id::text || '/' || l.id::text || '/' || coalesce(l.handout_version::text,'handout') || '.pdf')
));

create or replace function public.public_course_outline(course uuid)
returns table(title text, module_title text, "position" integer)
language sql stable security definer set search_path = '' as $$
  select l.title,l.module_title,l.position from public.lessons l join public.courses c on c.id=l.course_id
  where l.course_id=course and l.published and not l.is_special and c.status='published' order by l.position,l.id;
$$;

create or replace function public.read_lesson_recording(course uuid, lesson uuid) returns text
language sql stable security definer set search_path = '' as $$
  select l.drive_url from public.lessons l join public.courses c on c.id=l.course_id
  where l.course_id=course and l.id=lesson and public.has_lesson_access(course,lesson)
    and ((not l.is_special and c.price_paise is null) or l.drive_restricted);
$$;

create or replace function public.record_lesson_progress(course uuid, lesson uuid, complete boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare session_date timestamptz;
begin
  perform public.lock_course_account(course,auth.uid());
  if not public.has_lesson_access(course,lesson) then raise exception 'Lesson access required' using errcode='42501'; end if;
  select session_starts_at into session_date from public.lessons where course_id=course and id=lesson and published for share;
  if not found then raise exception 'Lesson access required' using errcode='42501'; end if;
  if complete and session_date>now() then raise exception 'The session has not started' using errcode='22023'; end if;
  insert into public.lesson_progress(learner_id,course_id,lesson_id,completed_at)
    values (auth.uid(),course,lesson,case when complete then now() end)
  on conflict (learner_id,lesson_id) do update set viewed_at=now(),completed_at=case
    when session_date is not null and lesson_progress.completed_at<session_date and excluded.completed_at is not null
      then excluded.completed_at else coalesce(lesson_progress.completed_at,excluded.completed_at) end;
end;
$$;

create or replace function public.set_meet_attendance(course uuid, lesson uuid, learner uuid, attended boolean, reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare session_date timestamptz; previous boolean; special boolean;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if attended is null or (reason is not null and char_length(btrim(reason)) not between 1 and 500) then
    raise exception 'Check attendance and reason' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  select session_starts_at,is_special into session_date,special from public.lessons where course_id=course and id=lesson and published and meet_url is not null for share;
  if not found or session_date>now() then raise exception 'A published session must have started' using errcode='22023'; end if;
  perform 1 from public.course_enrolments e join public.profiles p on p.id=e.learner_id where e.course_id=course and e.learner_id=learner
    and e.revoked_at is null and (e.expires_at is null or e.expires_at>coalesce(session_date,now()))
    and p.deactivated_at is null and (not special or exists (
      select from public.special_lesson_access a where a.lesson_id=lesson and a.learner_id=learner
        and a.course_granted_at=e.granted_at and a.starts_at<=coalesce(session_date,now())
        and a.expires_at>coalesce(session_date,now()) and (a.revoked_at is null or a.revoked_at>coalesce(session_date,now()))));
  if not found and not exists (select 1 from public.course_attendance where learner_id=learner and lesson_id=lesson) then
    raise exception 'The learner must have session access' using errcode='22023';
  end if;
  select present into previous from public.course_attendance where learner_id=learner and lesson_id=lesson;
  if previous is not null and previous<>attended and reason is null then raise exception 'A correction reason is required' using errcode='22023'; end if;
  insert into public.course_attendance(learner_id,course_id,lesson_id,marked_by,present,correction_reason)
    values (learner,course,lesson,auth.uid(),attended,btrim(reason))
    on conflict (learner_id,lesson_id) do update set marked_by=excluded.marked_by,marked_at=now(),
      present=excluded.present,correction_reason=excluded.correction_reason
    where course_attendance.present is distinct from excluded.present or course_attendance.marked_at<session_date;
end;
$$;

create or replace function public.issue_course_certificate(course uuid, learner uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := coalesce(learner,auth.uid());
  certification uuid;
  rules public.courses%rowtype;
  total_lessons bigint; done_lessons bigint;
  total_sessions bigint; attended bigint;
  quiz_ever_published boolean;
begin
  if not public.is_active_account() or (learner is not null and not public.is_super_admin()) then
    raise exception 'Certificate access required' using errcode='42501';
  end if;
  perform public.lock_course_account(course,target);
  select id into certification from public.course_certificates where course_id=course and learner_id=target and revoked_at is null;
  if found then return certification; end if;
  select c.* into rules from public.courses c join public.course_enrolments e on e.course_id=c.id
    join public.profiles p on p.id=e.learner_id
    where c.id=course and c.status='published' and e.learner_id=target and e.revoked_at is null and (e.expires_at is null or e.expires_at>now())
      and p.deactivated_at is null for share of c,e,p;
  if not found then raise exception 'An active course enrolment is required' using errcode='22023'; end if;
  select count(*),count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at),
    count(l.meet_url),count(a.lesson_id) filter (where l.meet_url is not null and a.present
      and (l.session_starts_at is null or a.marked_at>=l.session_starts_at)) into total_lessons,done_lessons,total_sessions,attended
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=target
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=target where l.course_id=course and l.published and not l.is_special;
  select exists(select 1 from public.course_quizzes where course_id=course and first_published_at is not null) into quiz_ever_published;
  if (rules.certificate_lessons>0 and (total_lessons=0 or done_lessons*100<rules.certificate_lessons*total_lessons))
    or (rules.certificate_attendance>0 and (total_sessions=0 or attended*100<rules.certificate_attendance*total_sessions))
    or (rules.certificate_quiz='required' and not quiz_ever_published)
    or (rules.certificate_quiz<>'none' and quiz_ever_published and not exists (
      select 1 from public.quiz_attempts where course_id=course and learner_id=target and passed)) then
    raise exception 'Certificate requirements are incomplete' using errcode='22023';
  end if;

  insert into public.course_certificates(course_id,learner_id,learner_name,course_title)
    select rules.id,target,left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1),'Learner'),120),rules.title
    from auth.users u where u.id=target returning id into certification;
  return certification;
end;
$$;

create or replace function public.learner_course_overview()
returns table(course_id uuid, title text, granted_at timestamptz, total_lessons bigint, completed_lessons bigint,
  continue_lesson uuid, quiz_pending boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,c.title,e.granted_at,stats.total,stats.completed,coalesce(recent.lesson_id,first_lesson.id),
    coalesce(q.published and public.quiz_slots_used(c.id,e.learner_id,q.publication_version)<q.attempt_limit and not attempts.passed,false)
  from public.course_enrolments e join public.courses c on c.id=e.course_id
  left join public.course_quizzes q on q.course_id=c.id
  cross join lateral (
    select count(*) total,count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at) completed
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=e.learner_id
    where l.course_id=c.id and l.published and not l.is_special
  ) stats
  cross join lateral (
    select coalesce(bool_or(a.passed),false) passed from public.quiz_attempts a
    where a.course_id=c.id and a.learner_id=e.learner_id
  ) attempts
  left join lateral (
    select p.lesson_id from public.lesson_progress p join public.lessons l on l.id=p.lesson_id
    where p.course_id=c.id and p.learner_id=e.learner_id and l.published and not l.is_special order by p.viewed_at desc,p.lesson_id limit 1
  ) recent on true
  left join lateral (
    select l.id from public.lessons l where l.course_id=c.id and l.published and not l.is_special order by l.position,l.id limit 1
  ) first_lesson on true
  where public.is_active_account() and e.learner_id=auth.uid() and e.revoked_at is null
    and (e.expires_at is null or e.expires_at>now()) and c.status='published';
$$;
