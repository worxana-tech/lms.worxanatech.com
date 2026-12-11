-- Indexes for the filters and sorts the app runs today. Each comment names the query it serves.
-- Not indexed on purpose: courses by status/title and special lessons by title (small tables, where Postgres
-- prefers a plain scan, measured), and the learner/order search, which is a substring match on auth.users.
-- Plain CREATE INDEX (not CONCURRENTLY) because migrations run in a transaction; at pilot volume each build takes
-- milliseconds. On a large table, build it CONCURRENTLY by hand first: IF NOT EXISTS then makes this a no-op.

-- Learner dashboard "continue" lesson (learner_course_overview), the course page progress list and the
-- foreign key to course_enrolments. Without it every enrolled course re-read all of the learner's progress.
create index if not exists lesson_progress_learner_course_recent
  on public.lesson_progress (learner_id, course_id, viewed_at desc);

-- Order page audit trail: resource + subject, newest first. The audit log only grows.
create index if not exists staff_audit_log_subject
  on public.staff_audit_log (subject_id, resource, recorded_at desc);

-- Quiz editor list, quiz reads and the Word import (replace/append) all filter questions by course.
create index if not exists quiz_questions_course_order
  on public.quiz_questions (course_id, "position", id);

-- "My orders" (newest first), the row-level security filter learner_id = auth.uid(),
-- and the course page lookup of the learner's latest order.
create index if not exists course_orders_learner_recent
  on public.course_orders (learner_id, placed_at desc, id);

-- Staff dashboard count of paid orders waiting for approval.
create index if not exists course_orders_status
  on public.course_orders (status);

-- Certificates on the learner dashboard and the staff learner page (which includes revoked ones).
create index if not exists course_certificates_learner_issued
  on public.course_certificates (learner_id, issued_at desc);

-- Attendance roster for one lesson and the foreign key to lessons.
create index if not exists course_attendance_course_lesson
  on public.course_attendance (course_id, lesson_id);

-- Refunds revoke the access and certificates an order paid for.
create index if not exists course_enrolments_source_order
  on public.course_enrolments (source_order_id) where source_order_id is not null;
create index if not exists course_certificates_source_order
  on public.course_certificates (source_order_id) where source_order_id is not null;
