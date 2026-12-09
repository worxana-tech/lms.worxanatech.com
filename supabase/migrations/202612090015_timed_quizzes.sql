alter table public.course_quizzes add column time_limit_minutes integer check (time_limit_minutes between 1 and 240),
  add column publication_version integer not null default 1;

create or replace function public.keep_quiz_publication_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.first_published_at := case when tg_op='UPDATE' then old.first_published_at end;
  new.publication_version := case when tg_op='UPDATE'
    then old.publication_version + case when new.published and not old.published then 1 else 0 end else 1 end;
  if new.first_published_at is null and new.published then new.first_published_at := now(); end if;
  return new;
end;
$$;

create table public.timed_quiz_sittings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.course_quizzes(course_id),
  learner_id uuid not null references public.profiles(id),
  publication_version integer not null,
  expires_at timestamptz not null
);
create index timed_quiz_sittings_by_learner on public.timed_quiz_sittings(course_id,learner_id,publication_version,expires_at);
alter table public.timed_quiz_sittings enable row level security;
revoke all on public.timed_quiz_sittings from public, anon, authenticated;

create function public.quiz_slots_used(course uuid, learner uuid, edition integer) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select a.id from public.quiz_attempts a where a.course_id=course and a.learner_id=learner
    union
    select s.id from public.timed_quiz_sittings s where s.course_id=course and s.learner_id=learner and s.publication_version=edition
  ) attempts;
$$;
revoke all on function public.quiz_slots_used(uuid,uuid,integer) from public, anon, authenticated;

create function public.start_timed_quiz(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); settings public.course_quizzes%rowtype; sitting uuid;
begin
  if not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || course::text || ':' || actor::text,0));
  select * into settings from public.course_quizzes where course_id=course for share;
  if not settings.published or settings.time_limit_minutes is null or not public.can_take_quiz(course) then
    raise exception 'Timed quiz unavailable' using errcode='22023';
  end if;
  select s.id into sitting from public.timed_quiz_sittings s where s.course_id=course and s.learner_id=actor
    and s.publication_version=settings.publication_version and s.expires_at>clock_timestamp()
    and not exists (select 1 from public.quiz_attempts a where a.id=s.id) order by s.expires_at desc,s.id limit 1;
  if found then return sitting; end if;
  if public.quiz_slots_used(course,actor,settings.publication_version)>=settings.attempt_limit then
    raise exception 'Attempt limit reached' using errcode='22023';
  end if;
  insert into public.timed_quiz_sittings(course_id,learner_id,publication_version,expires_at)
    values (course,actor,settings.publication_version,clock_timestamp()+make_interval(mins=>settings.time_limit_minutes))
    returning id into sitting;
  return sitting;
end;
$$;
revoke all on function public.start_timed_quiz(uuid) from public, anon, authenticated;
grant execute on function public.start_timed_quiz(uuid) to authenticated;

create or replace function public.read_course_quiz(course uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title',q.title,'pass_percent',q.pass_percent,'attempt_limit',q.attempt_limit,
    'time_limit_minutes',q.time_limit_minutes,'attempts_used',public.quiz_slots_used(course,auth.uid(),q.publication_version),
    'sitting_id',active.id,'expires_at',active.expires_at,'questions',case
      when q.time_limit_minutes is not null and active.id is null then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id',item.id,'prompt',item.prompt,'choices',item.choices,
          'multiple',cardinality(item.correct_choices)>1) order by item.position,item.id)
        from public.quiz_questions item where item.course_id=course and item.active),'[]'::jsonb) end)
  from public.course_quizzes q left join lateral (
    select s.id,s.expires_at from public.timed_quiz_sittings s where s.course_id=q.course_id and s.learner_id=auth.uid()
      and s.publication_version=q.publication_version and s.expires_at>now()
      and not exists (select 1 from public.quiz_attempts a where a.id=s.id) order by s.expires_at desc,s.id limit 1
  ) active on true where q.course_id=course and public.can_take_quiz(course);
$$;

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
  if assessment.time_limit_minutes is not null then
    if not exists (select 1 from public.timed_quiz_sittings where id=submission and course_id=course
      and learner_id=actor and publication_version=assessment.publication_version and expires_at>clock_timestamp()) then
      raise exception 'The timed attempt has expired or was not started' using errcode='22023';
    end if;
  elsif public.quiz_slots_used(course,actor,assessment.publication_version)>=assessment.attempt_limit then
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
    where l.course_id=c.id and l.published
  ) stats
  cross join lateral (
    select coalesce(bool_or(a.passed),false) passed from public.quiz_attempts a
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
