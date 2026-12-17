-- Analytics load seed: 5,000 learners, 50,000 lesson-progress rows and 20,000 quiz attempts.
-- LOCAL DATABASES ONLY. Run it through scripts/seed-analytics.sh, which also checks the host.
-- It refuses to run when the database holds any account outside the local test domains.
-- Pass -v clean=1 to remove an earlier seed and stop.
\set ON_ERROR_STOP on
begin;

do $$
begin
  if exists (select 1 from auth.users where email !~* '@(worxana\.test|seed\.test|example\.com)$') then
    raise exception 'Refusing to seed: this database has accounts that are not local test accounts. The analytics seed is for a local database only.';
  end if;
  if (select count(*) from auth.users where email !~* '@seed\.test$') > 50 then
    raise exception 'Refusing to seed: too many accounts for a local test database.';
  end if;
end $$;

-- Skip triggers so seeding does not send notices, write audit rows or issue certificates. Needs a local superuser.
set local session_replication_role = replica;
select setseed(0.42);

-- Remove an earlier seed. Every seeded row hangs off a seed course, a seed practice set or a @seed.test account.
create temp table seed_courses on commit drop as select id from public.courses where title like 'Seed analytics %';
create temp table seed_users on commit drop as select id from auth.users where email like '%@seed.test';
create temp table seed_quizzes on commit drop as
  select id from public.course_quizzes where course_id in (select id from seed_courses) or title like 'Seed practice %';
delete from public.course_attendance where course_id in (select id from seed_courses);
delete from public.quiz_attempts where quiz_id in (select id from seed_quizzes) or learner_id in (select id from seed_users);
delete from public.timed_quiz_sittings where quiz_id in (select id from seed_quizzes) or learner_id in (select id from seed_users);
delete from public.quiz_questions where quiz_id in (select id from seed_quizzes);
delete from public.course_quizzes where id in (select id from seed_quizzes);
delete from public.lesson_progress where course_id in (select id from seed_courses) or learner_id in (select id from seed_users);
delete from public.course_enrolments where course_id in (select id from seed_courses) or learner_id in (select id from seed_users);
delete from public.course_batches where course_id in (select id from seed_courses);
delete from public.lessons where course_id in (select id from seed_courses);
delete from public.courses where id in (select id from seed_courses);
delete from public.profiles where id in (select id from seed_users);
delete from auth.users where id in (select id from seed_users);

\if :{?clean}
commit;
\echo 'Removed the analytics seed.'
\quit
\endif

-- People: one staff account that marks attendance, and 5,000 learners. Supabase Auth needs the token columns to be empty strings.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, reauthentication_token)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'staff@seed.test', now(),
  '{"full_name":"Seed staff"}', '{"provider":"email","providers":["email"]}', now(), now(), '', '', '', '', '', '');
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'seed-' || n || '@seed.test', now(),
  jsonb_build_object('full_name', 'Seed learner ' || n), '{"provider":"email","providers":["email"]}', now() - random() * interval '200 days', now(),
  '', '', '', '', '', ''
from generate_series(1, 5000) n;
insert into public.profiles (id, role) select id, case when email = 'staff@seed.test' then 'admin' else 'learner' end
from auth.users where email like '%@seed.test';

create temp table seed_staff on commit drop as select id from auth.users where email = 'staff@seed.test';
create temp table seed_learners on commit drop as
  select id, row_number() over (order by email) n from auth.users where email like 'seed-%@seed.test';

-- Six courses of 20 lessons; every fifth lesson is a live class in the last 90 days.
insert into public.courses (id, title, status, certificate_lessons, certificate_quiz, certificate_attendance, certificate_enabled,
  certificate_min_score, certificate_issue, certificate_valid_months, certificate_result_display, certificate_show_hours, language,
  weekly_effort_hours, lesson_order, lesson_release, join_window_minutes, recording_access, access_mode, after_expiry, enrolment_kind,
  default_access_days, notify_class, notify_lesson, notify_access, notify_results, notify_certificate)
select gen_random_uuid(), 'Seed analytics course ' || n, 'published', 100, 'if_configured', 0, true, 0, 'claim', 0, 'none', false, 'English',
  4, 'free', 'all', 15, 'access', 'days', 'results', 'open', 365, false, false, false, true, true
from generate_series(1, 6) n;
create temp table seed_course_list on commit drop as
  select id, row_number() over (order by title) n from public.courses where title like 'Seed analytics %';

insert into public.course_batches (id, course_id, name, starts_on, ends_on, enrol_opens_at, enrol_closes_at, class_days, class_starts, class_ends)
select gen_random_uuid(), c.id, 'Seed evening batch', current_date - 120, current_date + 60, now() - interval '150 days', now() + interval '30 days',
  array[1, 3, 5], '18:00', '19:30'
from seed_course_list c;

insert into public.lessons (id, course_id, title, published, position, meet_url, session_starts_at, session_ends_at)
select gen_random_uuid(), c.id, 'Seed lesson ' || p, true, p,
  case when p % 5 = 0 then 'https://meet.google.com/abc-defg-hij' end,
  case when p % 5 = 0 then now() - (90 - p * 4) * interval '1 day' end,
  case when p % 5 = 0 then now() - (90 - p * 4) * interval '1 day' + interval '1 hour' end
from seed_course_list c cross join generate_series(1, 20) p;

-- About 7,500 enrolments: every learner in one course, half of them in a second, half of all in the batch.
insert into public.course_enrolments (course_id, learner_id, granted_by, granted_at, grant_reason, batch_id)
select c.id, l.id, (select id from seed_staff), now() - random() * interval '180 days', 'Analytics seed',
  case when random() < .5 then (select b.id from public.course_batches b where b.course_id = c.id limit 1) end
from seed_learners l join seed_course_list c on c.n = (l.n % 6) + 1
union all
select c.id, l.id, (select id from seed_staff), now() - random() * interval '180 days', 'Analytics seed', null
from seed_learners l join seed_course_list c on c.n = ((l.n + 2) % 6) + 1 where l.n % 2 = 0;

-- 50,000 lesson-progress rows. Learners work through lessons in order and drop off at different points.
insert into public.lesson_progress (learner_id, course_id, lesson_id, viewed_at, completed_at)
select learner_id, course_id, lesson_id, viewed_at, case when random() < .78 then viewed_at + random() * interval '50 minutes' end
from (
  select e.learner_id, e.course_id, l.id lesson_id,
    least(now() - interval '5 minutes', e.granted_at + l.position * random() * interval '6 days') viewed_at
  from (select *, floor(random() * 16)::int reach from public.course_enrolments where course_id in (select id from seed_course_list)) e
  join public.lessons l on l.course_id = e.course_id and l.position <= e.reach
  order by random() limit 50000
) progress;

-- Attendance for every enrolled learner at each live class, about 70% present.
insert into public.course_attendance (learner_id, course_id, lesson_id, marked_by, marked_at, present)
select e.learner_id, e.course_id, l.id, (select id from seed_staff), l.session_ends_at, random() < .7
from public.course_enrolments e join public.lessons l on l.course_id = e.course_id and l.session_starts_at is not null
where e.course_id in (select id from seed_course_list) and e.granted_at < l.session_starts_at;

-- Two graded quizzes per course and three free practice sets, ten questions each.
insert into public.course_quizzes (id, course_id, title, is_final, kind, pass_mode, pass_percent, attempt_limit, cooldown_minutes, retake_after_pass,
  score_policy, result_timing, show_score, show_pass_fail, show_question_results, show_correct_answers, show_explanations, answer_reveal,
  navigation, shuffle_questions, shuffle_choices, question_selection, tab_warning, timed, negative_marking, partial_marks, availability,
  prerequisite, show_rules, published)
select gen_random_uuid(), c.id, 'Seed checkpoint ' || q, false, 'graded', 'percent', 60, 3, 0, true, 'highest', 'submit', true, true, true,
  true, true, 'immediately', 'free', false, false, 'all', false, false, false, false, 'always', 'none', true, true
from seed_course_list c cross join generate_series(1, 2) q;
insert into public.course_quizzes (id, course_id, title, is_final, kind, practice_audience, practice_topic, unlimited_attempts, cooldown_minutes,
  score_policy, result_timing, show_score, show_question_results, show_correct_answers, show_explanations, answer_reveal, navigation,
  shuffle_questions, shuffle_choices, question_selection, tab_warning, timed, negative_marking, partial_marks, availability, prerequisite,
  show_rules, published)
select gen_random_uuid(), null, 'Seed practice ' || topic, false, 'practice', 'free', topic, true, 0, 'highest', 'submit', true, true, true,
  true, 'immediately', 'free', false, false, 'all', false, false, false, false, 'always', 'none', true, true
from unnest(array['SQL joins', 'ITIL basics', 'Glide scripting']) topic;
create temp table seed_quiz_list on commit drop as
  select id, course_id from public.course_quizzes where title like 'Seed checkpoint %' or title like 'Seed practice %';

insert into public.quiz_questions (id, quiz_id, course_id, prompt, kind, choices, correct_choices, marks, position)
select gen_random_uuid(), q.id, q.course_id, 'Seed question ' || p, 'single', array['Right', 'Wrong', 'Also wrong'], array[1], 1, p
from seed_quiz_list q cross join generate_series(1, 10) p;

-- 20,000 attempts: 16,000 on graded quizzes and 4,000 practice rounds. Later questions are harder.
create temp table seed_attempt_list on commit drop as
select * from (
  select gen_random_uuid() id, e.learner_id, q.id quiz_id, q.course_id, now() - random() * interval '120 days' submitted_at
  from public.course_enrolments e join seed_quiz_list q on q.course_id = e.course_id cross join generate_series(1, 2)
  where e.course_id in (select id from seed_course_list) order by random() limit 16000
) graded
union all
select * from (
  select gen_random_uuid(), l.id, q.id, null::uuid, now() - random() * interval '120 days'
  from seed_learners l cross join seed_quiz_list q where q.course_id is null order by random() limit 4000
) practice;

create temp table seed_answers on commit drop as
select a.id attempt, qq.id question, random() < (.97 - qq.position * .065) correct
from seed_attempt_list a join public.quiz_questions qq on qq.quiz_id = a.quiz_id;

insert into public.timed_quiz_sittings (id, course_id, learner_id, publication_version, quiz_id, started_at, submitted_at, expires_at, results)
select a.id, a.course_id, a.learner_id, q.publication_version, a.quiz_id, a.submitted_at - random() * interval '20 minutes', a.submitted_at,
  a.submitted_at, (select jsonb_object_agg(s.question::text, jsonb_build_object('answer', jsonb_build_array(case when s.correct then 1 else 2 end),
    'correct', s.correct, 'pending', false, 'earned', case when s.correct then 1 else 0 end)) from seed_answers s where s.attempt = a.id)
from seed_attempt_list a join public.course_quizzes q on q.id = a.quiz_id;

insert into public.quiz_attempts (id, course_id, quiz_id, learner_id, correct_count, question_count, passed, submitted_at, score, max_score,
  percent, status, graded_at)
select a.id, a.course_id, a.quiz_id, a.learner_id, r.right_count, 10, case when a.course_id is not null then r.right_count >= 6 end,
  a.submitted_at, r.right_count, 10, r.right_count * 10, 'graded', a.submitted_at
from seed_attempt_list a join (select attempt, count(*) filter (where correct)::int right_count from seed_answers group by attempt) r on r.attempt = a.id;

commit;
analyze public.lesson_progress, public.quiz_attempts, public.timed_quiz_sittings, public.course_enrolments, public.course_attendance;

select (select count(*) from auth.users where email like 'seed-%@seed.test') learners,
  (select count(*) from public.lesson_progress where course_id in (select id from public.courses where title like 'Seed analytics %')) progress_rows,
  (select count(*) from public.quiz_attempts a join public.course_quizzes q on q.id = a.quiz_id
    where q.title like 'Seed checkpoint %' or q.title like 'Seed practice %') attempts;
