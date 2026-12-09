create function public.require_quiz_questions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.published and not exists (select 1 from public.quiz_questions where course_id=new.course_id and active) then
    raise exception 'Add an active question before publishing the quiz' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.require_quiz_questions() from public, anon, authenticated;
update public.course_quizzes q set published=false where q.published and not exists (
  select 1 from public.quiz_questions where course_id=q.course_id and active);
create trigger require_quiz_questions before insert or update of published on public.course_quizzes
  for each row execute function public.require_quiz_questions();

create function public.lock_draft_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
declare live boolean;
begin
  select published into live from public.course_quizzes where course_id=coalesce(new.course_id,old.course_id) for update;
  if live then raise exception 'Unpublish the quiz before editing its questions' using errcode='22023'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.lock_draft_quiz() from public, anon, authenticated;
create trigger lock_draft_quiz before insert or update or delete on public.quiz_questions
  for each row execute function public.lock_draft_quiz();

create or replace function public.record_lesson_progress(course uuid, lesson uuid, complete boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare session_date timestamptz;
begin
  if not public.has_course_access(course) then raise exception 'Lesson access required' using errcode='42501'; end if;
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

create or replace function public.mark_meet_attendance(course uuid, lesson uuid, learner_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid; session_date timestamptz;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  select e.learner_id into target from public.course_enrolments e join auth.users u on u.id=e.learner_id
    join public.profiles p on p.id=e.learner_id where e.course_id=course and u.email=lower(btrim(learner_email))
      and e.revoked_at is null and p.deactivated_at is null for share of e;
  select session_starts_at into session_date from public.lessons where course_id=course and id=lesson and published and meet_url is not null for share;
  if target is null or not found then
    raise exception 'Enrolled learner and published Meet lesson required' using errcode='22023';
  end if;
  if session_date>now() then raise exception 'The session has not started' using errcode='22023'; end if;
  insert into public.course_attendance(learner_id,course_id,lesson_id,marked_by) values (target,course,lesson,auth.uid())
  on conflict (learner_id,lesson_id) do update set marked_by=excluded.marked_by,marked_at=now()
  where course_attendance.marked_at<session_date;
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
  quiz_published boolean;
begin
  if not public.is_active_account() or (learner is not null and not public.is_course_staff()) then
    raise exception 'Certificate access required' using errcode='42501';
  end if;
  perform public.lock_course_account(course,target);
  select id into certification from public.course_certificates where course_id=course and learner_id=target and revoked_at is null;
  if found then return certification; end if;
  select c.* into rules from public.courses c join public.course_enrolments e on e.course_id=c.id
    join public.profiles p on p.id=e.learner_id
    where c.id=course and c.status='published' and e.learner_id=target and e.revoked_at is null and p.deactivated_at is null for share of c,e,p;
  if not found then raise exception 'An active course enrolment is required' using errcode='22023'; end if;
  select count(*),count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at),
    count(l.meet_url),count(a.lesson_id) filter (where l.meet_url is not null
      and (l.session_starts_at is null or a.marked_at>=l.session_starts_at)) into total_lessons,done_lessons,total_sessions,attended
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=target
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=target where l.course_id=course and l.published;
  select exists(select 1 from public.course_quizzes where course_id=course and published) into quiz_published;
  if (rules.certificate_lessons>0 and (total_lessons=0 or done_lessons*100<rules.certificate_lessons*total_lessons))
    or (rules.certificate_attendance>0 and (total_sessions=0 or attended*100<rules.certificate_attendance*total_sessions))
    or (rules.certificate_quiz='required' and not quiz_published)
    or (rules.certificate_quiz<>'none' and quiz_published and not exists (
      select 1 from public.quiz_attempts where course_id=course and learner_id=target and passed)) then
    raise exception 'Certificate requirements are incomplete' using errcode='22023';
  end if;

  insert into public.course_certificates(course_id,learner_id,learner_name,course_title)
    select rules.id,target,left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1),'Learner'),120),rules.title
    from auth.users u where u.id=target returning id into certification;
  return certification;
end;
$$;

create or replace function public.verify_course_certificate(certificate uuid)
returns table(course_title text, issued_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.course_title,c.issued_at from public.course_certificates c where c.id=certificate
    and c.revoked_at is null and public.is_active_account() and (c.learner_id=auth.uid() or public.is_course_staff());
$$;
revoke execute on function public.verify_course_certificate(uuid) from anon;

create function public.match_course_certificate(certificate uuid, holder_name text)
returns table(learner_name text, course_title text, issued_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.learner_name,c.course_title,c.issued_at from public.course_certificates c where c.id=certificate and c.revoked_at is null
    and char_length(btrim(holder_name)) between 1 and 120
    and regexp_replace(lower(btrim(c.learner_name)),'[[:space:]]+',' ','g')=regexp_replace(lower(btrim(holder_name)),'[[:space:]]+',' ','g');
$$;
revoke all on function public.match_course_certificate(uuid,text) from public, anon, authenticated;
grant execute on function public.match_course_certificate(uuid,text) to anon, authenticated;

alter table public.lessons add column handout_version uuid check (handout_version is null or has_handout);
grant update (handout_version) on public.lessons to authenticated;
alter policy course_handout_access on storage.objects using (bucket_id='course-handouts' and (
  (select public.is_course_staff()) or exists (select 1 from public.lessons l where l.has_handout
    and storage.objects.name=l.course_id::text || '/' || l.id::text || '/' || coalesce(l.handout_version::text,'handout') || '.pdf')
));

create function public.audit_material_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare details jsonb; subject uuid;
begin
  if tg_table_name='courses' then
    if old.price_paise is not distinct from new.price_paise then return new; end if;
    subject := new.id;
    details := jsonb_build_object('before_price_paise',old.price_paise,'after_price_paise',new.price_paise);
  elsif tg_table_name='lessons' then
    if old.handout_version is not distinct from new.handout_version then return new; end if;
    subject := new.id;
    details := jsonb_build_object('course',new.course_id,'before_version',coalesce(old.handout_version::text,case when old.has_handout then 'Legacy PDF' end),
      'after_version',new.handout_version);
  elsif tg_table_name='course_attendance' then
    subject := new.learner_id;
    details := jsonb_build_object('course',new.course_id,'lesson',new.lesson_id,'marked_at',new.marked_at);
  elsif tg_table_name='course_certificates' then
    subject := new.id;
    details := jsonb_build_object('course',new.course_id,'learner',new.learner_id,'state',case when new.revoked_at is null then 'Issued' else 'Revoked' end,
      'reason',new.revocation_reason);
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (auth.uid(),subject,tg_argv[0],tg_op,details);
  return new;
end;
$$;
revoke all on function public.audit_material_change() from public, anon, authenticated;
create trigger audit_price after update of price_paise on public.courses for each row execute function public.audit_material_change('course_price');
create trigger audit_handout after update of handout_version on public.lessons for each row execute function public.audit_material_change('lesson_handout');
create trigger audit_attendance after insert or update of marked_at on public.course_attendance for each row execute function public.audit_material_change('course_attendance');
create trigger audit_certificate after insert or update of revoked_at on public.course_certificates for each row execute function public.audit_material_change('course_certificate');

-- Repair provably premature certificates without reinterpreting later scheduling or rule edits.
with original_progress as (
  select cert.id, c.certificate_lessons, c.certificate_attendance,
    count(*) as lessons, count(l.meet_url) as sessions,
    count(p.completed_at) filter (where p.completed_at<=cert.issued_at
      and (l.session_starts_at is null or p.completed_at>=l.session_starts_at)) as valid_completions,
    count(a.marked_at) filter (where l.meet_url is not null and a.marked_at<=cert.issued_at
      and (l.session_starts_at is null or a.marked_at>=l.session_starts_at)) as valid_attendance,
    count(*) filter (where p.completed_at<=cert.issued_at and p.completed_at<l.session_starts_at) as early_completions,
    count(*) filter (where l.meet_url is not null and a.marked_at<=cert.issued_at and a.marked_at<l.session_starts_at) as early_attendance
  from public.course_certificates cert join public.courses c on c.id=cert.course_id
  join public.lessons l on l.course_id=c.id and l.published
  left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=cert.learner_id
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=cert.learner_id
  where cert.revoked_at is null and not exists (
    select 1 from public.staff_audit_log e where e.recorded_at>cert.issued_at and (
      (e.resource='courses' and e.subject_id=c.id and (e.changes->'fields') ?| array['certificate_lessons','certificate_attendance'])
      or (e.resource='lessons' and (e.changes->'fields') ?| array['session_starts_at','published','meet_url'] and exists (
        select 1 from public.lessons changed where changed.id=e.subject_id and changed.course_id=c.id
      ))))
  group by cert.id,c.certificate_lessons,c.certificate_attendance
)
update public.course_certificates cert set revoked_at=now(),revocation_reason='Issued before a required live session'
  from original_progress p where cert.id=p.id and (
    (p.early_completions>0 and p.valid_completions*100<p.certificate_lessons*p.lessons)
    or (p.early_attendance>0 and p.valid_attendance*100<p.certificate_attendance*p.sessions)
  );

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
  where public.is_active_account() and e.learner_id=auth.uid() and e.revoked_at is null and c.status='published';
$$;
