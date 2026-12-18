-- Practice sets. A practice set is a quiz of kind 'practice' that lives in the Practice section,
-- not inside a course page. The Admin marks each set as free (every signed-in learner) or
-- course-only (learners with access to one chosen course). Free sets belong to no course.
-- They share the quiz engine, the question editor and the attempt history with course quizzes.

-- 1. Shape. A quiz without a course is a practice set. Practice sets never carry course_id, so no
-- course quiz list, certificate rule or setup checklist can pick one up. A course-only set names its
-- course in practice_course_id. Who can use a set stays empty in a draft until the Admin chooses.
alter table public.course_quizzes
  add column practice_audience text check (practice_audience in ('free','course')),
  add column practice_course_id uuid references public.courses(id) on delete restrict,
  add column practice_topic text check (practice_topic is null or char_length(btrim(practice_topic)) between 1 and 60),
  add column unlimited_attempts boolean;
alter table public.course_quizzes alter column course_id drop not null;
alter table public.quiz_questions alter column course_id drop not null;
alter table public.quiz_attempts alter column course_id drop not null;
alter table public.timed_quiz_sittings alter column course_id drop not null;
alter table public.quiz_word_imports alter column course_id drop not null;
alter table public.course_quizzes
  add constraint practice_set_shape check (
    (course_id is not null and practice_audience is null and practice_course_id is null and practice_topic is null
      and unlimited_attempts is not true)
    or (course_id is null and kind='practice' and is_final is false
      and (practice_course_id is not null) = coalesce(practice_audience='course', false)));
create index practice_set_list on public.course_quizzes (practice_topic, title) where course_id is null;
create index practice_set_course on public.course_quizzes (practice_course_id) where practice_course_id is not null;

-- 2. One access rule for every learner-facing quiz function.
create function public.can_use_quiz(quiz uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when q.course_id is not null then public.has_course_access(q.course_id)
      when q.practice_audience='free' then public.is_active_account()
      when q.practice_audience='course' then public.has_course_access(q.practice_course_id)
      else false end
    from public.course_quizzes q where q.id=quiz), false);
$$;

-- 3. Keeping practice sets consistent.
create or replace function public.prepare_course_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and new.course_id is distinct from old.course_id then
    raise exception 'A quiz cannot move to another course' using errcode='22023';
  end if;
  if new.course_id is null then
    new.is_final := false;
    new.lesson_id := null;
    new.module_title := null;
    if new.practice_audience='free' then new.practice_course_id := null; end if;
    if new.unlimited_attempts then new.attempt_limit := null; end if;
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

create or replace function public.fill_quiz_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.quiz_id is null then
    select q.id into new.quiz_id from public.course_quizzes q where q.course_id=new.course_id and q.is_final;
    if new.quiz_id is null then raise exception 'Choose a quiz' using errcode='22023'; end if;
  else
    select q.course_id into new.course_id from public.course_quizzes q where q.id=new.quiz_id;
    if not found then raise exception 'Choose a quiz' using errcode='22023'; end if;
  end if;
  if tg_table_name='quiz_questions' then
    if new.kind is null then
      new.kind := case when cardinality(new.correct_choices)>1 then 'multiple' else 'single' end;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.quiz_setup_missing(quiz public.course_quizzes) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when quiz.kind is null then 'Quiz type' end,
    case when quiz.course_id is null and quiz.practice_topic is null then 'Topic' end,
    case when quiz.course_id is null and quiz.practice_audience is null then 'Who can use it' end,
    case when quiz.kind='graded' and quiz.pass_mode is null then 'Pass mark type' end,
    case when quiz.kind='graded' and quiz.pass_mode='percent' and quiz.pass_percent is null then 'Pass mark (%)' end,
    case when quiz.kind='graded' and quiz.pass_mode='marks' and quiz.pass_marks is null then 'Pass mark (marks)' end,
    case when quiz.attempt_limit is null and quiz.unlimited_attempts is not true then 'Attempts allowed' end,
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

-- Practice gives feedback automatically, so text answers that need a marker are not allowed.
create or replace function public.quiz_question_problems(quiz public.course_quizzes) returns text[]
language sql stable security definer set search_path = '' as $$
  with settings as (select quiz.kind, quiz.question_selection, quiz.draw_count, quiz.course_id is null as practice),
  pool as (select qq.* from public.quiz_questions qq where qq.quiz_id=quiz.id and qq.active)
  select array_remove(array[
    case when not exists (select 1 from pool) then 'Add an active question' end,
    case when (select kind from settings)<>'survey' and exists (select 1 from pool p
      where p.kind in ('single','multiple','true_false') and cardinality(p.correct_choices)=0) then 'Mark the correct answer for every choice question' end,
    case when (select kind from settings)<>'survey' and exists (select 1 from pool p where p.kind='number' and p.number_answer is null)
      then 'Give the answer for every number question' end,
    case when (select kind from settings)='survey' and exists (select 1 from pool p where p.kind='number')
      then 'Surveys cannot use number questions' end,
    case when (select practice from settings) and exists (select 1 from pool p where p.kind='short_text')
      then 'Practice sets check answers automatically, so change or remove the text questions' end,
    case when (select question_selection from settings)='random' and (select draw_count from settings)>(select count(*) from pool)
      then 'The random draw is larger than the question bank' end
  ], null);
$$;

create or replace function public.quiz_attempt_allowance(quiz uuid, learner uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when q.unlimited_attempts then 100000 else coalesce(q.attempt_limit,0) + coalesce((select sum(g.extra_attempts)::integer
    from public.quiz_attempt_grants g where g.quiz_id=quiz and g.learner_id=learner),0) end
  from public.course_quizzes q where q.id=quiz;
$$;

-- Practice rounds send no notifications and never feed certificates.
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
    if new.course_id is null then return new; end if;
    select q.title, public.quiz_results_released(q.id) into quiz_title, visible from public.course_quizzes q where q.id=new.quiz_id;
    if new.status is distinct from 'pending_review' and visible and new.passed is not null
      and not exists (select from public.courses where id=new.course_id and notify_results) then return new; end if;
    insert into public.learner_notifications(learner_id,kind,entity_id,dedupe_key,message)
    values (new.learner_id,'assessment',new.course_id,'attempt:'||new.id,
      case when new.status='pending_review' then format('Your answers for "%s" were submitted and are waiting to be marked.', quiz_title)
        when not visible or new.passed is null then format('Your answers for "%s" were submitted.', quiz_title)
        when new.passed then 'Your quiz was scored and you passed.'
        else 'Your quiz was scored. Review the results before your next attempt.' end) on conflict do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.auto_certificate_after_progress() returns trigger
language plpgsql security definer set search_path = '' as $$
declare learner record;
begin
  if tg_table_name='lesson_progress' then
    if new.completed_at is not null then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='course_attendance' then
    if new.present then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='quiz_attempts' then
    if new.status='graded' and new.course_id is not null then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='course_quizzes' then
    if new.course_id is not null and new.results_release_at is not null
      and new.results_release_at<=now() and old.results_release_at is distinct from new.results_release_at then
      for learner in select distinct a.learner_id from public.quiz_attempts a where a.quiz_id=new.id and a.status='graded' loop
        perform public.try_auto_certificate(new.course_id, learner.learner_id);
      end loop;
    end if;
  end if;
  return null;
end;
$$;

-- 4. Imports into a free set store their pictures under "practice/" instead of a course id.
create or replace function public.append_quiz_import(quiz uuid, request_id uuid, filename text, questions jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  course uuid; live boolean; existing_count int; qty int; prior public.quiz_word_imports%rowtype;
  item record; media text; ext text; correct integer[]; points numeric; prefix text;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if request_id is null or filename is null or char_length(filename) not between 5 and 200 or filename !~* '\.(docx|pdf)$'
    or jsonb_typeof(questions) is distinct from 'array' or length(questions::text)>400000
  then raise exception 'Invalid quiz import' using errcode='22023'; end if;
  qty := jsonb_array_length(questions);
  if qty not between 1 and 100 then raise exception 'Import between 1 and 100 questions' using errcode='22023'; end if;
  select q.published,q.course_id into live,course from public.course_quizzes q where q.id=quiz for update;
  if not found then raise exception 'Open a draft quiz to import' using errcode='P0002'; end if;
  select * into prior from public.quiz_word_imports r where r.request_id=append_quiz_import.request_id;
  if found then
    if prior.actor_id=auth.uid() and prior.quiz_id=quiz then return prior.imported_count; end if;
    raise exception 'Import request already exists' using errcode='22023';
  end if;
  if live then raise exception 'Unpublish the quiz before importing questions' using errcode='22023'; end if;
  select count(*) into existing_count from public.quiz_questions q where q.quiz_id=quiz;
  if existing_count+qty>100 then raise exception 'The import would exceed 100 questions' using errcode='22023'; end if;
  with ranked as (select q.id,row_number() over (order by q.position,q.id)::integer as pos
    from public.quiz_questions q where q.quiz_id=quiz)
  update public.quiz_questions q set position=r.pos from ranked r where q.id=r.id and q.position<>r.pos;
  ext := lower(substring(filename from '\.([^.]+)$'));
  prefix := '^' || coalesce(course::text,'practice') || '/' || quiz || '/' || auth.uid() || '/' || request_id || '/[1-9][0-9]{0,2}\.(webp|png)$';
  for item in select data,ordinality from jsonb_array_elements(questions) with ordinality as entries(data,ordinality) loop
    media := item.data->>'image_path';
    points := (item.data->>'marks')::numeric;
    correct := array(select answer::int from jsonb_array_elements_text(item.data->'correct_choices') answer);
    if cardinality(correct)=0 or points is null or points not between 0.01 and 1000 or points<>round(points,2)
      or (media is not null and (media !~ prefix or not exists(select from storage.objects where bucket_id='quiz-media' and name=media)))
    then raise exception 'Check question %',item.ordinality using errcode='22023'; end if;
    insert into public.quiz_questions(quiz_id,course_id,prompt,choices,correct_choices,position,marks,image_path)
    values (quiz,course,item.data->>'prompt',array(select option from jsonb_array_elements_text(item.data->'choices') option),
      correct,existing_count+item.ordinality,points,media);
  end loop;
  insert into public.quiz_word_imports(request_id,course_id,quiz_id,actor_id,imported_count,file_type)
    values (request_id,course,quiz,auth.uid(),qty,ext);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values(auth.uid(),coalesce(course,quiz),'quiz_word_import','INSERT',jsonb_build_object('state','Questions imported',
      'filename',filename,'file_type',ext,'questions',qty,'mode','append','quiz',quiz));
  return qty;
end;
$$;

create or replace function public.quiz_attempt_banner(sitting uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('points',sum(qq.marks),'category',coalesce(c.category,q.practice_topic),'minutes',q.time_limit_minutes)
    from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
      left join public.courses c on c.id=q.course_id
      join public.quiz_questions qq on qq.quiz_id=q.id and qq.id=any(s.question_ids)
    where s.id=sitting and s.learner_id=auth.uid() and s.submitted_at is null and q.published
      and public.can_use_quiz(q.id) and public.is_active_account()
    group by c.category,q.practice_topic,q.time_limit_minutes
$$;

-- Course pages list course quizzes only. Practice sets appear in the Practice section.
create or replace function public.learner_course_quizzes(course uuid) returns jsonb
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

-- 5. The learner quiz functions check access through can_use_quiz, so free sets work without a course.
CREATE OR REPLACE FUNCTION public.quiz_state(quiz uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; used integer; allowed integer;
  last_at timestamptz; progress jsonb; counted public.quiz_attempts; sitting uuid; base jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not q.published or not public.can_use_quiz(q.id) then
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
$function$;

CREATE OR REPLACE FUNCTION public.start_quiz_attempt(quiz uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; state_info jsonb; sitting uuid; picked uuid[]; orders jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not public.can_use_quiz(q.id) then raise exception 'Quiz access required' using errcode='42501'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.read_quiz_attempt(sitting uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype; items jsonb; visible integer;
begin
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  if not public.can_use_quiz(q.id) then raise exception 'Quiz access required' using errcode='42501'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.save_quiz_answer(sitting uuid, question uuid, answer jsonb, advance boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype;
  item public.quiz_questions%rowtype; slot integer; shaped jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('sitting:' || sitting::text,0));
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor for update;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  if not public.can_use_quiz(q.id) then raise exception 'Quiz access required' using errcode='42501'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.finish_quiz_sitting(sitting uuid, grace boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype;
  snapshot jsonb := '{}'; item record; current_question public.quiz_questions; graded jsonb; scored jsonb; total numeric := 0; maximum numeric := 0;
  right_count integer := 0; pending boolean := false; feedback jsonb := '[]'; result_percent numeric; did_pass boolean;
begin
  select * into s from public.timed_quiz_sittings where id=sitting and learner_id=actor for update;
  if not found then raise exception 'Attempt not found' using errcode='42501'; end if;
  if exists (select 1 from public.quiz_attempts a where a.id=sitting) then return sitting; end if;
  select * into q from public.course_quizzes where id=s.quiz_id for share;
  if not q.published or not public.can_use_quiz(q.id) then raise exception 'Quiz access required' using errcode='42501'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.learner_quiz_results(quiz uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; released boolean; reveal boolean; counted uuid; output jsonb := '[]';
  attempt record; details jsonb; entry jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or not public.can_use_quiz(q.id) then return '[]'::jsonb; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.can_read_quiz_picture(path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.is_active_account() and exists(
    select from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
      join public.quiz_questions qq on qq.quiz_id=q.id and qq.id=any(s.question_ids)
     where s.learner_id=auth.uid() and s.submitted_at is null and q.published and qq.active
       and (s.expires_at is null or s.expires_at>now()) and qq.image_path=path
       and (q.navigation<>'forward' or array_position(s.question_ids,qq.id)<=s.current_index+1)
       and public.can_use_quiz(q.id)
  )
$function$;

-- 6. Practice for learners.
create function public.practice_question_count(quiz public.course_quizzes) returns bigint
language sql stable security definer set search_path = '' as $$
  select case when quiz.question_selection='random' then quiz.draw_count::bigint
    else (select count(*) from public.quiz_questions qq where qq.quiz_id=quiz.id and qq.active) end;
$$;

-- Sets this learner may use, with their own best score and last round.
create function public.learner_practice_sets() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'topic',q.practice_topic,
      'audience',q.practice_audience,'course_id',q.practice_course_id,'course_title',c.title,'instructions',q.instructions,
      'question_count',public.practice_question_count(q),'unlimited',coalesce(q.unlimited_attempts,false),
      'time_limit_minutes',q.time_limit_minutes,'feedback',q.result_timing,
      'best_percent',mine.best,'last_practised',mine.last_at,'rounds',coalesce(mine.rounds,0))
    || public.quiz_state(q.id) order by q.practice_topic, q.title, q.id), '[]'::jsonb)
  from public.course_quizzes q left join public.courses c on c.id=q.practice_course_id
  left join lateral (select max(a.percent) best, max(a.submitted_at) last_at, count(*) rounds from public.quiz_attempts a
    where a.quiz_id=q.id and a.learner_id=auth.uid()) mine on true
  where q.course_id is null and q.published and public.can_use_quiz(q.id);
$$;

-- Free sets for the public Practice page. Titles and counts only.
create function public.public_practice_sets() returns table(id uuid, title text, topic text, question_count bigint)
language sql stable security definer set search_path = '' as $$
  select q.id, q.title, q.practice_topic, public.practice_question_count(q)
  from public.course_quizzes q where q.practice_audience='free' and q.published
  order by q.practice_topic, q.title, q.id limit 200;
$$;

-- A round of only the questions missed in an earlier round. It counts as a round like any other.
create function public.start_practice_round(quiz uuid, previous uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); q public.course_quizzes%rowtype; state_info jsonb; sitting uuid; picked uuid[]; orders jsonb;
begin
  select * into q from public.course_quizzes where id=quiz;
  if not found or q.course_id is not null or not public.can_use_quiz(quiz) then
    raise exception 'Practice access required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('quiz:' || quiz::text || ':' || actor::text,0));
  select * into q from public.course_quizzes where id=quiz for share;
  state_info := public.quiz_state(quiz);
  if state_info->>'state'='in_progress' then return (state_info->>'sitting_id')::uuid; end if;
  if state_info->>'state'<>'ready' then
    raise exception '%', case state_info->>'state' when 'no_attempts' then 'Attempt limit reached'
      when 'cooldown' then 'Wait before your next attempt' else 'This practice set is not available' end using errcode='22023';
  end if;
  select array_agg(qq.id order by (r.value->>'index')::integer) into picked
  from public.timed_quiz_sittings s cross join lateral jsonb_each(s.results) r
  join public.quiz_questions qq on qq.id=r.key::uuid and qq.quiz_id=quiz and qq.active
  where s.id=previous and s.learner_id=actor and s.quiz_id=quiz and s.submitted_at is not null
    and not coalesce((r.value->>'correct')::boolean, false);
  if picked is null then raise exception 'There are no missed questions to practise' using errcode='22023'; end if;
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

-- The end-of-round screen: score, time taken and each question, answers only if the set shows them.
create function public.learner_practice_round(sitting uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',a.id,'quiz_id',a.quiz_id,'score',a.score,'max_score',a.max_score,'percent',a.percent,
    'correct_count',a.correct_count,'question_count',a.question_count,'submitted_at',a.submitted_at,
    'seconds',greatest(0,floor(extract(epoch from a.submitted_at-s.started_at)))::integer,
    'questions',(select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.key,'prompt',r.value->'prompt',
        'kind',r.value->'kind','correct',coalesce((r.value->>'correct')::boolean,false),'choices',r.value->'choices','answer',r.value->'answer',
        'correct_choices',case when q.show_correct_answers then r.value->'correct_choices' end,
        'number_answer',case when q.show_correct_answers then r.value->'number_answer' end,
        'explanation',case when q.show_explanations and r.value->>'explanation'<>'' then r.value->'explanation' end))
      order by (r.value->>'index')::integer), '[]'::jsonb) from jsonb_each(s.results) r))
  from public.quiz_attempts a join public.timed_quiz_sittings s on s.id=a.id join public.course_quizzes q on q.id=a.quiz_id
  where a.id=sitting and a.learner_id=auth.uid() and q.course_id is null and public.can_use_quiz(q.id);
$$;

-- 7. Practice for staff: the list with questions, rounds and the average score.
create function public.staff_practice_sets() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'topic',q.practice_topic,'audience',q.practice_audience,
      'course_id',q.practice_course_id,'course_title',c.title,'published',q.published,
      'questions',(select count(*) from public.quiz_questions qq where qq.quiz_id=q.id and qq.active),
      'attempts',coalesce(stats.attempts,0),'average',stats.average)
    order by q.practice_topic nulls first, q.title, q.id), '[]'::jsonb)
  from public.course_quizzes q left join public.courses c on c.id=q.practice_course_id
  left join lateral (select count(*) attempts, round(avg(a.percent),1) average from public.quiz_attempts a where a.quiz_id=q.id) stats on true
  where q.course_id is null and public.is_course_staff();
$$;

revoke all on function public.can_use_quiz(uuid), public.practice_question_count(public.course_quizzes),
  public.learner_practice_sets(), public.public_practice_sets(), public.start_practice_round(uuid,uuid),
  public.learner_practice_round(uuid), public.staff_practice_sets() from public, anon;
grant execute on function public.learner_practice_sets(), public.public_practice_sets(), public.start_practice_round(uuid,uuid),
  public.learner_practice_round(uuid), public.staff_practice_sets() to authenticated;
grant execute on function public.public_practice_sets() to anon;

-- 8. Extra rounds on a practice set notify the learner with a link to the set.
alter table public.learner_notifications drop constraint learner_notifications_kind_check;
alter table public.learner_notifications add constraint learner_notifications_kind_check check (kind = any (array['account',
  'enrolment','payment','assessment','coupon','certificate','certificate_request','batch','class','lesson','access','practice']));

create or replace function public.grant_quiz_attempts(quiz uuid, learner uuid, extra integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if extra is null or extra not between 1 and 20 then raise exception 'Give between 1 and 20 extra attempts' using errcode='22023'; end if;
  if not exists (select 1 from public.course_quizzes where id=quiz) then raise exception 'Quiz not found' using errcode='P0002'; end if;
  insert into public.quiz_attempt_grants(quiz_id,learner_id,extra_attempts,granted_by) values (quiz,learner,extra,auth.uid());
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),quiz,'quiz_attempt_grant','INSERT',jsonb_build_object('state','Extra quiz attempts','learner',learner,'extra',extra));
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    select learner, case when q.course_id is null then 'practice' else 'assessment' end, coalesce(q.course_id,q.id),
      case when q.course_id is null then format('You have %s more round%s at "%s".', extra, case when extra=1 then '' else 's' end, q.title)
        else format('You have %s more attempt%s at "%s".', extra, case when extra=1 then '' else 's' end, q.title) end
    from public.course_quizzes q where q.id=quiz;
end;
$$;
