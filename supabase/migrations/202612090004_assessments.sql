create table public.course_quizzes (
  course_id uuid primary key references public.courses(id),
  title text not null check (char_length(btrim(title)) between 1 and 150),
  pass_percent integer not null default 70 check (pass_percent between 1 and 100),
  attempt_limit integer not null default 3 check (attempt_limit between 1 and 20),
  published boolean not null default false
);
create table public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.course_quizzes(course_id),
  prompt text not null check (char_length(btrim(prompt)) between 1 and 1000),
  choices text[] not null check (cardinality(choices) between 2 and 5),
  correct_choices integer[] not null check (cardinality(correct_choices) between 1 and 5),
  position integer not null default 1 check (position between 1 and 100),
  active boolean not null default true
);
create table public.quiz_attempts (
  id uuid primary key,
  course_id uuid not null references public.course_quizzes(course_id),
  learner_id uuid not null references public.profiles(id),
  correct_count integer not null,
  question_count integer not null,
  passed boolean not null,
  submitted_at timestamptz not null default now()
);
create index quiz_attempt_history on public.quiz_attempts (learner_id,course_id,submitted_at);
create table public.course_certificates (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  learner_id uuid not null references public.profiles(id),
  learner_name text not null,
  course_title text not null,
  issued_at timestamptz not null default now(),
  unique (learner_id, course_id)
);

alter table public.course_quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.course_certificates enable row level security;
revoke all on public.course_quizzes, public.quiz_questions, public.quiz_attempts, public.course_certificates
  from public, anon, authenticated;
grant select, insert, update on public.course_quizzes, public.quiz_questions to authenticated;
grant select on public.quiz_attempts, public.course_certificates to authenticated;
create policy manage_course_quizzes on public.course_quizzes for all to authenticated
  using ((select public.is_course_staff())) with check ((select public.is_course_staff()));
create policy staff_read_quiz_questions on public.quiz_questions for select to authenticated
  using ((select public.is_course_staff()));
create policy staff_add_draft_questions on public.quiz_questions for insert to authenticated
  with check ((select public.is_course_staff()) and exists (
    select 1 from public.course_quizzes q where q.course_id = quiz_questions.course_id and not q.published
  ));
create policy staff_edit_draft_questions on public.quiz_questions for update to authenticated
  using ((select public.is_course_staff()) and exists (
    select 1 from public.course_quizzes q where q.course_id = quiz_questions.course_id and not q.published
  ))
  with check ((select public.is_course_staff()) and exists (
    select 1 from public.course_quizzes q where q.course_id = quiz_questions.course_id and not q.published
  ));
create policy own_quiz_attempts on public.quiz_attempts for select to authenticated
  using (learner_id = (select auth.uid()));
create policy own_course_certificates on public.course_certificates for select to authenticated
  using (learner_id = (select auth.uid()));

create function public.can_take_quiz(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.course_quizzes q
    join public.courses c on c.id = q.course_id
    join public.course_enrolments e on e.course_id = c.id
    where q.course_id = course and q.published and c.status = 'published' and e.learner_id = auth.uid()
  );
$$;
revoke all on function public.can_take_quiz(uuid) from public;
grant execute on function public.can_take_quiz(uuid) to authenticated;

create function public.read_course_quiz(course uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', q.title, 'pass_percent', q.pass_percent, 'attempt_limit', q.attempt_limit,
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object('id',item.id,'prompt',item.prompt,'choices',item.choices,
        'multiple',cardinality(item.correct_choices) > 1) order by item.position,item.id)
      from public.quiz_questions item where item.course_id = course and item.active
    ),'[]'::jsonb))
  from public.course_quizzes q where q.course_id = course and public.can_take_quiz(course);
$$;

create function public.submit_course_quiz(course uuid, submission uuid, answers jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  assessment public.course_quizzes%rowtype;
  total integer;
  correct integer;
begin
  select * into assessment from public.course_quizzes where course_id = course for update;
  if not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode = '42501'; end if;
  if exists (select 1 from public.quiz_attempts where id = submission and learner_id = actor and course_id = course) then
    return submission;
  end if;
  if submission is null or jsonb_typeof(answers) is distinct from 'object' or length(answers::text) > 30000 then
    raise exception 'Invalid answers' using errcode = '22023';
  end if;
  if (select count(*) from public.quiz_attempts where course_id = course and learner_id = actor) >= assessment.attempt_limit then
    raise exception 'Attempt limit reached' using errcode = '22023';
  end if;
  select count(*), count(*) filter (where
    (select array_agg(distinct answer order by answer)
      from jsonb_array_elements_text(case when jsonb_typeof(answers -> id::text) = 'array'
        then answers -> id::text else '[]'::jsonb end) as selected(answer))
    = (select array_agg(choice::text order by choice::text) from unnest(correct_choices) c(choice)))
    into total, correct
    from public.quiz_questions where course_id = course and active;
  if total < 1 then raise exception 'The quiz has no published questions' using errcode = '22023'; end if;
  insert into public.quiz_attempts (id,course_id,learner_id,correct_count,question_count,passed)
    values (submission,course,actor,correct,total,correct * 100 >= assessment.pass_percent * total);
  return submission;
end;
$$;

create function public.issue_course_certificate(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  certification uuid;
begin
  select id into certification from public.course_certificates where course_id = course and learner_id = actor;
  if certification is not null then return certification; end if;
  if not public.can_take_quiz(course)
     or not exists (select 1 from public.quiz_attempts where course_id = course and learner_id = actor and passed)
     or not exists (select 1 from public.lessons where course_id = course and published)
     or exists (
       select 1 from public.lessons l where l.course_id = course and l.published
       and not exists (select 1 from public.lesson_progress p
         where p.learner_id = actor and p.lesson_id = l.id and p.completed_at is not null)
     ) then raise exception 'Complete the lessons and pass the quiz first' using errcode = '22023'; end if;
  insert into public.course_certificates (course_id,learner_id,learner_name,course_title)
    select c.id, actor, left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1)), 120), c.title
    from public.courses c join auth.users u on u.id = actor where c.id = course
    on conflict (learner_id,course_id) do update set issued_at = course_certificates.issued_at
    returning id into certification;
  return certification;
end;
$$;

create function public.verify_course_certificate(certificate uuid)
returns table (course_title text, issued_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.course_title,c.issued_at from public.course_certificates c where c.id = certificate;
$$;
revoke all on function public.read_course_quiz(uuid), public.submit_course_quiz(uuid,uuid,jsonb),
  public.issue_course_certificate(uuid), public.verify_course_certificate(uuid) from public;
grant execute on function public.read_course_quiz(uuid), public.submit_course_quiz(uuid,uuid,jsonb),
  public.issue_course_certificate(uuid) to authenticated;
grant execute on function public.verify_course_certificate(uuid) to anon, authenticated;

create table public.course_attendance (
  learner_id uuid not null,
  course_id uuid not null,
  lesson_id uuid not null,
  marked_by uuid not null references public.profiles(id),
  marked_at timestamptz not null default now(),
  primary key (learner_id, lesson_id),
  foreign key (learner_id, course_id) references public.course_enrolments(learner_id,course_id),
  foreign key (course_id, lesson_id) references public.lessons(course_id,id)
);
alter table public.course_attendance enable row level security;
revoke all on public.course_attendance from public, anon, authenticated;
grant select (learner_id,course_id,lesson_id,marked_at) on public.course_attendance to authenticated;
create policy learner_attendance on public.course_attendance for select to authenticated
  using (learner_id = (select auth.uid()));

create function public.mark_meet_attendance(course uuid, lesson uuid, learner_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode = '42501'; end if;
  select e.learner_id into target from public.course_enrolments e join auth.users u on u.id = e.learner_id
  where e.course_id = course and u.email = lower(btrim(learner_email));
  if target is null or not exists (
    select 1 from public.lessons l where l.course_id = course and l.id = lesson and l.meet_url is not null
  ) then raise exception 'Enrolled learner and Google Meet lesson required' using errcode = '22023'; end if;
  insert into public.course_attendance (learner_id,course_id,lesson_id,marked_by)
    values (target,course,lesson,auth.uid()) on conflict do nothing;
end;
$$;
revoke all on function public.mark_meet_attendance(uuid,uuid,text) from public;
grant execute on function public.mark_meet_attendance(uuid,uuid,text) to authenticated;
