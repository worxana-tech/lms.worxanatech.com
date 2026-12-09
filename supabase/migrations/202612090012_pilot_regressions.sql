-- Supabase Auth verifies each sign-in challenge. Retire the app-wide pre-authentication locks.
revoke execute on function public.reserve_password_attempt(text,text), public.clear_password_attempts(text) from service_role;

alter table public.course_quizzes add column first_published_at timestamptz;
with previous_publication as (
  select q.course_id, coalesce(
    (select min(a.recorded_at) from public.staff_audit_log a where a.resource='course_quizzes'
      and a.subject_id=q.course_id and a.changes->'after'='true'::jsonb),
    (select min(t.submitted_at) from public.quiz_attempts t where t.course_id=q.course_id),
    case when q.published then now() end) as published_at
  from public.course_quizzes q
)
update public.course_quizzes q set first_published_at=p.published_at
  from previous_publication p where p.course_id=q.course_id and p.published_at is not null;

create function public.keep_quiz_publication_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.first_published_at := case when tg_op='UPDATE' then old.first_published_at end;
  if new.first_published_at is null and new.published then new.first_published_at := now(); end if;
  return new;
end;
$$;
revoke all on function public.keep_quiz_publication_history() from public, anon, authenticated;
create trigger keep_quiz_publication_history before insert or update on public.course_quizzes
  for each row execute function public.keep_quiz_publication_history();

create function public.enforce_bank_order_date() returns trigger
language plpgsql security definer set search_path = '' as $$
declare order_date date;
begin
  select (o.placed_at at time zone 'Asia/Kolkata')::date into order_date from public.course_orders o where o.id=new.order_id;
  if new.occurred_on<order_date then
    raise exception 'Bank transaction date must be on or after the order date' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_bank_order_date() from public, anon, authenticated;
create trigger enforce_bank_order_date before insert or update of occurred_on,order_id on public.bank_payment_events
  for each row execute function public.enforce_bank_order_date();

create function public.public_course_outline(course uuid)
returns table(title text, module_title text, "position" integer)
language sql stable security definer set search_path = '' as $$
  select l.title,l.module_title,l.position from public.lessons l join public.courses c on c.id=l.course_id
  where l.course_id=course and l.published and c.status='published' order by l.position,l.id;
$$;
revoke all on function public.public_course_outline(uuid) from public, anon, authenticated;
grant execute on function public.public_course_outline(uuid) to anon, authenticated;

alter table public.quiz_attempts add column question_feedback jsonb;
create or replace function public.submit_course_quiz(course uuid, submission uuid, answers jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  assessment public.course_quizzes%rowtype;
  total integer;
  correct integer;
  feedback jsonb;
begin
  if not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  -- Keep attempt limits atomic per learner. A shared lock protects the quiz version during scoring.
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || course::text || ':' || actor::text,0));
  select * into assessment from public.course_quizzes where course_id=course for share;
  if not assessment.published or not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  if exists (select 1 from public.quiz_attempts where id=submission and learner_id=actor and course_id=course) then return submission; end if;
  if submission is null or jsonb_typeof(answers) is distinct from 'object' or length(answers::text)>30000 then
    raise exception 'Invalid answers' using errcode='22023';
  end if;
  if (select count(*) from public.quiz_attempts where course_id=course and learner_id=actor)>=assessment.attempt_limit then
    raise exception 'Attempt limit reached' using errcode='22023';
  end if;
  with scored as (
    select q.id,q.prompt,q.position,coalesce((select array_agg(distinct answer order by answer)
      from jsonb_array_elements_text(case when jsonb_typeof(answers->q.id::text)='array'
        then answers->q.id::text else '[]'::jsonb end) selected(answer))
      = (select array_agg(choice::text order by choice::text) from unnest(q.correct_choices) c(choice)),false) matches
    from public.quiz_questions q where q.course_id=course and q.active
  )
  select count(*),count(*) filter (where matches),jsonb_agg(jsonb_build_object('prompt',prompt,'correct',matches) order by position,id)
    into total,correct,feedback from scored;
  if total<1 then raise exception 'The quiz has no published questions' using errcode='22023'; end if;
  insert into public.quiz_attempts(id,course_id,learner_id,correct_count,question_count,passed,question_feedback)
    values (submission,course,actor,correct,total,correct*100>=assessment.pass_percent*total,feedback);
  return submission;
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
