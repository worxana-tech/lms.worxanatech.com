-- Assessment engine: any number of quizzes per course, every rule chosen by course staff.
-- Existing quizzes keep today's behaviour through the backfill below. New quizzes start with
-- every setting unset, and course staff cannot publish one until each setting is chosen.

-- 1. Quizzes get their own identity so a course can hold several.
alter table public.course_quizzes
  add column id uuid not null default gen_random_uuid(),
  add column is_final boolean,
  add column position integer not null default 1 check (position between 1 and 999),
  add column module_title text check (module_title is null or char_length(btrim(module_title)) between 1 and 150),
  add column lesson_id uuid references public.lessons(id),
  add column instructions text not null default '' check (char_length(instructions) <= 4000),
  add column kind text check (kind in ('graded','practice','survey')),
  add column pass_mode text check (pass_mode in ('percent','marks')),
  add column pass_marks numeric(8,2) check (pass_marks > 0 and pass_marks <= 100000),
  add column cooldown_minutes integer check (cooldown_minutes between 0 and 525600),
  add column retake_after_pass boolean,
  add column score_policy text check (score_policy in ('highest','latest','first')),
  add column result_timing text check (result_timing in ('instant','submit','release','close')),
  add column results_release_at timestamptz,
  add column show_score boolean,
  add column show_pass_fail boolean,
  add column show_question_results boolean,
  add column show_correct_answers boolean,
  add column show_explanations boolean,
  add column answer_reveal text check (answer_reveal in ('immediately','after_pass','after_attempts')),
  add column instant_retry boolean,
  add column navigation text check (navigation in ('free','forward')),
  add column shuffle_questions boolean,
  add column shuffle_choices boolean,
  add column question_selection text check (question_selection in ('all','random')),
  add column draw_count integer check (draw_count between 1 and 100),
  add column tab_warning boolean,
  add column timed boolean,
  add column negative_marking boolean,
  add column negative_ratio numeric(4,2) check (negative_ratio > 0 and negative_ratio <= 1),
  add column partial_marks boolean,
  add column availability text check (availability in ('always','window')),
  add column opens_at timestamptz,
  add column closes_at timestamptz,
  add column prerequisite text check (prerequisite in ('none','lessons','module')),
  add column prerequisite_percent integer check (prerequisite_percent between 1 and 100),
  add column prerequisite_module text check (prerequisite_module is null or char_length(btrim(prerequisite_module)) between 1 and 150),
  add column show_rules boolean,
  add constraint quiz_window_order check (opens_at is null or closes_at is null or opens_at < closes_at);

alter table public.course_quizzes alter column pass_percent drop default, alter column pass_percent drop not null,
  alter column attempt_limit drop default, alter column attempt_limit drop not null;

-- The backfill below rewrites stored rows only; staff triggers stay paused until it finishes.
alter table public.course_quizzes disable trigger user;
alter table public.quiz_questions disable trigger user;
alter table public.quiz_attempts disable trigger user;
alter table public.timed_quiz_sittings disable trigger user;

-- Today's quizzes: one final assessment, results right after submitting, right/wrong per question.
update public.course_quizzes set is_final=true, kind='graded', pass_mode='percent', cooldown_minutes=0,
  retake_after_pass=true, score_policy='highest', result_timing='submit', show_score=true, show_pass_fail=true,
  show_question_results=true, show_correct_answers=false, show_explanations=false, navigation='free',
  shuffle_questions=false, shuffle_choices=false, question_selection='all', tab_warning=false,
  timed=(time_limit_minutes is not null), negative_marking=false, partial_marks=false, availability='always',
  prerequisite='none', show_rules=true;

alter table public.quiz_questions add column quiz_id uuid;
alter table public.quiz_attempts add column quiz_id uuid;
alter table public.timed_quiz_sittings add column quiz_id uuid;
alter table public.quiz_word_imports add column quiz_id uuid;
update public.quiz_questions x set quiz_id=q.id from public.course_quizzes q where q.course_id=x.course_id;
update public.quiz_attempts x set quiz_id=q.id from public.course_quizzes q where q.course_id=x.course_id;
update public.timed_quiz_sittings x set quiz_id=q.id from public.course_quizzes q where q.course_id=x.course_id;
update public.quiz_word_imports x set quiz_id=q.id from public.course_quizzes q where q.course_id=x.course_id;

alter table public.quiz_questions drop constraint quiz_questions_course_id_fkey;
alter table public.quiz_attempts drop constraint quiz_attempts_course_id_fkey;
alter table public.timed_quiz_sittings drop constraint timed_quiz_sittings_course_id_fkey;
alter table public.quiz_word_imports drop constraint quiz_word_imports_course_id_fkey;
alter table public.course_quizzes drop constraint course_quizzes_pkey;
alter table public.course_quizzes add primary key (id);
create unique index one_final_quiz on public.course_quizzes (course_id) where is_final;
create index course_quiz_order on public.course_quizzes (course_id, position, id);

alter table public.quiz_questions alter column quiz_id set not null,
  add constraint quiz_questions_quiz_fkey foreign key (quiz_id) references public.course_quizzes(id),
  add constraint quiz_questions_course_fkey foreign key (course_id) references public.courses(id);
alter table public.quiz_attempts alter column quiz_id set not null,
  add constraint quiz_attempts_quiz_fkey foreign key (quiz_id) references public.course_quizzes(id),
  add constraint quiz_attempts_course_fkey foreign key (course_id) references public.courses(id);
alter table public.timed_quiz_sittings alter column quiz_id set not null,
  add constraint quiz_sittings_quiz_fkey foreign key (quiz_id) references public.course_quizzes(id),
  add constraint quiz_sittings_course_fkey foreign key (course_id) references public.courses(id);
alter table public.quiz_word_imports
  add constraint quiz_word_imports_quiz_fkey foreign key (quiz_id) references public.course_quizzes(id),
  add constraint quiz_word_imports_course_fkey foreign key (course_id) references public.courses(id);
create index quiz_question_order on public.quiz_questions (quiz_id, position, id);

-- 2. Question types, marks, explanations and images.
alter table public.quiz_questions drop constraint quiz_questions_choices_check,
  drop constraint quiz_questions_correct_choices_check;
alter table public.quiz_questions
  add column kind text check (kind in ('single','multiple','true_false','short_text','number')),
  add column marks numeric(6,2) not null default 1 check (marks > 0 and marks <= 1000),
  add column explanation text not null default '' check (char_length(explanation) <= 2000),
  add column model_answer text not null default '' check (char_length(model_answer) <= 2000),
  add column number_answer numeric(14,4),
  add column number_tolerance numeric(14,4) not null default 0 check (number_tolerance >= 0),
  add column image_path text check (image_path is null or char_length(image_path) between 3 and 300),
  add constraint quiz_choice_counts check (cardinality(choices) <= 5 and cardinality(correct_choices) <= 5);
update public.quiz_questions set kind=case when cardinality(correct_choices)>1 then 'multiple' else 'single' end;
alter table public.quiz_questions alter column kind set not null;

-- 3. Sittings carry the drawn questions, saved answers and the graded snapshot. Learners
-- reach them only through the functions below.
alter table public.timed_quiz_sittings alter column expires_at drop not null,
  add column started_at timestamptz not null default now(),
  add column question_ids uuid[] not null default '{}',
  add column choice_orders jsonb not null default '{}',
  add column answers jsonb not null default '{}',
  add column first_answers jsonb not null default '{}',
  add column checked uuid[] not null default '{}',
  add column current_index integer not null default 0,
  add column focus_losses integer not null default 0,
  add column submitted_at timestamptz,
  add column results jsonb;
create index quiz_sitting_lookup on public.timed_quiz_sittings (quiz_id, learner_id, expires_at);

alter table public.quiz_attempts alter column passed drop not null,
  add column score numeric(10,2),
  add column max_score numeric(10,2),
  add column percent numeric(6,2),
  add column status text not null default 'graded' check (status in ('pending_review','graded')),
  add column graded_at timestamptz;
update public.quiz_attempts set score=correct_count, max_score=question_count,
  percent=case when question_count>0 then round(correct_count*100.0/question_count,2) end, graded_at=submitted_at;
create index quiz_attempt_by_quiz on public.quiz_attempts (quiz_id, learner_id, submitted_at);

alter table public.course_quizzes enable trigger user;
alter table public.quiz_questions enable trigger user;
alter table public.quiz_attempts enable trigger user;
alter table public.timed_quiz_sittings enable trigger user;

create table public.quiz_attempt_grants (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.course_quizzes(id),
  learner_id uuid not null references public.profiles(id),
  extra_attempts integer not null check (extra_attempts between 1 and 20),
  granted_by uuid not null references public.profiles(id),
  granted_at timestamptz not null default now()
);
create index quiz_grant_lookup on public.quiz_attempt_grants (quiz_id, learner_id);
alter table public.quiz_attempt_grants enable row level security;
revoke all on public.quiz_attempt_grants from public, anon, authenticated;
grant select on public.quiz_attempt_grants to authenticated;
create policy staff_read_quiz_grants on public.quiz_attempt_grants for select to authenticated
  using ((select public.is_course_staff()));
create policy own_quiz_grants on public.quiz_attempt_grants for select to authenticated
  using (learner_id=(select auth.uid()));

-- 4. Keeping quiz and course references consistent.
create function public.prepare_course_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and new.course_id is distinct from old.course_id then
    raise exception 'A quiz cannot move to another course' using errcode='22023';
  end if;
  if new.is_final is null then
    new.is_final := not exists (select 1 from public.course_quizzes q where q.course_id=new.course_id and q.is_final and q.id<>new.id);
  end if;
  if new.lesson_id is not null and not exists (select 1 from public.lessons l where l.id=new.lesson_id and l.course_id=new.course_id) then
    raise exception 'Choose a lesson from this course' using errcode='22023';
  end if;
  if new.timed is false then new.time_limit_minutes := null; end if;
  if new.question_selection is distinct from 'random' then new.draw_count := null; end if;
  if new.negative_marking is not true then new.negative_ratio := null; end if;
  if new.prerequisite is distinct from 'lessons' then new.prerequisite_percent := null; end if;
  if new.prerequisite is distinct from 'module' then new.prerequisite_module := null; end if;
  if new.pass_mode='percent' then new.pass_marks := null; elsif new.pass_mode='marks' then new.pass_percent := null; end if;
  return new;
end;
$$;
create trigger a_prepare_course_quiz before insert or update on public.course_quizzes
  for each row execute function public.prepare_course_quiz();

create function public.fill_quiz_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.quiz_id is null then
    select q.id into new.quiz_id from public.course_quizzes q where q.course_id=new.course_id and q.is_final;
    if new.quiz_id is null then raise exception 'Choose a quiz' using errcode='22023'; end if;
  else
    select q.course_id into new.course_id from public.course_quizzes q where q.id=new.quiz_id;
    if new.course_id is null then raise exception 'Choose a quiz' using errcode='22023'; end if;
  end if;
  if tg_table_name='quiz_questions' then
    if new.kind is null then
      new.kind := case when cardinality(new.correct_choices)>1 then 'multiple' else 'single' end;
    end if;
  end if;
  return new;
end;
$$;
create trigger a_fill_quiz_reference before insert or update on public.quiz_questions
  for each row execute function public.fill_quiz_reference();
create trigger a_fill_quiz_reference before insert on public.quiz_attempts
  for each row execute function public.fill_quiz_reference();
create trigger a_fill_quiz_reference before insert on public.timed_quiz_sittings
  for each row execute function public.fill_quiz_reference();
create trigger a_fill_quiz_reference before insert on public.quiz_word_imports
  for each row execute function public.fill_quiz_reference();

create or replace function public.lock_draft_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
declare live boolean; target uuid;
begin
  target := case when tg_op='DELETE' then old.quiz_id else new.quiz_id end;
  select published into live from public.course_quizzes where id=target for update;
  if live then raise exception 'Unpublish the quiz before editing its questions' using errcode='22023'; end if;
  if tg_op='DELETE' then return old; end if;
  if tg_op='UPDATE' and old.quiz_id is distinct from new.quiz_id then
    raise exception 'A question cannot move to another quiz' using errcode='22023';
  end if;
  if tg_op='INSERT' and (select count(*) from public.quiz_questions where quiz_id=target)>=100 then
    raise exception 'A quiz can have at most 100 questions' using errcode='22023';
  end if;
  if new.kind='true_false' then new.choices := array['True','False']; end if;
  if new.kind in ('short_text','number') then new.choices := '{}'; new.correct_choices := '{}'; end if;
  if new.kind<>'number' then new.number_answer := null; new.number_tolerance := 0; end if;
  if new.kind in ('single','multiple') and cardinality(new.choices) not between 2 and 5 then
    raise exception 'Give between 2 and 5 answer choices' using errcode='22023';
  end if;
  if new.kind in ('single','true_false') and cardinality(new.correct_choices)>1 then
    raise exception 'A single-answer question has one correct choice' using errcode='22023';
  end if;
  if exists (select from unnest(new.choices) choice where choice is null or char_length(btrim(choice)) not between 1 and 300)
    or (select count(distinct lower(btrim(choice))) from unnest(new.choices) choice)<>cardinality(new.choices)
    or exists (select from unnest(new.correct_choices) answer where answer is null or answer not between 1 and cardinality(new.choices))
    or (select count(distinct answer) from unnest(new.correct_choices) answer)<>cardinality(new.correct_choices) then
    raise exception 'Choices must be distinct and every answer must match a choice' using errcode='22023';
  end if;
  return new;
end;
$$;

-- 5. What is still missing before a quiz can be published.
create function public.quiz_setup_missing(quiz public.course_quizzes) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when quiz.kind is null then 'Quiz type' end,
    case when quiz.kind='graded' and quiz.pass_mode is null then 'Pass mark type' end,
    case when quiz.kind='graded' and quiz.pass_mode='percent' and quiz.pass_percent is null then 'Pass mark (%)' end,
    case when quiz.kind='graded' and quiz.pass_mode='marks' and quiz.pass_marks is null then 'Pass mark (marks)' end,
    case when quiz.attempt_limit is null then 'Attempts allowed' end,
    case when quiz.cooldown_minutes is null then 'Wait between attempts' end,
    case when quiz.kind='graded' and quiz.retake_after_pass is null then 'Retake after passing' end,
    case when quiz.kind in ('graded','practice') and quiz.score_policy is null then 'Score that counts' end,
    case when quiz.result_timing is null then 'When results appear' end,
    case when quiz.result_timing='close' and (quiz.availability is distinct from 'window' or quiz.closes_at is null)
      then 'A closing time (results appear when the quiz closes)' end,
    case when quiz.kind in ('graded','practice') and (quiz.show_score is null or quiz.show_question_results is null
      or quiz.show_correct_answers is null or quiz.show_explanations is null) then 'What the result screen shows' end,
    case when quiz.kind='graded' and quiz.show_pass_fail is null then 'Show pass or fail' end,
    case when (quiz.show_correct_answers or quiz.show_explanations) and quiz.answer_reveal is null then 'When answers are revealed' end,
    case when quiz.result_timing='instant' and quiz.instant_retry is null then 'Changing an answer after feedback' end,
    case when quiz.navigation is null then 'Moving between questions' end,
    case when quiz.shuffle_questions is null or quiz.shuffle_choices is null then 'Shuffling' end,
    case when quiz.question_selection is null then 'Questions in each attempt' end,
    case when quiz.question_selection='random' and quiz.draw_count is null then 'Number of random questions' end,
    case when quiz.tab_warning is null then 'Warning when the learner leaves the tab' end,
    case when quiz.timed is null then 'Time limit' end,
    case when quiz.timed and quiz.time_limit_minutes is null then 'Minutes allowed' end,
    case when quiz.kind='graded' and quiz.negative_marking is null then 'Negative marking' end,
    case when quiz.negative_marking and quiz.negative_ratio is null then 'Marks deducted for a wrong answer' end,
    case when quiz.kind in ('graded','practice') and quiz.partial_marks is null then 'Partial marks' end,
    case when quiz.availability is null then 'When the quiz is open' end,
    case when quiz.availability='window' and quiz.opens_at is null and quiz.closes_at is null then 'Opening or closing time' end,
    case when quiz.prerequisite is null then 'What learners finish first' end,
    case when quiz.prerequisite='lessons' and quiz.prerequisite_percent is null then 'Lessons completed first (%)' end,
    case when quiz.prerequisite='module' and quiz.prerequisite_module is null then 'Module to finish first' end,
    case when quiz.show_rules is null then 'Show the rules to learners' end
  ], null);
$$;

create function public.quiz_question_problems(quiz public.course_quizzes) returns text[]
language sql stable security definer set search_path = '' as $$
  with settings as (select quiz.kind, quiz.question_selection, quiz.draw_count),
  pool as (select qq.* from public.quiz_questions qq where qq.quiz_id=quiz.id and qq.active)
  select array_remove(array[
    case when not exists (select 1 from pool) then 'Add an active question' end,
    case when (select kind from settings)<>'survey' and exists (select 1 from pool p
      where p.kind in ('single','multiple','true_false') and cardinality(p.correct_choices)=0) then 'Mark the correct answer for every choice question' end,
    case when (select kind from settings)<>'survey' and exists (select 1 from pool p where p.kind='number' and p.number_answer is null)
      then 'Give the answer for every number question' end,
    case when (select kind from settings)='survey' and exists (select 1 from pool p where p.kind='number')
      then 'Surveys cannot use number questions' end,
    case when (select question_selection from settings)='random' and (select draw_count from settings)>(select count(*) from pool)
      then 'The random draw is larger than the question bank' end
  ], null);
$$;

-- Course staff publish through the API; complete settings are required there. Maintenance
-- run by the database owner (migrations, fixtures) is not blocked.
create or replace function public.require_quiz_questions() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare missing text[]; problems text[];
begin
  if not new.published then return new; end if;
  if not exists (select 1 from public.quiz_questions where quiz_id=new.id and active) then
    raise exception 'Add an active question before publishing the quiz' using errcode='22023';
  end if;
  if current_user='authenticated' then
    missing := public.quiz_setup_missing(new);
    if cardinality(missing)>0 then
      raise exception 'Choose these settings before publishing: %', array_to_string(missing, ', ') using errcode='22023';
    end if;
    problems := public.quiz_question_problems(new);
    if cardinality(problems)>0 then
      raise exception '%', array_to_string(problems, '. ') using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;
drop trigger require_quiz_questions on public.course_quizzes;
create trigger require_quiz_questions before insert or update on public.course_quizzes
  for each row execute function public.require_quiz_questions();

-- Question policies follow the quiz identity.
alter policy staff_add_draft_questions on public.quiz_questions with check ((select public.is_course_staff())
  and exists (select 1 from public.course_quizzes q where q.id=quiz_questions.quiz_id and not q.published));
alter policy staff_edit_draft_questions on public.quiz_questions
  using ((select public.is_course_staff()) and exists (select 1 from public.course_quizzes q where q.id=quiz_questions.quiz_id and not q.published))
  with check ((select public.is_course_staff()) and exists (select 1 from public.course_quizzes q where q.id=quiz_questions.quiz_id and not q.published));
create policy staff_delete_draft_questions on public.quiz_questions for delete to authenticated
  using ((select public.is_course_staff()) and exists (select 1 from public.course_quizzes q where q.id=quiz_questions.quiz_id and not q.published));
grant delete on public.quiz_questions to authenticated;
create policy staff_delete_draft_quizzes on public.course_quizzes for delete to authenticated
  using ((select public.is_course_staff()) and first_published_at is null);
grant delete on public.course_quizzes to authenticated;

-- 6. Attempts, allowances and state.
create function public.quiz_attempt_allowance(quiz uuid, learner uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(q.attempt_limit,0) + coalesce((select sum(g.extra_attempts)::integer from public.quiz_attempt_grants g
    where g.quiz_id=quiz and g.learner_id=learner),0)
  from public.course_quizzes q where q.id=quiz;
$$;

create function public.quiz_attempts_used(quiz uuid, learner uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select a.id from public.quiz_attempts a where a.quiz_id=quiz and a.learner_id=learner
    union
    select s.id from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
    where s.quiz_id=quiz and s.learner_id=learner and s.publication_version=q.publication_version
  ) used;
$$;

create or replace function public.quiz_slots_used(course uuid, learner uuid, edition integer) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(public.quiz_attempts_used(q.id, learner),0) from public.course_quizzes q where q.course_id=course and q.is_final;
$$;

create function public.quiz_results_released(quiz uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select case q.result_timing when 'release' then q.results_release_at<=now()
    when 'close' then q.closes_at<=now() else true end from public.course_quizzes q where q.id=quiz), false);
$$;

create function public.quiz_counted_attempt(quiz uuid, learner uuid) returns public.quiz_attempts
language sql stable security definer set search_path = '' as $$
  select a.* from public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
  where a.quiz_id=quiz and a.learner_id=learner and a.status='graded'
  order by case when coalesce(q.score_policy,'highest')='highest' then a.percent end desc nulls last,
    case when q.score_policy='latest' then a.submitted_at end desc nulls last, a.submitted_at, a.id
  limit 1;
$$;

create function public.learner_lessons_done(course uuid, learner uuid, module text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('total',count(*),'done',count(p.completed_at)
    filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at))
  from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=learner
  where l.course_id=course and l.published and l.archived_at is null and not l.is_special
    and (module is null or l.module_title=module);
$$;

create function public.open_quiz_sitting(quiz uuid, learner uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
  where s.quiz_id=quiz and s.learner_id=learner and s.publication_version=q.publication_version and s.submitted_at is null
    and (s.expires_at is null or s.expires_at+interval '30 seconds'>clock_timestamp())
    and not exists (select 1 from public.quiz_attempts a where a.id=s.id)
  order by s.started_at desc, s.id limit 1;
$$;

create function public.quiz_state(quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; used integer; allowed integer;
  last_at timestamptz; progress jsonb; counted public.quiz_attempts; sitting uuid; base jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not q.published or not public.has_course_access(q.course_id) then
    return jsonb_build_object('state','unavailable');
  end if;
  used := public.quiz_attempts_used(quiz, actor);
  allowed := public.quiz_attempt_allowance(quiz, actor);
  counted := public.quiz_counted_attempt(quiz, actor);
  base := jsonb_build_object('attempts_used',used,'attempts_allowed',allowed,
    'passed',case when public.quiz_results_released(quiz) then counted.passed end);
  sitting := public.open_quiz_sitting(quiz, actor);
  if sitting is not null then
    return base || jsonb_build_object('state','in_progress','sitting_id',sitting);
  end if;
  if q.availability='window' and q.opens_at>now() then
    return base || jsonb_build_object('state','not_open','opens_at',q.opens_at);
  end if;
  if q.availability='window' and q.closes_at<=now() then
    return base || jsonb_build_object('state','closed','closed_at',q.closes_at);
  end if;
  if q.prerequisite='lessons' then
    progress := public.learner_lessons_done(q.course_id, actor);
    if (progress->>'total')::integer=0 or (progress->>'done')::numeric*100<q.prerequisite_percent*(progress->>'total')::numeric then
      return base || jsonb_build_object('state','locked','reason',
        format('Complete %s%% of the lessons to open this quiz', q.prerequisite_percent));
    end if;
  elsif q.prerequisite='module' then
    progress := public.learner_lessons_done(q.course_id, actor, q.prerequisite_module);
    if (progress->>'total')::integer=0 or (progress->>'done')::integer<(progress->>'total')::integer then
      return base || jsonb_build_object('state','locked','reason',format('Finish the module "%s" to open this quiz', q.prerequisite_module));
    end if;
  end if;
  if q.kind='graded' and q.retake_after_pass is false and counted.passed then
    return base || jsonb_build_object('state',case when public.quiz_results_released(quiz) then 'passed' else 'finished' end);
  end if;
  if used>=allowed then return base || jsonb_build_object('state','no_attempts'); end if;
  select max(a.submitted_at) into last_at from public.quiz_attempts a where a.quiz_id=quiz and a.learner_id=actor;
  if coalesce(q.cooldown_minutes,0)>0 and last_at+make_interval(mins=>q.cooldown_minutes)>now() then
    return base || jsonb_build_object('state','cooldown','available_at',last_at+make_interval(mins=>q.cooldown_minutes));
  end if;
  return base || jsonb_build_object('state','ready');
end;
$$;

create function public.start_quiz_attempt(quiz uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; state_info jsonb; sitting uuid; picked uuid[]; orders jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not public.has_course_access(q.course_id) then raise exception 'Quiz access required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || quiz::text || ':' || actor::text,0));
  select * into q from public.course_quizzes where id=quiz for share;
  state_info := public.quiz_state(quiz);
  if state_info->>'state'='in_progress' then return (state_info->>'sitting_id')::uuid; end if;
  if state_info->>'state'<>'ready' then
    raise exception '%', case state_info->>'state' when 'unavailable' then 'This quiz is not available'
      when 'not_open' then 'This quiz has not opened yet' when 'closed' then 'This quiz has closed'
      when 'locked' then state_info->>'reason' when 'passed' then 'You have already passed this quiz'
      when 'finished' then 'You cannot take this quiz again'
      when 'no_attempts' then 'Attempt limit reached' when 'cooldown' then 'Wait before your next attempt'
      else 'This quiz is not available' end using errcode='22023';
  end if;
  with pool as (
    select qq.id, qq.position from public.quiz_questions qq where qq.quiz_id=quiz and qq.active
    order by case when q.question_selection='random' then random() end, qq.position, qq.id
    limit case when q.question_selection='random' then q.draw_count end
  )
  select array_agg(id order by case when q.shuffle_questions then random() end, position, id) into picked from pool;
  if picked is null then raise exception 'The quiz has no published questions' using errcode='22023'; end if;
  select coalesce(jsonb_object_agg(qq.id::text, to_jsonb(array(
    select g from generate_series(1, cardinality(qq.choices)) g
    order by case when q.shuffle_choices and qq.kind in ('single','multiple') then random() end, g))), '{}'::jsonb)
    into orders from public.quiz_questions qq where qq.id=any(picked) and cardinality(qq.choices)>0;
  insert into public.timed_quiz_sittings(course_id,quiz_id,learner_id,publication_version,expires_at,question_ids,choice_orders)
    values (q.course_id, quiz, actor, q.publication_version,
      case when q.time_limit_minutes is not null then clock_timestamp()+make_interval(mins=>q.time_limit_minutes) end,
      picked, orders)
    returning id into sitting;
  return sitting;
end;
$$;

-- Checks one answer. Answers are 1-based choice numbers in the original order, text or a number.
create function public.grade_quiz_answer(question public.quiz_questions, answer jsonb, settings public.course_quizzes)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  selected integer[]; correct integer[]; hits integer; misses integer; earned numeric; penalty numeric; number_value numeric;
  answered boolean := false; is_correct boolean;
begin
  if settings.kind='survey' then
    return jsonb_build_object('earned',null,'correct',null,'pending',false,'answered',answer is not null and answer<>'null'::jsonb);
  end if;
  penalty := case when settings.kind='graded' and settings.negative_marking then question.marks*coalesce(settings.negative_ratio,0) else 0 end;
  if question.kind in ('single','multiple','true_false') then
    selected := array(select distinct pick::integer from jsonb_array_elements_text(
      case when jsonb_typeof(answer)='array' then answer else '[]'::jsonb end) entries(pick)
      where pick ~ '^[0-9]{1,2}$' order by 1);
    correct := array(select distinct c from unnest(question.correct_choices) c order by 1);
    answered := cardinality(selected)>0;
    is_correct := answered and selected=correct;
    if is_correct then earned := question.marks;
    elsif not answered then earned := 0;
    elsif question.kind='multiple' and settings.partial_marks then
      hits := (select count(*) from unnest(selected) s where s=any(correct));
      misses := cardinality(selected)-hits;
      earned := greatest(0, round(question.marks*(hits-misses)/greatest(cardinality(correct),1), 2));
      if earned=0 then earned := -penalty; end if;
    else earned := -penalty;
    end if;
    return jsonb_build_object('earned',earned,'correct',is_correct,'pending',false,'answered',answered);
  elsif question.kind='number' then
    if jsonb_typeof(answer)='number' then number_value := answer::text::numeric;
    elsif jsonb_typeof(answer)='string' and btrim(answer#>>'{}') ~ '^-?[0-9]{1,10}(\.[0-9]{1,4})?$' then number_value := btrim(answer#>>'{}')::numeric;
    end if;
    if number_value is null then return jsonb_build_object('earned',0,'correct',false,'pending',false,'answered',false); end if;
    is_correct := abs(number_value-question.number_answer)<=question.number_tolerance;
    return jsonb_build_object('earned',case when is_correct then question.marks else -penalty end,'correct',is_correct,'pending',false,'answered',true);
  else
    answered := jsonb_typeof(answer)='string' and char_length(btrim(answer#>>'{}'))>0;
    return jsonb_build_object('earned',case when answered then null else 0 end,'correct',case when answered then null else false end,
      'pending',answered,'answered',answered);
  end if;
end;
$$;

create function public.quiz_answer_shape(question public.quiz_questions, answer jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare picks integer[];
begin
  if answer is null or answer='null'::jsonb then return null; end if;
  if question.kind in ('single','multiple','true_false') then
    if jsonb_typeof(answer)<>'array' then raise exception 'Choose an answer' using errcode='22023'; end if;
    picks := array(select distinct pick::integer from jsonb_array_elements_text(answer) entries(pick)
      where pick ~ '^[0-9]{1,2}$' order by 1);
    if exists (select 1 from unnest(picks) p where p not between 1 and cardinality(question.choices))
      or (question.kind<>'multiple' and cardinality(picks)>1) then
      raise exception 'Choose a valid answer' using errcode='22023';
    end if;
    return to_jsonb(picks);
  elsif question.kind='number' then
    if jsonb_typeof(answer) not in ('number','string') or char_length(answer#>>'{}')>24 then
      raise exception 'Enter a number' using errcode='22023';
    end if;
    return to_jsonb(btrim(answer#>>'{}'));
  else
    if jsonb_typeof(answer)<>'string' or char_length(answer#>>'{}')>4000 then
      raise exception 'Answers can be up to 4000 characters' using errcode='22023';
    end if;
    return answer;
  end if;
end;
$$;

-- May correct answers and explanations be shown to this learner now?
create function public.quiz_answers_revealed(quiz uuid, learner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case q.answer_reveal when 'immediately' then true
    when 'after_pass' then coalesce((public.quiz_counted_attempt(quiz, learner)).passed, false)
    when 'after_attempts' then public.open_quiz_sitting(quiz, learner) is null and (
      public.quiz_attempts_used(quiz, learner)>=public.quiz_attempt_allowance(quiz, learner)
      or (q.retake_after_pass is false and coalesce((public.quiz_counted_attempt(quiz, learner)).passed, false)))
    else false end
  from public.course_quizzes q where q.id=quiz;
$$;

create function public.read_quiz_attempt(sitting uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype; items jsonb; visible integer;
begin
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  if not public.has_course_access(q.course_id) then raise exception 'Quiz access required' using errcode='42501'; end if;
  visible := case when q.navigation='forward' then least(s.current_index, cardinality(s.question_ids)-1) else cardinality(s.question_ids)-1 end;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',qq.id,'kind',qq.kind,'prompt',qq.prompt,'marks',qq.marks,'image_path',qq.image_path,'index',ord-1,
      'choices',case when cardinality(qq.choices)>0 then (select jsonb_agg(jsonb_build_object('value',o::integer,'label',qq.choices[o::integer]) order by n)
        from jsonb_array_elements_text(coalesce(s.choice_orders->(qq.id::text),
          (select jsonb_agg(g) from generate_series(1,cardinality(qq.choices)) g))) with ordinality as orders(o,n)) else '[]'::jsonb end,
      'answer',s.answers->(qq.id::text),
      'locked',(q.navigation='forward' and ord-1<s.current_index)
        or (q.result_timing='instant' and qq.id=any(s.checked) and q.instant_retry is not true),
      'feedback',case when q.result_timing='instant' and qq.id=any(s.checked) then
        public.quiz_instant_feedback(qq, s.first_answers->(qq.id::text), s.answers->(qq.id::text), q, actor) end
    ) order by ord), '[]'::jsonb) into items
  from unnest(s.question_ids) with ordinality as picked(question_id, ord)
  join public.quiz_questions qq on qq.id=picked.question_id
  where ord-1<=visible;
  return jsonb_build_object('sitting_id',s.id,'quiz_id',q.id,'course_id',q.course_id,'title',q.title,'kind',q.kind,
    'instructions',q.instructions,'navigation',coalesce(q.navigation,'free'),'result_timing',coalesce(q.result_timing,'submit'),
    'instant_retry',coalesce(q.instant_retry,false),'tab_warning',coalesce(q.tab_warning,false),
    'question_count',cardinality(s.question_ids),'current_index',s.current_index,'submitted',s.submitted_at is not null,
    'expires_at',s.expires_at,'remaining_ms',case when s.expires_at is not null then
      greatest(0,floor(extract(epoch from s.expires_at-clock_timestamp())*1000))::bigint end,
    'questions',items);
end;
$$;

create function public.quiz_instant_feedback(question public.quiz_questions, first_answer jsonb, latest jsonb,
  settings public.course_quizzes, learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare graded jsonb; reveal boolean;
begin
  graded := public.grade_quiz_answer(question, coalesce(latest, first_answer), settings);
  reveal := settings.answer_reveal='immediately';
  return jsonb_strip_nulls(jsonb_build_object('correct',graded->'correct','pending',graded->'pending',
    'first_correct',(public.grade_quiz_answer(question, first_answer, settings))->'correct',
    'correct_choices',case when reveal and settings.show_correct_answers and question.kind in ('single','multiple','true_false')
      then to_jsonb(question.correct_choices) end,
    'number_answer',case when reveal and settings.show_correct_answers and question.kind='number' then question.number_answer end,
    'explanation',case when reveal and settings.show_explanations and question.explanation<>'' then question.explanation end));
end;
$$;

create function public.save_quiz_answer(sitting uuid, question uuid, answer jsonb, advance boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype;
  item public.quiz_questions%rowtype; slot integer; shaped jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('sitting:' || sitting::text,0));
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor for update;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  if not public.has_course_access(q.course_id) then raise exception 'Quiz access required' using errcode='42501'; end if;
  if s.submitted_at is not null or exists (select 1 from public.quiz_attempts a where a.id=s.id) then
    raise exception 'This attempt was already submitted' using errcode='22023';
  end if;
  -- The same 30-second grace as submission, so answers sent just before the deadline still arrive.
  if s.expires_at is not null and s.expires_at+interval '30 seconds'<=clock_timestamp() then
    raise exception 'Time is up for this attempt' using errcode='22023';
  end if;
  slot := array_position(s.question_ids, question)-1;
  if slot is null then raise exception 'That question is not part of this attempt' using errcode='22023'; end if;
  select * into item from public.quiz_questions where id=question;
  if q.navigation='forward' and slot<>s.current_index then
    raise exception 'Answer the questions in order' using errcode='22023';
  end if;
  if q.result_timing='instant' and question=any(s.checked) and q.instant_retry is not true then
    raise exception 'This answer is locked' using errcode='22023';
  end if;
  shaped := public.quiz_answer_shape(item, answer);
  s.answers := case when shaped is null then s.answers - question::text else jsonb_set(s.answers, array[question::text], shaped) end;
  if q.result_timing='instant' and shaped is not null then
    if not (s.first_answers ? question::text) then s.first_answers := jsonb_set(s.first_answers, array[question::text], shaped); end if;
    if not (question=any(s.checked)) then s.checked := s.checked || question; end if;
  end if;
  if advance and q.navigation='forward' then s.current_index := least(s.current_index+1, cardinality(s.question_ids)); end if;
  update public.timed_quiz_sittings set answers=s.answers, first_answers=s.first_answers, checked=s.checked,
    current_index=s.current_index where id=s.id;
  return jsonb_build_object('saved',true,'current_index',s.current_index,'feedback',case when q.result_timing='instant' and shaped is not null
    then public.quiz_instant_feedback(item, s.first_answers->(question::text), shaped, q, actor) end);
end;
$$;

create function public.advance_quiz_question(sitting uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype;
begin
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=auth.uid() for update;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  if s.submitted_at is not null or (s.expires_at is not null and s.expires_at<=clock_timestamp()) then
    raise exception 'This attempt is closed' using errcode='22023';
  end if;
  if q.navigation<>'forward' then return s.current_index; end if;
  update public.timed_quiz_sittings set current_index=least(current_index+1, cardinality(question_ids))
    where id=sitting returning current_index into s.current_index;
  return s.current_index;
end;
$$;

create function public.record_quiz_focus_loss(sitting uuid) returns integer
language sql security definer set search_path = '' as $$
  update public.timed_quiz_sittings set focus_losses=least(focus_losses+1,10000)
  where id=sitting and learner_id=auth.uid() and submitted_at is null returning focus_losses;
$$;

-- Grades every drawn question, keeps a snapshot of the questions as they were answered, and
-- stores the attempt. In instant mode the first answer to each question is the one scored.
create function public.finish_quiz_sitting(sitting uuid, grace boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype;
  snapshot jsonb := '{}'; item record; current_question public.quiz_questions; graded jsonb; scored jsonb; total numeric := 0; maximum numeric := 0;
  right_count integer := 0; pending boolean := false; feedback jsonb := '[]'; result_percent numeric; did_pass boolean;
begin
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor for update;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  if exists (select 1 from public.quiz_attempts a where a.id=sitting) then return sitting; end if;
  select * into q from public.course_quizzes where id=s.quiz_id for share;
  if not q.published or not public.has_course_access(q.course_id) then raise exception 'Quiz access required' using errcode='42501'; end if;
  if s.publication_version<>q.publication_version then
    raise exception 'The quiz changed after this attempt started' using errcode='22023';
  end if;
  if s.expires_at is not null and s.expires_at+(case when grace then interval '30 seconds' else interval '0' end)<=clock_timestamp() then
    raise exception 'The timed attempt has expired or was not started' using errcode='22023';
  end if;
  for item in select qq as question, picked.ord from unnest(s.question_ids) with ordinality as picked(question_id, ord)
    join public.quiz_questions qq on qq.id=picked.question_id order by picked.ord loop
    current_question := item.question;
    scored := case when q.result_timing='instant' and s.first_answers ? current_question.id::text
      then s.first_answers->(current_question.id::text) else s.answers->(current_question.id::text) end;
    graded := public.grade_quiz_answer(current_question, scored, q);
    maximum := maximum + current_question.marks;
    total := total + coalesce((graded->>'earned')::numeric, 0);
    if (graded->>'correct')::boolean then right_count := right_count+1; end if;
    if (graded->>'pending')::boolean then pending := true; end if;
    feedback := feedback || jsonb_build_object('prompt',current_question.prompt,'correct',coalesce((graded->>'correct')::boolean,false));
    snapshot := snapshot || jsonb_build_object(current_question.id::text, jsonb_build_object(
      'index',item.ord-1,'kind',current_question.kind,'prompt',current_question.prompt,'choices',to_jsonb(current_question.choices),
      'correct_choices',to_jsonb(current_question.correct_choices),'number_answer',current_question.number_answer,
      'number_tolerance',current_question.number_tolerance,'marks',current_question.marks,'explanation',current_question.explanation,
      'model_answer',current_question.model_answer,'answer',scored,'latest_answer',s.answers->(current_question.id::text),
      'earned',graded->'earned','correct',graded->'correct','pending',graded->'pending'));
  end loop;
  if maximum=0 then raise exception 'The quiz has no published questions' using errcode='22023'; end if;
  total := greatest(total, 0);
  result_percent := round(total*100/maximum, 2);
  did_pass := case when q.kind='survey' or q.kind='practice' or pending then null
    when q.pass_mode='marks' then total>=q.pass_marks
    else total*100>=coalesce(q.pass_percent,101)*maximum end;
  update public.timed_quiz_sittings set submitted_at=clock_timestamp(), results=snapshot where id=sitting;
  insert into public.quiz_attempts(id,course_id,quiz_id,learner_id,correct_count,question_count,passed,question_feedback,
      score,max_score,percent,status,graded_at)
    values (sitting, q.course_id, q.id, actor, right_count, cardinality(s.question_ids), did_pass,
      case when coalesce(q.show_question_results,true) and q.kind is distinct from 'survey' then feedback end,
      case when q.kind='survey' then null else total end, case when q.kind='survey' then null else maximum end,
      case when q.kind='survey' then null else result_percent end,
      case when pending then 'pending_review' else 'graded' end, case when pending then null else clock_timestamp() end);
  return sitting;
end;
$$;

create function public.submit_quiz_attempt(sitting uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare quiz uuid;
begin
  select quiz_id into quiz from public.timed_quiz_sittings where id=sitting and learner_id=auth.uid();
  if quiz is null then raise exception 'Attempt not found' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || quiz::text || ':' || auth.uid()::text,0));
  return public.finish_quiz_sitting(sitting);
end;
$$;

-- What the learner may see about their own attempts, following the quiz's result rules.
create function public.learner_quiz_results(quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; released boolean; reveal boolean; counted uuid; output jsonb := '[]';
  attempt record; details jsonb; entry jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not public.has_course_access(q.course_id) then return '[]'::jsonb; end if;
  released := public.quiz_results_released(quiz);
  reveal := public.quiz_answers_revealed(quiz, actor);
  counted := (public.quiz_counted_attempt(quiz, actor)).id;
  for attempt in select a.*, s.results from public.quiz_attempts a left join public.timed_quiz_sittings s on s.id=a.id
    where a.quiz_id=quiz and a.learner_id=actor order by a.submitted_at desc, a.id loop
    entry := jsonb_build_object('id',attempt.id,'submitted_at',attempt.submitted_at,'status',attempt.status,
      'released',released,'counted',attempt.id=counted,
      'release_at',case q.result_timing when 'release' then q.results_release_at when 'close' then q.closes_at end);
    if released and q.kind is distinct from 'survey' then
      if coalesce(q.show_score,true) then
        entry := entry || jsonb_build_object('score',attempt.score,'max_score',attempt.max_score,'percent',attempt.percent,
          'correct_count',attempt.correct_count,'question_count',attempt.question_count);
      end if;
      if q.kind='graded' and coalesce(q.show_pass_fail,true) then entry := entry || jsonb_build_object('passed',attempt.passed); end if;
      if coalesce(q.show_question_results,true) then
        if attempt.results is null then
          details := coalesce(attempt.question_feedback,'[]'::jsonb);
        else
          select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'prompt',r.value->'prompt','kind',r.value->'kind','marks',r.value->'marks','earned',r.value->'earned',
              'correct',r.value->'correct','pending',r.value->'pending','choices',r.value->'choices','answer',r.value->'answer',
              'feedback',r.value->'feedback',
              'correct_choices',case when reveal and q.show_correct_answers then r.value->'correct_choices' end,
              'number_answer',case when reveal and q.show_correct_answers then r.value->'number_answer' end,
              'explanation',case when reveal and q.show_explanations and r.value->>'explanation'<>'' then r.value->'explanation' end
            )) order by (r.value->>'index')::integer), '[]'::jsonb) into details from jsonb_each(attempt.results) r;
        end if;
        entry := entry || jsonb_build_object('questions',details);
      end if;
    end if;
    output := output || entry;
  end loop;
  return output;
end;
$$;

-- Quizzes the learner can see for one course, with their state.
create function public.learner_course_quizzes(course uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'kind',q.kind,'is_final',q.is_final,
    'module_title',q.module_title,'lesson_id',q.lesson_id,'instructions',q.instructions,
    'rules',case when q.show_rules then jsonb_strip_nulls(jsonb_build_object('pass_mode',q.pass_mode,'pass_percent',q.pass_percent,
      'pass_marks',q.pass_marks,'attempt_limit',q.attempt_limit,'cooldown_minutes',q.cooldown_minutes,'time_limit_minutes',q.time_limit_minutes,
      'result_timing',q.result_timing,'navigation',q.navigation,'score_policy',q.score_policy,'draw_count',q.draw_count,
      'opens_at',q.opens_at,'closes_at',q.closes_at,'negative_marking',q.negative_marking,'negative_ratio',q.negative_ratio,
      'tab_warning',q.tab_warning,
      'question_count',case when q.question_selection='random' then q.draw_count else
        (select count(*) from public.quiz_questions qq where qq.quiz_id=q.id and qq.active) end)) end)
    || public.quiz_state(q.id) order by q.is_final, q.position, q.title, q.id), '[]'::jsonb)
  from public.course_quizzes q where q.course_id=course and q.published and public.has_course_access(course);
$$;

-- 7. Staff tools: extra attempts, releasing results, marking text answers, reviewing attempts.
create function public.grant_quiz_attempts(quiz uuid, learner uuid, extra integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if extra is null or extra not between 1 and 20 then raise exception 'Give between 1 and 20 extra attempts' using errcode='22023'; end if;
  if not exists (select 1 from public.course_quizzes where id=quiz) then raise exception 'Quiz not found' using errcode='P0002'; end if;
  insert into public.quiz_attempt_grants(quiz_id,learner_id,extra_attempts,granted_by) values (quiz,learner,extra,auth.uid());
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),quiz,'quiz_attempt_grant','INSERT',jsonb_build_object('state','Extra quiz attempts','learner',learner,'extra',extra));
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    select learner,'assessment',q.course_id,format('You have %s more attempt%s at "%s".', extra, case when extra=1 then '' else 's' end, q.title)
    from public.course_quizzes q where q.id=quiz;
end;
$$;

create function public.release_quiz_results(quiz uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.course_quizzes%rowtype;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=quiz for update;
  if not found then raise exception 'Quiz not found' using errcode='P0002'; end if;
  if q.result_timing<>'release' then raise exception 'This quiz does not hold results for release' using errcode='22023'; end if;
  if q.results_release_at<=now() then return; end if;
  update public.course_quizzes set results_release_at=now() where id=quiz;
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    select distinct a.learner_id,'assessment',q.course_id,format('Results for "%s" are ready.', q.title)
    from public.quiz_attempts a where a.quiz_id=quiz;
end;
$$;

create function public.staff_grading_queue() returns table(attempt_id uuid, question_id uuid, course_id uuid, course_title text,
  quiz_id uuid, quiz_title text, learner_id uuid, learner_name text, prompt text, answer text, model_answer text, marks numeric,
  submitted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, r.key::uuid, q.course_id, c.title, q.id, q.title, a.learner_id,
    coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email), r.value->>'prompt', r.value->>'answer',
    r.value->>'model_answer', (r.value->>'marks')::numeric, a.submitted_at
  from public.quiz_attempts a join public.timed_quiz_sittings s on s.id=a.id
  join public.course_quizzes q on q.id=a.quiz_id join public.courses c on c.id=q.course_id
  join auth.users u on u.id=a.learner_id
  cross join lateral jsonb_each(s.results) r
  where public.is_course_staff() and a.status='pending_review' and (r.value->>'pending')::boolean
  order by a.submitted_at, a.id, (r.value->>'index')::integer;
$$;

create function public.grade_quiz_text_answer(attempt uuid, question uuid, earned numeric, feedback text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype; entry jsonb; total numeric; maximum numeric;
  still_pending boolean; did_pass boolean; right_count integer;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select * into s from public.timed_quiz_sittings where id=attempt for update;
  entry := s.results->(question::text);
  if entry is null or entry->>'kind'<>'short_text' then raise exception 'That answer is not waiting for marking' using errcode='22023'; end if;
  if earned is null or earned<0 or earned>(entry->>'marks')::numeric then
    raise exception 'Give between 0 and % marks', entry->>'marks' using errcode='22023';
  end if;
  if feedback is not null and char_length(feedback)>2000 then raise exception 'Feedback can be up to 2000 characters' using errcode='22023'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  entry := entry || jsonb_build_object('earned',earned,'pending',false,'correct',earned=(entry->>'marks')::numeric,
    'feedback',nullif(btrim(coalesce(feedback,'')),''),'marked_by',auth.uid(),'marked_at',now());
  s.results := jsonb_set(s.results, array[question::text], entry);
  update public.timed_quiz_sittings set results=s.results where id=attempt;
  select sum(coalesce((value->>'earned')::numeric,0)), sum((value->>'marks')::numeric), bool_or(coalesce((value->>'pending')::boolean,false)),
    count(*) filter (where (value->>'correct')::boolean)
    into total, maximum, still_pending, right_count from jsonb_each(s.results);
  total := greatest(total,0);
  did_pass := case when q.kind<>'graded' or still_pending then null when q.pass_mode='marks' then total>=q.pass_marks
    else total*100>=coalesce(q.pass_percent,101)*maximum end;
  update public.quiz_attempts set score=total, percent=round(total*100/nullif(maximum,0),2), correct_count=right_count,
    passed=did_pass, status=case when still_pending then 'pending_review' else 'graded' end,
    graded_at=case when still_pending then null else now() end where id=attempt;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),attempt,'quiz_text_answer','UPDATE',jsonb_build_object('state','Text answer marked','question',question,'marks',earned));
  if not still_pending then
    insert into public.learner_notifications(learner_id,kind,entity_id,message)
      select a.learner_id,'assessment',q.course_id,format('Your answers for "%s" have been marked.', q.title)
      from public.quiz_attempts a where a.id=attempt and public.quiz_results_released(q.id);
  end if;
end;
$$;

create function public.staff_quiz_attempts(quiz uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'learner_id',a.learner_id,
    'learner_name',coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email),'email',u.email,
    'submitted_at',a.submitted_at,'status',a.status,'score',a.score,'max_score',a.max_score,'percent',a.percent,'passed',a.passed,
    'focus_losses',s.focus_losses,'results',s.results,'feedback',a.question_feedback) order by a.submitted_at desc, a.id), '[]'::jsonb)
  from public.quiz_attempts a join auth.users u on u.id=a.learner_id left join public.timed_quiz_sittings s on s.id=a.id
  where a.quiz_id=quiz and public.is_course_staff();
$$;

-- 8. The original course-level functions keep working against each course's final quiz.
create or replace function public.can_take_quiz(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_course_access(course) and exists (
    select 1 from public.course_quizzes where course_id=course and is_final and published);
$$;

create or replace function public.read_course_quiz(course uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',q.id,'title',q.title,'pass_percent',q.pass_percent,'attempt_limit',q.attempt_limit,
    'time_limit_minutes',q.time_limit_minutes,'attempts_used',public.quiz_attempts_used(q.id,auth.uid()),
    'sitting_id',case when active.expires_at>now() then active.id end,'expires_at',active.expires_at,
    'remaining_ms',case when active.expires_at>now() then floor(extract(epoch from active.expires_at-now())*1000)::integer end,
    'grace_pending',coalesce(active.expires_at<=now(),false),'questions',case
      when q.time_limit_minutes is not null and (active.id is null or active.expires_at<=now()) then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id',item.id,'prompt',item.prompt,'choices',item.choices,
          'multiple',item.kind='multiple' or cardinality(item.correct_choices)>1) order by item.position,item.id)
        from public.quiz_questions item where item.quiz_id=q.id and item.active),'[]'::jsonb) end)
  from public.course_quizzes q left join lateral (
    select s.id,s.expires_at from public.timed_quiz_sittings s where s.quiz_id=q.id and s.learner_id=auth.uid()
      and s.publication_version=q.publication_version and s.expires_at+interval '30 seconds'>now() and s.submitted_at is null
      and not exists (select 1 from public.quiz_attempts a where a.id=s.id) order by s.expires_at desc,s.id limit 1
  ) active on true where q.course_id=course and q.is_final and public.can_take_quiz(course);
$$;

create or replace function public.start_timed_quiz(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare quiz uuid; limit_minutes integer;
begin
  if not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  select id, time_limit_minutes into quiz, limit_minutes from public.course_quizzes where course_id=course and is_final;
  if limit_minutes is null then raise exception 'Timed quiz unavailable' using errcode='22023'; end if;
  return public.start_quiz_attempt(quiz);
end;
$$;

create or replace function public.submit_course_quiz(course uuid, submission uuid, answers jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; picked uuid[]; normalized jsonb := '{}'; item record;
begin
  if not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  select * into q from public.course_quizzes where course_id=course and is_final;
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || q.id::text || ':' || actor::text,0));
  select * into q from public.course_quizzes where id=q.id for share;
  if not q.published or not public.can_take_quiz(course) then raise exception 'Quiz access required' using errcode='42501'; end if;
  if exists (select 1 from public.quiz_attempts where id=submission and learner_id=actor and quiz_id=q.id) then return submission; end if;
  if submission is null or jsonb_typeof(answers) is distinct from 'object' or length(answers::text)>30000 then
    raise exception 'Invalid answers' using errcode='22023';
  end if;
  if not exists (select 1 from public.timed_quiz_sittings where id=submission and learner_id=actor and quiz_id=q.id) then
    if q.time_limit_minutes is not null then
      raise exception 'The timed attempt has expired or was not started' using errcode='22023';
    end if;
    if public.quiz_attempts_used(q.id,actor)>=public.quiz_attempt_allowance(q.id,actor) then
      raise exception 'Attempt limit reached' using errcode='22023';
    end if;
    select array_agg(id order by position,id) into picked from public.quiz_questions where quiz_id=q.id and active;
    if picked is null then raise exception 'The quiz has no published questions' using errcode='22023'; end if;
    insert into public.timed_quiz_sittings(id,course_id,quiz_id,learner_id,publication_version,question_ids,choice_orders)
      values (submission,course,q.id,actor,q.publication_version,picked,'{}');
  end if;
  for item in select qq.* from public.quiz_questions qq join public.timed_quiz_sittings s on qq.id=any(s.question_ids)
    where s.id=submission loop
    if answers ? item.id::text then
      normalized := normalized || jsonb_build_object(item.id::text, to_jsonb(array(
        select distinct value::integer from jsonb_array_elements_text(case when jsonb_typeof(answers->(item.id::text))='array'
          then answers->(item.id::text) else '[]'::jsonb end) entries(value)
        where value ~ '^[0-9]{1,2}$' and value::integer between 1 and cardinality(item.choices) order by 1)));
    end if;
  end loop;
  update public.timed_quiz_sittings set answers=normalized where id=submission and submitted_at is null;
  return public.finish_quiz_sitting(submission);
end;
$$;

create or replace function public.learner_course_overview() returns table(course_id uuid, title text, granted_at timestamptz,
  total_lessons bigint, completed_lessons bigint, continue_lesson uuid, quiz_pending boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,c.title,e.granted_at,stats.total,stats.completed,coalesce(recent.lesson_id,first_lesson.id),
    exists (select 1 from public.course_quizzes q where q.course_id=c.id and q.published and coalesce(q.kind,'graded')='graded'
      and public.quiz_attempts_used(q.id,e.learner_id)<public.quiz_attempt_allowance(q.id,e.learner_id)
      and not coalesce((public.quiz_counted_attempt(q.id,e.learner_id)).passed,false))
  from public.course_enrolments e join public.courses c on c.id=e.course_id
  cross join lateral (
    select count(*) total,count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at) completed
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=e.learner_id
    where l.course_id=c.id and l.published and not l.is_special
  ) stats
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

-- Word import into a chosen quiz. The older course-level call imports into the final quiz.
create function public.import_quiz_file(quiz uuid, request_id uuid, filename text, import_mode text, questions jsonb,
  marks numeric) returns integer
language plpgsql security definer set search_path = '' as $$
declare live boolean; course uuid; existing_count integer; max_position integer; qty integer; prior public.quiz_word_imports%rowtype; item record;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if request_id is null or filename is null or char_length(filename) not between 6 and 200 or filename !~* '\.docx$'
    or import_mode is null or import_mode not in ('append','replace') or jsonb_typeof(questions) is distinct from 'array'
    or length(questions::text)>300000 then raise exception 'Invalid Word quiz import' using errcode='22023'; end if;
  if marks is null or marks<=0 or marks>1000 then raise exception 'Choose the marks for each imported question' using errcode='22023'; end if;
  qty := jsonb_array_length(questions);
  if qty not between 1 and 100 then raise exception 'Import between 1 and 100 questions' using errcode='22023'; end if;
  select published, course_id into live, course from public.course_quizzes where id=quiz for update;
  if not found then raise exception 'Save a draft quiz before importing' using errcode='P0002'; end if;
  select * into prior from public.quiz_word_imports r where r.request_id=import_quiz_file.request_id;
  if found then
    if prior.actor_id=auth.uid() and prior.quiz_id=quiz then return prior.imported_count; end if;
    raise exception 'Import request already exists' using errcode='22023';
  end if;
  if live then raise exception 'Unpublish the quiz before importing questions' using errcode='22023'; end if;
  if import_mode='append' then
    select count(*),coalesce(max(position),0) into existing_count,max_position from public.quiz_questions where quiz_id=quiz;
    if existing_count+qty>100 then raise exception 'The import would exceed 100 questions' using errcode='22023'; end if;
    if max_position+qty>100 then
      with ranked as (select q.id,row_number() over (order by q.position,q.id)::integer as new_position
        from public.quiz_questions q where q.quiz_id=quiz)
      update public.quiz_questions q set position=r.new_position from ranked r where q.id=r.id and q.position<>r.new_position;
      max_position := existing_count;
    end if;
  else
    delete from public.quiz_questions where quiz_id=quiz;
    max_position := 0;
  end if;
  for item in select data,ordinality from jsonb_array_elements(questions) with ordinality as entries(data,ordinality) loop
    begin
      insert into public.quiz_questions(quiz_id,course_id,prompt,choices,correct_choices,position,marks)
      values (quiz,course,item.data->>'prompt',
        array(select option from jsonb_array_elements_text(item.data->'choices') option),
        array(select answer::integer from jsonb_array_elements_text(item.data->'correct_choices') answer),
        max_position+item.ordinality, marks);
    exception when data_exception or integrity_constraint_violation or raise_exception then
      raise exception 'Question %: check the text, choices and answers', item.ordinality using errcode='22023';
    end;
  end loop;
  insert into public.quiz_word_imports(request_id,course_id,quiz_id,actor_id,imported_count) values (request_id,course,quiz,auth.uid(),qty);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),course,'quiz_word_import','INSERT',
      jsonb_build_object('state','Word questions imported','filename',filename,'questions',qty,'mode',import_mode,'quiz',quiz));
  return qty;
end;
$$;

create or replace function public.import_quiz_questions(course uuid, request_id uuid, filename text, import_mode text, questions jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare quiz uuid;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select id into quiz from public.course_quizzes where course_id=course and is_final;
  if quiz is null then raise exception 'Save a draft quiz before importing' using errcode='P0002'; end if;
  return public.import_quiz_file(quiz, request_id, filename, import_mode, questions, 1);
end;
$$;

-- 9. Results stay hidden from the attempts table until the quiz releases them.
alter policy own_quiz_attempts on public.quiz_attempts
  using (learner_id=(select auth.uid()) and public.quiz_results_released(quiz_id));

create or replace function public.notify_learner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare quiz_title text; visible boolean;
begin
  if tg_table_name='profiles' then
    insert into public.learner_notifications(learner_id,kind,message) values (new.id,'account','Your Worxana account was created.');
  elsif tg_table_name='course_enrolments' then
    if new.revoked_at is null then
      insert into public.learner_notifications(learner_id,kind,entity_id,message)
        values (new.learner_id,'enrolment',new.course_id,'Course access is ready.');
    end if;
  elsif tg_table_name='course_orders' then
    if new.status is distinct from old.status and new.status in ('paid','failed','cancelled','refunded') then
      insert into public.learner_notifications(learner_id,kind,entity_id,message) values (new.learner_id,'payment',new.id,
        case new.status when 'paid' then 'Worxana confirmed your payment. Course access is awaiting approval.'
          when 'failed' then 'Your order was marked as a failed payment.'
          when 'refunded' then 'Worxana recorded a full refund.' else 'Your order was cancelled.' end);
    end if;
  elsif tg_table_name='quiz_attempts' then
    select q.title, public.quiz_results_released(q.id) into quiz_title, visible from public.course_quizzes q where q.id=new.quiz_id;
    insert into public.learner_notifications(learner_id,kind,entity_id,message) values (new.learner_id,'assessment',new.course_id,
      case when new.status='pending_review' then format('Your answers for "%s" were submitted and are waiting to be marked.', quiz_title)
        when not visible or new.passed is null then format('Your answers for "%s" were submitted.', quiz_title)
        when new.passed then 'Your quiz was scored and you passed.'
        else 'Your quiz was scored. Review the results before your next attempt.' end);
  end if;
  return new;
end;
$$;

-- Certificates look at each course's final quiz and the score that counts.
create or replace function public.issue_course_certificate(course uuid, learner uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := coalesce(learner,auth.uid());
  certification uuid;
  rules public.courses%rowtype;
  total_lessons bigint; done_lessons bigint;
  total_sessions bigint; attended bigint;
  final_quiz public.course_quizzes%rowtype;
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
  select * into final_quiz from public.course_quizzes where course_id=course and is_final;
  if (rules.certificate_lessons>0 and (total_lessons=0 or done_lessons*100<rules.certificate_lessons*total_lessons))
    or (rules.certificate_attendance>0 and (total_sessions=0 or attended*100<rules.certificate_attendance*total_sessions))
    or (rules.certificate_quiz='required' and final_quiz.first_published_at is null)
    or (rules.certificate_quiz<>'none' and final_quiz.first_published_at is not null
      and not coalesce((public.quiz_counted_attempt(final_quiz.id,target)).passed,false)) then
    raise exception 'Certificate requirements are incomplete' using errcode='22023';
  end if;
  insert into public.course_certificates(course_id,learner_id,learner_name,course_title)
    select rules.id,target,left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1),'Learner'),120),rules.title
    from auth.users u where u.id=target returning id into certification;
  return certification;
end;
$$;

-- 10. Question images live in a private bucket; learners read them only for quizzes they can take.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('quiz-media','quiz-media',false,2097152,array['image/jpeg','image/png','image/webp','image/gif']);
create policy staff_manage_quiz_media on storage.objects for insert to authenticated
  with check (bucket_id='quiz-media' and (select public.is_course_staff()));
create policy staff_update_quiz_media on storage.objects for update to authenticated
  using (bucket_id='quiz-media' and (select public.is_course_staff()))
  with check (bucket_id='quiz-media' and (select public.is_course_staff()));
create policy quiz_media_access on storage.objects for select to authenticated
  using (bucket_id='quiz-media' and ((select public.is_course_staff()) or exists (
    select 1 from public.quiz_questions qq join public.course_quizzes q on q.id=qq.quiz_id
    where qq.image_path=storage.objects.name and q.published and public.has_course_access(q.course_id))));

-- 11. Function access.
revoke all on function public.prepare_course_quiz(), public.fill_quiz_reference(),
  public.quiz_setup_missing(public.course_quizzes), public.quiz_question_problems(public.course_quizzes),
  public.quiz_attempt_allowance(uuid,uuid), public.quiz_attempts_used(uuid,uuid), public.quiz_results_released(uuid),
  public.quiz_counted_attempt(uuid,uuid), public.learner_lessons_done(uuid,uuid,text), public.open_quiz_sitting(uuid,uuid),
  public.quiz_state(uuid), public.start_quiz_attempt(uuid),
  public.grade_quiz_answer(public.quiz_questions,jsonb,public.course_quizzes),
  public.quiz_answer_shape(public.quiz_questions,jsonb), public.quiz_answers_revealed(uuid,uuid), public.read_quiz_attempt(uuid),
  public.quiz_instant_feedback(public.quiz_questions,jsonb,jsonb,public.course_quizzes,uuid),
  public.save_quiz_answer(uuid,uuid,jsonb,boolean), public.advance_quiz_question(uuid), public.record_quiz_focus_loss(uuid),
  public.finish_quiz_sitting(uuid,boolean),
  public.submit_quiz_attempt(uuid), public.learner_quiz_results(uuid), public.learner_course_quizzes(uuid),
  public.grant_quiz_attempts(uuid,uuid,integer), public.release_quiz_results(uuid), public.staff_grading_queue(),
  public.grade_quiz_text_answer(uuid,uuid,numeric,text), public.staff_quiz_attempts(uuid),
  public.import_quiz_file(uuid,uuid,text,text,jsonb,numeric) from public, anon;
grant execute on function public.quiz_setup_missing(public.course_quizzes), public.quiz_question_problems(public.course_quizzes),
  public.quiz_results_released(uuid), public.quiz_state(uuid), public.start_quiz_attempt(uuid), public.read_quiz_attempt(uuid),
  public.save_quiz_answer(uuid,uuid,jsonb,boolean), public.advance_quiz_question(uuid), public.record_quiz_focus_loss(uuid),
  public.submit_quiz_attempt(uuid),
  public.learner_quiz_results(uuid), public.learner_course_quizzes(uuid), public.grant_quiz_attempts(uuid,uuid,integer),
  public.release_quiz_results(uuid), public.staff_grading_queue(), public.grade_quiz_text_answer(uuid,uuid,numeric,text),
  public.staff_quiz_attempts(uuid), public.import_quiz_file(uuid,uuid,text,text,jsonb,numeric) to authenticated;
