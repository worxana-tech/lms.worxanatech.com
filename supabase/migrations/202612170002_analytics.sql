-- Analytics (PR E). Every number is counted here and returned finished; pages never load raw rows to count.
-- Staff functions check is_course_staff() (Admin and Super Admin manage every course today; there is no
-- per-course staff assignment). Revenue checks is_super_admin(). Learners read only their own report.
-- Dates are IST calendar days; a period runs from IST midnight to IST midnight.

-- Indexes for the date-range questions below.
create index if not exists lesson_progress_completed on public.lesson_progress (completed_at, course_id) where completed_at is not null;
create index if not exists lesson_progress_viewed on public.lesson_progress (viewed_at, course_id);
create index if not exists lesson_progress_course_lesson on public.lesson_progress (course_id, lesson_id, learner_id);
create index if not exists quiz_attempts_submitted on public.quiz_attempts (submitted_at, quiz_id);
create index if not exists course_enrolments_granted on public.course_enrolments (granted_at, course_id);
create index if not exists course_attendance_lesson on public.course_attendance (lesson_id, learner_id, present);
create index if not exists course_attendance_course_learner on public.course_attendance (course_id, learner_id, present);
create index if not exists timed_quiz_sittings_submitted on public.timed_quiz_sittings (submitted_at, quiz_id) where submitted_at is not null;

-- The period, the previous period of the same length, and the course a batch belongs to.
create function public.analytics_window(from_date date, to_date date, course uuid, batch uuid)
returns table(w_start timestamptz, w_end timestamptz, p_start timestamptz, scope_course uuid, scope_batch uuid)
language plpgsql stable security definer set search_path = '' rows 1 as $$
declare chosen uuid := course;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if from_date is null or to_date is null or to_date<from_date or to_date-from_date>400 then
    raise exception 'Choose a date range of up to 400 days' using errcode='22023';
  end if;
  if batch is not null then
    select b.course_id into chosen from public.course_batches b where b.id=batch;
    if chosen is null or (course is not null and chosen<>course) then
      raise exception 'Choose a batch from this course' using errcode='22023';
    end if;
  end if;
  return query select from_date::timestamp at time zone 'Asia/Kolkata', (to_date+1)::timestamp at time zone 'Asia/Kolkata',
    (from_date-(to_date-from_date+1))::timestamp at time zone 'Asia/Kolkata', chosen, batch;
end;
$$;

-- The counting functions are PL/pgSQL with force_custom_plan so each call is planned with the real dates and scope.
-- A plain SQL function is planned with unknown parameters, guesses a handful of rows and picks slow nested loops.
-- Learners in scope: everyone with the learner role, or those enrolled in the chosen course or batch.
create function public.analytics_members(scope_course uuid, scope_batch uuid)
returns table(learner_id uuid) language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where p.role='learner' and scope_course is null
  union
  select e.learner_id from public.course_enrolments e join public.profiles p on p.id=e.learner_id and p.role='learner'
  where scope_course is not null and e.course_id=scope_course and (scope_batch is null or e.batch_id=scope_batch);
$$;

-- Distinct learners who did something in [w_start, w_end): opened or finished a lesson, sent a quiz or practice
-- round, or attended a live session.
create function public.analytics_active(w_start timestamptz, w_end timestamptz, scope_course uuid, scope_batch uuid)
returns table(learner_id uuid, active_at timestamptz) language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return query
  with members as (select m.learner_id from public.analytics_members(scope_course, scope_batch) m)
  select x.learner_id, x.stamp from (
    select lp.learner_id, lp.viewed_at as stamp from public.lesson_progress lp
      where lp.viewed_at>=w_start and lp.viewed_at<w_end and (scope_course is null or lp.course_id=scope_course)
    union all
    select lp.learner_id, lp.completed_at from public.lesson_progress lp
      where lp.completed_at>=w_start and lp.completed_at<w_end and (scope_course is null or lp.course_id=scope_course)
    union all
    select a.learner_id, a.submitted_at from public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
      where a.submitted_at>=w_start and a.submitted_at<w_end
        and (scope_course is null or coalesce(q.course_id, q.practice_course_id)=scope_course)
    union all
    select ca.learner_id, l.session_starts_at from public.course_attendance ca join public.lessons l on l.id=ca.lesson_id
      where ca.present and l.session_starts_at>=w_start and l.session_starts_at<w_end
        and (scope_course is null or ca.course_id=scope_course)
  ) x where x.learner_id in (select learner_id from members);
end;
$$;

-- How many distinct learners were active. A hashed UNION is much cheaper than counting distinct over every activity row.
create function public.analytics_active_count(w_start timestamptz, w_end timestamptz, scope_course uuid, scope_batch uuid)
returns bigint language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  select count(*) from (
    select lp.learner_id from public.lesson_progress lp
      where ((lp.viewed_at>=w_start and lp.viewed_at<w_end) or (lp.completed_at>=w_start and lp.completed_at<w_end))
        and (scope_course is null or lp.course_id=scope_course)
    union
    select a.learner_id from public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
      where a.submitted_at>=w_start and a.submitted_at<w_end
        and (scope_course is null or coalesce(q.course_id, q.practice_course_id)=scope_course)
    union
    select ca.learner_id from public.course_attendance ca join public.lessons l on l.id=ca.lesson_id
      where ca.present and l.session_starts_at>=w_start and l.session_starts_at<w_end
        and (scope_course is null or ca.course_id=scope_course)
  ) x where x.learner_id in (select m.learner_id from public.analytics_members(scope_course, scope_batch) m)
  );
end;
$$;

create function public.analytics_metrics(w_start timestamptz, w_end timestamptz, scope_course uuid, scope_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  with members as (select m.learner_id from public.analytics_members(scope_course, scope_batch) m),
  totals as (select l.course_id, count(*) lessons from public.lessons l where l.published and l.archived_at is null
    and (scope_course is null or l.course_id=scope_course) group by l.course_id),
  recent as (select distinct lp.learner_id, lp.course_id from public.lesson_progress lp
    where lp.completed_at>=w_start and lp.completed_at<w_end and (scope_course is null or lp.course_id=scope_course)
      and lp.learner_id in (select learner_id from members)),
  finished as (select lp.learner_id, lp.course_id, count(*) done, max(lp.completed_at) last_done
    from recent r join public.lesson_progress lp on lp.learner_id=r.learner_id and lp.course_id=r.course_id
      join public.lessons l on l.id=lp.lesson_id and l.published and l.archived_at is null
    where lp.completed_at is not null
    group by lp.learner_id, lp.course_id),
  graded as (select a.percent from public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
    where a.submitted_at>=w_start and a.submitted_at<w_end and a.status='graded' and q.kind='graded' and q.course_id is not null
      and (scope_course is null or q.course_id=scope_course) and a.learner_id in (select learner_id from members)),
  marked as (select ca.present from public.course_attendance ca join public.lessons l on l.id=ca.lesson_id
    where l.session_starts_at>=w_start and l.session_starts_at<w_end and (scope_course is null or ca.course_id=scope_course)
      and ca.learner_id in (select learner_id from members))
  select jsonb_build_object(
    'active_learners', public.analytics_active_count(w_start, w_end, scope_course, scope_batch),
    'new_enrolments', (select count(*) from public.course_enrolments e join public.profiles p on p.id=e.learner_id and p.role='learner'
      where e.granted_at>=w_start and e.granted_at<w_end and (scope_course is null or e.course_id=scope_course)
        and (scope_batch is null or e.batch_id=scope_batch)),
    'lessons_completed', (select count(*) from public.lesson_progress lp where lp.completed_at>=w_start and lp.completed_at<w_end
      and (scope_course is null or lp.course_id=scope_course) and lp.learner_id in (select learner_id from members)),
    'course_completions', (select count(*) from finished f join totals t on t.course_id=f.course_id
      where f.done>=t.lessons and f.last_done>=w_start and f.last_done<w_end),
    'average_quiz_score', (select round(avg(percent), 1) from graded),
    'attendance_rate', (select round(100.0*count(*) filter (where present)/nullif(count(*), 0), 1) from marked),
    'practice_attempts', (select count(*) from public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
      where q.course_id is null and a.submitted_at>=w_start and a.submitted_at<w_end
        and (scope_course is null or q.practice_course_id=scope_course) and a.learner_id in (select learner_id from members)))
  );
end;
$$;

create function public.analytics_summary(from_date date, to_date date, course uuid default null, batch uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('current', public.analytics_metrics(w.w_start, w.w_end, w.scope_course, w.scope_batch),
    'previous', public.analytics_metrics(w.p_start, w.w_start, w.scope_course, w.scope_batch))
  from public.analytics_window(from_date, to_date, course, batch) w;
$$;

-- Enrolments per day, active learners per week, the progress funnel and lesson drop-off for one course.
create function public.analytics_trends(from_date date, to_date date, course uuid default null, batch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  with w as materialized (select * from public.analytics_window(from_date, to_date, course, batch)),
  members as materialized (select m.learner_id from w, public.analytics_members(w.scope_course, w.scope_batch) m),
  enrolled_days as (select (e.granted_at at time zone 'Asia/Kolkata')::date as day, count(*) n
    from w, public.course_enrolments e join public.profiles p on p.id=e.learner_id and p.role='learner'
    where e.granted_at>=w.w_start and e.granted_at<w.w_end and (w.scope_course is null or e.course_id=w.scope_course)
      and (w.scope_batch is null or e.batch_id=w.scope_batch) group by 1),
  -- De-duplicate (week, learner) with a hash first; a count(distinct) would sort every activity row.
  weekly as (select y.week, count(*) n from (select distinct date_trunc('week', x.active_at at time zone 'Asia/Kolkata')::date as week, x.learner_id
    from w, public.analytics_active(w.w_start, w.w_end, w.scope_course, w.scope_batch) x) y group by y.week),
  pairs as materialized (select e.learner_id, e.course_id from w, public.course_enrolments e join members m on m.learner_id=e.learner_id
    where e.revoked_at is null and e.granted_at<w.w_end and (w.scope_course is null or e.course_id=w.scope_course)
      and (w.scope_batch is null or e.batch_id=w.scope_batch)),
  lesson_totals as (select l.course_id, count(*) lessons from public.lessons l where l.published and l.archived_at is null group by l.course_id),
  opened as materialized (select lp.learner_id, lp.course_id, lp.lesson_id, lp.completed_at, l.published and l.archived_at is null counted
    from pairs p join public.lesson_progress lp on lp.learner_id=p.learner_id and lp.course_id=p.course_id
      join public.lessons l on l.id=lp.lesson_id),
  done as (select o.learner_id, o.course_id, count(*) opened, count(*) filter (where o.completed_at is not null and o.counted) done
    from opened o group by o.learner_id, o.course_id),
  funnel as (select count(*) enrolled, count(*) filter (where d.opened>0) started,
      count(*) filter (where t.lessons>0 and coalesce(d.done, 0)*2>=t.lessons) halfway,
      count(*) filter (where t.lessons>0 and coalesce(d.done, 0)>=t.lessons) completed
    from pairs p left join done d on d.learner_id=p.learner_id and d.course_id=p.course_id left join lesson_totals t on t.course_id=p.course_id),
  dropoff as (select l.id, l.title, l.position, count(distinct o.learner_id) reached,
      count(distinct o.learner_id) filter (where o.completed_at is not null) completed
    from w join public.lessons l on l.course_id=w.scope_course and l.published and l.archived_at is null
      left join opened o on o.lesson_id=l.id
    group by l.id, l.title, l.position)
  select jsonb_build_object(
    'enrolments', (select jsonb_agg(jsonb_build_object('day', d::date, 'value', coalesce(e.n, 0)) order by d)
      from generate_series(from_date, to_date, interval '1 day') d left join enrolled_days e on e.day=d::date),
    'active_weeks', (select jsonb_agg(jsonb_build_object('week', g::date, 'value', coalesce(k.n, 0)) order by g)
      from generate_series(date_trunc('week', from_date::timestamp), to_date::timestamp, interval '1 week') g left join weekly k on k.week=g::date),
    'funnel', (select to_jsonb(f) from funnel f),
    'dropoff', case when (select scope_course from w) is null then null
      else coalesce((select jsonb_agg(jsonb_build_object('lesson', d.id, 'title', d.title, 'reached', d.reached, 'completed', d.completed)
        order by d.position, d.id) from dropoff d), '[]'::jsonb) end)
  );
end;
$$;

-- Quizzes, the hardest questions and practice, for attempts sent in the period.
create function public.analytics_assessments(from_date date, to_date date, course uuid default null, batch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  with w as materialized (select * from public.analytics_window(from_date, to_date, course, batch)),
  members as materialized (select m.learner_id from w, public.analytics_members(w.scope_course, w.scope_batch) m),
  attempts as materialized (select a.id, a.quiz_id, a.percent, a.passed, q.title quiz_title, q.kind, q.course_id quiz_course, q.practice_topic,
      extract(epoch from a.submitted_at-s.started_at) seconds
    from w, public.quiz_attempts a join members m on m.learner_id=a.learner_id join public.course_quizzes q on q.id=a.quiz_id
      left join public.timed_quiz_sittings s on s.id=a.id
    where a.submitted_at>=w.w_start and a.submitted_at<w.w_end
      and (w.scope_course is null or coalesce(q.course_id, q.practice_course_id)=w.scope_course)),
  quizzes as (select a.quiz_id, a.quiz_title, a.kind, c.id course_id, c.title course_title, count(*) attempts,
      round(100.0*count(*) filter (where a.passed)/nullif(count(*) filter (where a.passed is not null), 0), 1) pass_rate,
      round(avg(a.percent), 1) average_score, round(avg(a.seconds))::integer average_seconds
    from attempts a join public.courses c on c.id=a.quiz_course group by a.quiz_id, a.quiz_title, a.kind, c.id, c.title),
  -- A question counts as answered when the learner gave an answer and it was marked (not waiting for review).
  answers as (select a.quiz_id, r.key question,
      count(*) filter (where r.value->'answer'<>'null'::jsonb and r.value->'pending' is distinct from 'true'::jsonb) answered,
      count(*) filter (where r.value->'answer'<>'null'::jsonb and r.value->'correct'='true'::jsonb) correct
    from attempts a join public.timed_quiz_sittings s on s.id=a.id cross join lateral jsonb_each(s.results) r
    where a.kind is distinct from 'survey' group by a.quiz_id, r.key),
  hardest as (select an.quiz_id, an.question, an.answered, an.correct, q.course_id quiz_course, qq.prompt, q.title quiz_title,
      round(100.0*an.correct/an.answered, 1) percent_correct
    from answers an join public.quiz_questions qq on qq.id=an.question::uuid join public.course_quizzes q on q.id=an.quiz_id
    where an.answered>=10 order by an.correct::numeric/an.answered, an.answered desc limit 10),
  practice as (select a.quiz_id, a.quiz_title, a.practice_topic, count(*) attempts, round(avg(a.percent), 1) accuracy
    from attempts a where a.quiz_course is null group by a.quiz_id, a.quiz_title, a.practice_topic)
  select jsonb_build_object(
    'quizzes', coalesce((select jsonb_agg(to_jsonb(q) order by q.attempts desc, q.quiz_title) from (select * from quizzes order by attempts desc, quiz_title limit 200) q), '[]'::jsonb),
    'hardest', coalesce((select jsonb_agg(jsonb_build_object('question', h.question::uuid, 'quiz', h.quiz_id, 'course', h.quiz_course,
        'prompt', h.prompt, 'quiz_title', h.quiz_title, 'answered', h.answered, 'percent_correct', h.percent_correct)
      order by h.percent_correct, h.answered desc) from hardest h), '[]'::jsonb),
    'practice_sets', coalesce((select jsonb_agg(to_jsonb(p) order by p.attempts desc, p.quiz_title) from practice p), '[]'::jsonb),
    'practice_topics', coalesce((select jsonb_agg(jsonb_build_object('topic', t.topic, 'attempts', t.attempts, 'accuracy', t.accuracy)
        order by t.attempts desc, t.topic) from (select coalesce(practice_topic, 'No topic') topic, sum(attempts) attempts,
        round(sum(accuracy*attempts)/nullif(sum(attempts), 0), 1) accuracy from practice group by 1) t), '[]'::jsonb))
  );
end;
$$;

-- Attendance per live session that started in the period.
create function public.analytics_attendance(from_date date, to_date date, course uuid default null, batch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  with w as materialized (select * from public.analytics_window(from_date, to_date, course, batch)),
  members as materialized (select m.learner_id from w, public.analytics_members(w.scope_course, w.scope_batch) m),
  sessions as materialized (select l.id, l.title, l.session_starts_at, c.id course_id, c.title course_title
    from w, public.lessons l join public.courses c on c.id=l.course_id
    where l.session_starts_at>=w.w_start and l.session_starts_at<w.w_end and l.archived_at is null
      and (w.scope_course is null or l.course_id=w.scope_course) and (w.scope_batch is null or l.batch_id is null or l.batch_id=w.scope_batch)
    order by l.session_starts_at desc limit 300),
  marks as (select ca.lesson_id, count(*) marked, count(*) filter (where ca.present) present
    from sessions s join public.course_attendance ca on ca.lesson_id=s.id join members m on m.learner_id=ca.learner_id
    group by ca.lesson_id)
  select coalesce(jsonb_agg(jsonb_build_object('lesson', s.id, 'title', s.title, 'starts_at', s.session_starts_at,
      'course', s.course_id, 'course_title', s.course_title, 'marked', coalesce(k.marked, 0), 'present', coalesce(k.present, 0),
      'rate', round(100.0*k.present/nullif(k.marked, 0), 1)) order by s.session_starts_at desc), '[]'::jsonb)
  from sessions s left join marks k on k.lesson_id=s.id
  );
end;
$$;

-- One row per active enrolment in scope. "Needs attention": nothing done for 14 days, or a failed graded
-- quiz with no attempts left.
create function public.analytics_learners(from_date date, to_date date, course uuid default null, batch uuid default null,
  row_limit integer default 50, row_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' set plan_cache_mode = force_custom_plan as $$
#variable_conflict use_column
begin
  return (
  with w as materialized (select * from public.analytics_window(from_date, to_date, course, batch)),
  pairs as materialized (select e.learner_id, e.course_id from w, public.course_enrolments e
      join public.profiles p on p.id=e.learner_id and p.role='learner'
    where e.revoked_at is null and (w.scope_course is null or e.course_id=w.scope_course) and (w.scope_batch is null or e.batch_id=w.scope_batch)),
  totals as (select l.course_id, count(*) lessons from public.lessons l where l.published and l.archived_at is null group by l.course_id),
  progress as (select lp.learner_id, lp.course_id, max(greatest(lp.viewed_at, lp.completed_at)) last_seen,
      count(*) filter (where lp.completed_at is not null and l.published and l.archived_at is null) done
    from pairs p join public.lesson_progress lp on lp.learner_id=p.learner_id and lp.course_id=p.course_id
      join public.lessons l on l.id=lp.lesson_id
    group by lp.learner_id, lp.course_id),
  quiz_rows as materialized (select a.learner_id, q.course_id, q.id quiz_id, q.kind, q.attempt_limit, a.submitted_at, a.percent, a.status, a.passed
    from pairs p join public.quiz_attempts a on a.learner_id=p.learner_id join public.course_quizzes q on q.id=a.quiz_id and q.course_id=p.course_id),
  quiz as (select r.learner_id, r.course_id, max(r.submitted_at) last_quiz,
      round(avg(r.percent) filter (where r.kind='graded' and r.status='graded'), 1) average
    from quiz_rows r group by r.learner_id, r.course_id),
  grants as (select g.quiz_id, g.learner_id, sum(g.extra_attempts) extra from public.quiz_attempt_grants g group by g.quiz_id, g.learner_id),
  -- The same allowance rule as the quiz engine: the attempt limit plus any extra attempts granted.
  failed as (select distinct x.learner_id, x.course_id from (
      select r.learner_id, r.course_id from quiz_rows r left join grants g on g.quiz_id=r.quiz_id and g.learner_id=r.learner_id
      where r.kind='graded' group by r.learner_id, r.course_id, r.quiz_id, r.attempt_limit, g.extra
      having bool_or(r.passed) is not true and count(*)>=coalesce(r.attempt_limit, 0)+coalesce(g.extra, 0)) x),
  attendance as (select ca.learner_id, ca.course_id, max(l.session_starts_at) filter (where ca.present) last_class,
      round(100.0*count(*) filter (where ca.present)/nullif(count(*), 0), 1) rate
    from pairs p join public.course_attendance ca on ca.learner_id=p.learner_id and ca.course_id=p.course_id
      join public.lessons l on l.id=ca.lesson_id
    group by ca.learner_id, ca.course_id),
  enrolled_rows as (select pr.learner_id, pr.course_id, c.title course_title,
      coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), u.email) learner_name, u.email,
      case when t.lessons>0 then round(100.0*least(coalesce(p.done, 0), t.lessons)/t.lessons) else 0 end progress,
      nullif(greatest(coalesce(p.last_seen, '-infinity'), coalesce(qz.last_quiz, '-infinity'), coalesce(att.last_class, '-infinity')), '-infinity') last_active,
      qz.average quiz_average, att.rate attendance,
      (f.learner_id is not null) failed_quiz
    from pairs pr join public.courses c on c.id=pr.course_id join auth.users u on u.id=pr.learner_id
      left join totals t on t.course_id=pr.course_id left join progress p on p.learner_id=pr.learner_id and p.course_id=pr.course_id
      left join quiz qz on qz.learner_id=pr.learner_id and qz.course_id=pr.course_id
      left join attendance att on att.learner_id=pr.learner_id and att.course_id=pr.course_id
      left join failed f on f.learner_id=pr.learner_id and f.course_id=pr.course_id),
  flagged as materialized (select r.*, (r.failed_quiz or r.last_active is null or r.last_active<now()-interval '14 days') needs_attention
    from enrolled_rows r)
  select jsonb_build_object('total', (select count(*) from flagged), 'attention', (select count(*) from flagged where needs_attention),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.needs_attention desc, x.last_active nulls first, x.learner_name, x.course_title)
      from (select * from flagged order by needs_attention desc, last_active nulls first, learner_name, course_title
        limit least(greatest(row_limit, 1), 10000) offset greatest(row_offset, 0)) x), '[]'::jsonb))
  );
end;
$$;

-- Revenue (Super Admin only). Uses the Payments page's own order filter and bank movements, so the
-- totals equal the Payments page for the same dates and course.
create function public.analytics_revenue(from_date date, to_date date, course uuid default null, batch uuid default null,
  grain text default 'day')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if from_date is null or to_date is null or to_date<from_date or to_date-from_date>400 or grain not in ('day','week','month') then
    raise exception 'Choose a date range of up to 400 days and a day, week or month view' using errcode='22023';
  end if;
  with orders as (select o.* from public.finance_orders(null, course, from_date, to_date, null, null, null) o
      where batch is null or exists (select 1 from public.course_orders co where co.id=o.id and co.batch_id=batch)),
  movements as (select b.order_id, b.amount_paise, b.kind, o.course_id, o.course_title, b.occurred_on as day
    from public.bank_payment_events b join orders o on o.id=b.order_id where b.occurred_on>=from_date and b.occurred_on<=to_date),
  buckets as (select g::date as bucket from generate_series(date_trunc(grain, from_date::timestamp), to_date::timestamp,
    ('1 '||grain)::interval) g),
  paid as (select distinct m.order_id from movements m where m.kind='payment'),
  coupons as (select co.coupon_code code, count(*) uses, sum(co.discount_paise) discount
    from public.course_orders co where co.id in (select order_id from paid) and co.coupon_code is not null group by co.coupon_code)
  select jsonb_build_object(
    'gross', (select coalesce(sum(amount_paise), 0) from movements where kind='payment'),
    'refunds', (select coalesce(sum(amount_paise), 0) from movements where kind='refund'),
    'successful', (select count(*) from paid),
    'pending', (select count(*) from orders where status='pending'),
    'failed', (select count(*) from orders where status='failed'),
    'cancelled', (select count(*) from orders where status='cancelled'),
    'average_order', (select round(coalesce(sum(amount_paise), 0)::numeric/nullif((select count(*) from paid), 0)) from movements where kind='payment'),
    'series', (select jsonb_agg(jsonb_build_object('bucket', b.bucket,
        'gross', (select coalesce(sum(m.amount_paise), 0) from movements m where m.kind='payment'
          and date_trunc(grain, m.day::timestamp)::date=b.bucket),
        'refunds', (select coalesce(sum(m.amount_paise), 0) from movements m where m.kind='refund'
          and date_trunc(grain, m.day::timestamp)::date=b.bucket)) order by b.bucket) from buckets b),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('course', x.course_id, 'title', x.course_title, 'gross', x.gross, 'refunds', x.refunds)
        order by x.gross desc, x.course_title) from (select course_id, course_title,
        coalesce(sum(amount_paise) filter (where kind='payment'), 0) gross, coalesce(sum(amount_paise) filter (where kind='refund'), 0) refunds
        from movements group by course_id, course_title) x), '[]'::jsonb),
    'coupons', coalesce((select jsonb_agg(to_jsonb(c) order by c.uses desc, c.code) from coupons c), '[]'::jsonb))
  into result;
  return result;
end;
$$;

-- A learner's own progress: weekly lessons, released quiz scores with the pass mark, practice by topic.
create function public.learner_progress_report() returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() id where auth.uid() is not null and public.is_active_account()),
  weeks as (select g::date as week from generate_series(date_trunc('week', (now() at time zone 'Asia/Kolkata')::date::timestamp) - interval '11 weeks',
    date_trunc('week', (now() at time zone 'Asia/Kolkata')::date::timestamp), interval '1 week') g),
  done as (select (lp.completed_at at time zone 'Asia/Kolkata')::date as day from public.lesson_progress lp, me
    where lp.learner_id=me.id and lp.completed_at>=now()-interval '13 weeks'),
  scores as (select a.id, a.submitted_at, a.percent, q.title, c.title course_title,
      case when q.pass_mode='percent' then q.pass_percent when q.pass_mode='marks' and a.max_score>0
        then round(100.0*q.pass_marks/a.max_score, 1) end pass_mark
    from me, public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id join public.courses c on c.id=q.course_id
    where a.learner_id=me.id and a.status='graded' and q.kind='graded' and q.show_score is not false
      and public.quiz_results_released(q.id) order by a.submitted_at desc limit 30),
  topics as (select coalesce(q.practice_topic, 'No topic') topic, count(*) attempts, round(avg(a.percent), 1) accuracy
    from me, public.quiz_attempts a join public.course_quizzes q on q.id=a.quiz_id
    where a.learner_id=me.id and q.course_id is null group by 1)
  select jsonb_build_object(
    'weeks', (select jsonb_agg(jsonb_build_object('week', w.week, 'value', (select count(*) from done d where d.day>=w.week and d.day<w.week+7))
      order by w.week) from weeks w),
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.submitted_at, 'percent', s.percent, 'title', s.title,
      'course_title', s.course_title, 'pass_mark', s.pass_mark) order by s.submitted_at) from scores s), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(to_jsonb(t) order by t.accuracy, t.topic) from topics t), '[]'::jsonb),
    'attendance', (select round(100.0*count(*) filter (where ca.present)/nullif(count(*), 0), 1) from me, public.course_attendance ca
      where ca.learner_id=me.id),
    'certificates', (select count(*) from me, public.course_certificates cc where cc.learner_id=me.id and cc.revoked_at is null))
  from me;
$$;

revoke all on function public.analytics_window(date,date,uuid,uuid), public.analytics_members(uuid,uuid),
  public.analytics_active_count(timestamptz,timestamptz,uuid,uuid),
  public.analytics_active(timestamptz,timestamptz,uuid,uuid), public.analytics_metrics(timestamptz,timestamptz,uuid,uuid),
  public.analytics_summary(date,date,uuid,uuid), public.analytics_trends(date,date,uuid,uuid),
  public.analytics_assessments(date,date,uuid,uuid), public.analytics_attendance(date,date,uuid,uuid),
  public.analytics_learners(date,date,uuid,uuid,integer,integer), public.analytics_revenue(date,date,uuid,uuid,text),
  public.learner_progress_report() from public, anon, authenticated;
grant execute on function public.analytics_summary(date,date,uuid,uuid), public.analytics_trends(date,date,uuid,uuid),
  public.analytics_assessments(date,date,uuid,uuid), public.analytics_attendance(date,date,uuid,uuid),
  public.analytics_learners(date,date,uuid,uuid,integer,integer), public.analytics_revenue(date,date,uuid,uuid,text),
  public.learner_progress_report() to authenticated;
