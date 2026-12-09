alter table public.lessons add column archived_at timestamptz,
  add column drive_restricted boolean not null default false,
  add constraint archived_lesson_not_published check (archived_at is null or not published);

create function public.invalidate_drive_attestation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.drive_url is distinct from new.drive_url then new.drive_restricted := false; end if;
  return new;
end;
$$;
revoke all on function public.invalidate_drive_attestation() from public, anon, authenticated;
create trigger invalidate_drive_attestation before update of drive_url on public.lessons
  for each row execute function public.invalidate_drive_attestation();

create function public.confirm_restricted_drive(course uuid, lesson uuid, recording text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  update public.lessons set drive_restricted=true where course_id=course and id=lesson and drive_url=recording;
  if not found then raise exception 'The recording link changed' using errcode='22023'; end if;
end;
$$;
revoke all on function public.confirm_restricted_drive(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.confirm_restricted_drive(uuid,uuid,text) to authenticated;

create function public.save_lesson_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare snapshot jsonb;
begin
  if tg_op='UPDATE' and to_jsonb(old)=to_jsonb(new) then return new; end if;
  snapshot := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into public.lesson_revisions(lesson_id,course_id,actor_id,operation,content)
    values ((snapshot->>'id')::uuid,(snapshot->>'course_id')::uuid,auth.uid(),tg_op,snapshot);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.save_lesson_revision() from public, anon, authenticated;

create table public.lesson_revisions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null,
  course_id uuid not null references public.courses(id),
  actor_id uuid references public.profiles(id),
  operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
  recorded_at timestamptz not null default now(),
  content jsonb not null
);
create index lesson_revision_history on public.lesson_revisions(course_id,lesson_id,recorded_at desc,id);
alter table public.lesson_revisions enable row level security;
revoke all on public.lesson_revisions from public, anon, authenticated;
grant select on public.lesson_revisions to authenticated;
create policy staff_read_lesson_revisions on public.lesson_revisions for select to authenticated using ((select public.is_course_staff()));
insert into public.lesson_revisions(lesson_id,course_id,operation,content) select id,course_id,'INSERT',to_jsonb(l) from public.lessons l;
create trigger save_lesson_revision after insert or update or delete on public.lessons for each row execute function public.save_lesson_revision();

create function public.change_lesson_lifecycle(course uuid, lesson uuid, action text) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.lessons%rowtype;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  select * into entry from public.lessons where course_id=course and id=lesson for update;
  if not found then raise exception 'Lesson not found' using errcode='P0002'; end if;
  if action='archive' then
    update public.lessons set archived_at=now(),published=false where id=lesson and archived_at is null;
  elsif action='restore' then
    update public.lessons set archived_at=null where id=lesson and archived_at is not null;
  elsif action='delete' and not entry.published and entry.archived_at is null and not entry.has_handout
    and not exists (select 1 from public.lesson_revisions where lesson_id=lesson and content->'published'='true'::jsonb)
    and not exists (select 1 from public.lesson_progress where lesson_id=lesson)
    and not exists (select 1 from public.course_attendance where lesson_id=lesson) then
    delete from public.lessons where id=lesson;
  else
    raise exception 'Archive a lesson that has been used' using errcode='22023';
  end if;
end;
$$;
revoke all on function public.change_lesson_lifecycle(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.change_lesson_lifecycle(uuid,uuid,text) to authenticated;

-- The LMS hides unconfirmed Drive recordings in paid lessons. Drive controls file sharing itself.
create function public.read_lesson_recording(course uuid, lesson uuid) returns text
language sql stable security definer set search_path = '' as $$
  select l.drive_url from public.lessons l join public.courses c on c.id=l.course_id
  where l.course_id=course and l.id=lesson and l.published and public.has_course_access(course)
    and (c.price_paise is null or l.drive_restricted);
$$;
revoke all on function public.read_lesson_recording(uuid,uuid) from public, anon, authenticated;
grant execute on function public.read_lesson_recording(uuid,uuid) to authenticated;
revoke select on public.lessons from authenticated;
grant select(id,course_id,title,module_title,position,body,meet_url,has_handout,published,session_starts_at,
  handout_version,archived_at,drive_restricted) on public.lessons to authenticated;
create function public.staff_lesson_recordings(course uuid) returns table(lesson_id uuid, drive_url text)
language sql stable security definer set search_path = '' as $$
  select l.id,l.drive_url from public.lessons l where l.course_id=course and public.is_course_staff();
$$;
revoke all on function public.staff_lesson_recordings(uuid) from public, anon, authenticated;
grant execute on function public.staff_lesson_recordings(uuid) to authenticated;

alter table public.course_enrolments add column expires_at timestamptz;
grant select(expires_at) on public.course_enrolments to authenticated;
create or replace function public.has_course_access(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_account() and exists (select 1 from public.course_enrolments e join public.courses c on c.id=e.course_id
    where e.learner_id=auth.uid() and e.course_id=course and e.revoked_at is null and c.status='published'
      and (e.expires_at is null or e.expires_at>now()));
$$;

create function public.set_enrolment_expiry(course uuid, learner uuid, expiry timestamptz, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare previous timestamptz;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then raise exception 'A reason is required' using errcode='22023'; end if;
  perform public.lock_course_account(course,learner);
  select expires_at into previous from public.course_enrolments where course_id=course and learner_id=learner and revoked_at is null for update;
  if not found then raise exception 'Enrolment unavailable' using errcode='22023'; end if;
  if previous is not distinct from expiry then return; end if;
  update public.course_enrolments set expires_at=expiry where course_id=course and learner_id=learner;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),learner,'course_enrolments','UPDATE',jsonb_build_object('course',course,'before',previous,'after',expiry,'reason',btrim(reason)));
end;
$$;
revoke all on function public.set_enrolment_expiry(uuid,uuid,timestamptz,text) from public, anon, authenticated;
grant execute on function public.set_enrolment_expiry(uuid,uuid,timestamptz,text) to authenticated;

alter table public.course_attendance add column present boolean not null default true,
  add column correction_reason text check (char_length(correction_reason) between 1 and 500);
grant select(present) on public.course_attendance to authenticated;

create function public.set_meet_attendance(course uuid, lesson uuid, learner uuid, attended boolean, reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare session_date timestamptz; previous boolean;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if attended is null or (reason is not null and char_length(btrim(reason)) not between 1 and 500) then
    raise exception 'Check attendance and reason' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  select session_starts_at into session_date from public.lessons where course_id=course and id=lesson and published and meet_url is not null for share;
  if not found or session_date>now() then raise exception 'A published session must have started' using errcode='22023'; end if;
  perform 1 from public.course_enrolments e join public.profiles p on p.id=e.learner_id where e.course_id=course and e.learner_id=learner
    and e.revoked_at is null and (e.expires_at is null or e.expires_at>coalesce(session_date,now()))
    and p.deactivated_at is null;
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
revoke all on function public.set_meet_attendance(uuid,uuid,uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.set_meet_attendance(uuid,uuid,uuid,boolean,text) to authenticated;

create or replace function public.mark_meet_attendance(course uuid, lesson uuid, learner_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  select id into target from auth.users where email=lower(btrim(learner_email));
  if target is null then raise exception 'Learner not found' using errcode='22023'; end if;
  perform public.set_meet_attendance(course,lesson,target,true,null);
end;
$$;

create function public.course_attendance_roster(course uuid, lesson uuid)
returns table(learner_id uuid,present boolean,marked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.learner_id,a.present,a.marked_at from public.course_enrolments e join public.lessons l on l.course_id=e.course_id
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and e.course_id=course and l.id=lesson and l.meet_url is not null
    and (a.learner_id is not null or (e.revoked_at is null and l.published
      and (e.expires_at is null or e.expires_at>coalesce(l.session_starts_at,now()))));
$$;
revoke all on function public.course_attendance_roster(uuid,uuid) from public, anon, authenticated;
grant execute on function public.course_attendance_roster(uuid,uuid) to authenticated;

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
  if not public.is_active_account() or (learner is not null and not public.is_course_staff()) then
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
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=target where l.course_id=course and l.published;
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
    coalesce(q.published and attempts.count<q.attempt_limit and not attempts.passed,false)
  from public.course_enrolments e join public.courses c on c.id=e.course_id
  left join public.course_quizzes q on q.course_id=c.id
  cross join lateral (
    select count(*) total,count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at) completed
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=e.learner_id
    where l.course_id=c.id and l.published
  ) stats
  cross join lateral (
    select count(*) count,coalesce(bool_or(a.passed),false) passed from public.quiz_attempts a
    where a.course_id=c.id and a.learner_id=e.learner_id
  ) attempts
  left join lateral (
    select p.lesson_id from public.lesson_progress p join public.lessons l on l.id=p.lesson_id
    where p.course_id=c.id and p.learner_id=e.learner_id and l.published order by p.viewed_at desc,p.lesson_id limit 1
  ) recent on true
  left join lateral (
    select l.id from public.lessons l where l.course_id=c.id and l.published order by l.position,l.id limit 1
  ) first_lesson on true
  where public.is_active_account() and e.learner_id=auth.uid() and e.revoked_at is null
    and (e.expires_at is null or e.expires_at>now()) and c.status='published';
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
    source_order_id=excluded.source_order_id,revoked_at=null,revoked_by=null,revoke_reason=null,expires_at=null
  where course_enrolments.revoked_at is not null;
  update public.course_orders set status='approved',approved_at=now(),approved_by=auth.uid() where id=entry.id;
end;
$$;
