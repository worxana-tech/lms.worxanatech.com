-- Practice helpers are internal: only other security-definer functions call them (start_quiz_attempt,
-- learner_practice_sets, public_practice_sets and the rest), never the app or a policy. 202612170001 revoked
-- them from public and anon, but Supabase's default privileges still let every signed-in user call them
-- directly. Those callers run as the function owner, so they keep working.
revoke execute on function public.can_use_quiz(uuid), public.practice_question_count(public.course_quizzes) from authenticated;
