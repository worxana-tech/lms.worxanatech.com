-- Restrict account status reads to fields needed by the app. Staff history remains in the audit log.
revoke select on public.profiles from authenticated;
grant select(id,role,deactivated_at) on public.profiles to authenticated;

create or replace function public.start_timed_quiz(course uuid) returns uuid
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
    and s.publication_version=settings.publication_version and s.expires_at+interval '30 seconds'>clock_timestamp()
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

create or replace function public.read_course_quiz(course uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title',q.title,'pass_percent',q.pass_percent,'attempt_limit',q.attempt_limit,
    'time_limit_minutes',q.time_limit_minutes,'attempts_used',public.quiz_slots_used(course,auth.uid(),q.publication_version),
    'sitting_id',case when active.expires_at>now() then active.id end,'expires_at',active.expires_at,
    'remaining_ms',case when active.expires_at>now() then floor(extract(epoch from active.expires_at-now())*1000)::integer end,
    'grace_pending',coalesce(active.expires_at<=now(),false),'questions',case
      when q.time_limit_minutes is not null and (active.id is null or active.expires_at<=now()) then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id',item.id,'prompt',item.prompt,'choices',item.choices,
          'multiple',cardinality(item.correct_choices)>1) order by item.position,item.id)
        from public.quiz_questions item where item.course_id=course and item.active),'[]'::jsonb) end)
  from public.course_quizzes q left join lateral (
    select s.id,s.expires_at from public.timed_quiz_sittings s where s.course_id=q.course_id and s.learner_id=auth.uid()
      and s.publication_version=q.publication_version and s.expires_at+interval '30 seconds'>now()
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
      and learner_id=actor and publication_version=assessment.publication_version and expires_at+interval '30 seconds'>clock_timestamp()) then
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

create or replace function public.audit_material_change() returns trigger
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
    details := jsonb_strip_nulls(jsonb_build_object('course',new.course_id,'lesson',new.lesson_id,
      'marked_at',new.marked_at,'before',case when tg_op='UPDATE' then case when old.present then 'Present' else 'Absent' end end,
      'after',case when new.present then 'Present' else 'Absent' end,'reason',new.correction_reason));
  elsif tg_table_name='course_certificates' then
    subject := new.id;
    details := jsonb_build_object('course',new.course_id,'learner',new.learner_id,'state',case when new.revoked_at is null then 'Issued' else 'Revoked' end,
      'reason',new.revocation_reason);
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (auth.uid(),subject,tg_argv[0],tg_op,details);
  return new;
end;
$$;
