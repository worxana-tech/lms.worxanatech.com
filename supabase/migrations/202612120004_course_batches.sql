-- Course schedule rules, part 2: batches.
--
-- An Admin or Super Admin chooses how learners join each course: at any time, or in batches.
-- A batch has its own dates, enrolment window, class days and times, and an optional seat
-- limit. When a full batch keeps a waitlist, a freed seat is held for the next learner in line
-- for the number of hours the admin set; if they do not enrol in time it passes to the next.
-- Lessons can belong to one batch (for example that batch's live classes); learners in other
-- batches do not see or count them. Lessons without a batch are shared by everyone.

alter table public.courses
  add column enrolment_kind text check (enrolment_kind in ('open','batches')),
  add column access_after_end_days integer check (access_after_end_days between 0 and 3650),
  drop constraint courses_access_mode_check,
  add constraint courses_access_mode_check check (access_mode in ('days','date','batch_end')),
  add constraint courses_access_after_end_required check (access_mode is distinct from 'batch_end'
    or (access_after_end_days is not null and enrolment_kind='batches'));

-- Courses that already exist keep letting learners join at any time.
alter table public.courses disable trigger user;
update public.courses set enrolment_kind='open';
alter table public.courses enable trigger user;

grant select (enrolment_kind, access_after_end_days) on public.courses to anon, authenticated;
grant insert (enrolment_kind, access_after_end_days) on public.courses to authenticated;
grant update (enrolment_kind, access_after_end_days) on public.courses to authenticated;

create table public.course_batches (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  enrol_opens_at timestamptz not null,
  enrol_closes_at timestamptz not null,
  -- ISO weekdays: 1 = Monday ... 7 = Sunday.
  class_days smallint[] not null check (cardinality(class_days) between 1 and 7
    and class_days <@ array[1,2,3,4,5,6,7]::smallint[]),
  class_starts time not null,
  class_ends time not null,
  seat_limit integer check (seat_limit between 1 and 10000),
  waitlist boolean not null default false,
  offer_hours integer check (offer_hours between 1 and 168),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, course_id),
  constraint course_batches_dates check (ends_on >= starts_on),
  constraint course_batches_enrolment_window check (enrol_closes_at > enrol_opens_at
    and enrol_closes_at <= ((ends_on + 1)::timestamp at time zone 'Asia/Kolkata')),
  constraint course_batches_class_time check (class_ends > class_starts),
  constraint course_batches_waitlist check (not waitlist or (seat_limit is not null and offer_hours is not null))
);
create index course_batches_course on public.course_batches (course_id, starts_on);
alter table public.course_batches enable row level security;
create policy staff_manage_batches on public.course_batches for all to authenticated
  using ((select public.is_course_staff())) with check ((select public.is_course_staff()));
create policy published_batches on public.course_batches for select to anon, authenticated
  using (archived_at is null and exists (select from public.courses c where c.id=course_id and c.status='published'));
revoke all on public.course_batches from anon, authenticated;
grant select on public.course_batches to anon, authenticated;
grant insert, update, delete on public.course_batches to authenticated;
create trigger audit_course_batches after insert or update or delete on public.course_batches
  for each row execute function public.capture_staff_change();

-- The batch a learner, an order or a lesson belongs to always belongs to the same course.
alter table public.course_enrolments add column batch_id uuid,
  add constraint course_enrolments_batch_fkey foreign key (batch_id, course_id) references public.course_batches(id, course_id);
create index course_enrolments_batch on public.course_enrolments (batch_id) where batch_id is not null;
grant select (batch_id) on public.course_enrolments to authenticated;

alter table public.course_orders add column batch_id uuid,
  add constraint course_orders_batch_fkey foreign key (batch_id, course_id) references public.course_batches(id, course_id);
create index course_orders_batch on public.course_orders (batch_id) where batch_id is not null;

alter table public.lessons add column batch_id uuid,
  add constraint lessons_batch_fkey foreign key (batch_id, course_id) references public.course_batches(id, course_id),
  add constraint lessons_batch_not_special check (batch_id is null or not is_special);
grant select (batch_id), insert (batch_id), update (batch_id) on public.lessons to authenticated;

create table public.batch_waitlist (
  batch_id uuid not null,
  course_id uuid not null,
  learner_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  offered_at timestamptz,
  offer_expires_at timestamptz,
  primary key (batch_id, learner_id),
  unique (course_id, learner_id),
  foreign key (batch_id, course_id) references public.course_batches(id, course_id) on delete cascade,
  check ((offered_at is null) = (offer_expires_at is null))
);
alter table public.batch_waitlist enable row level security;
create policy own_or_staff_waitlist on public.batch_waitlist for select to authenticated
  using (learner_id = (select auth.uid()) or (select public.is_course_staff()));
revoke all on public.batch_waitlist from anon, authenticated;
grant select on public.batch_waitlist to authenticated;

alter table public.learner_notifications drop constraint learner_notifications_kind_check,
  add constraint learner_notifications_kind_check check (kind in ('account','enrolment','payment','assessment','coupon',
    'certificate','certificate_request','batch'));

-- A course cannot switch to batches while orders without a batch are still open: approving
-- them later would enrol learners outside any batch.
create function public.guard_enrolment_kind() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.enrolment_kind='batches' and old.enrolment_kind is distinct from 'batches' and exists (
    select from public.course_orders o where o.course_id=new.id and o.lesson_id is null and o.status in ('pending','paid')) then
    raise exception 'Close or approve the open orders for this course before switching to batches' using errcode='22023';
  end if;
  return new;
end;
$$;
create trigger guard_enrolment_kind before update of enrolment_kind on public.courses
  for each row execute function public.guard_enrolment_kind();
revoke all on function public.guard_enrolment_kind() from public, anon, authenticated;

-- Learners holding a seat: active enrolments, orders still being paid or checked, and seats
-- currently held for someone from the waitlist.
create function public.batch_seat_holders(batch uuid) returns table(learner_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.learner_id from public.course_enrolments e
    where e.batch_id=batch and e.revoked_at is null and (e.expires_at is null or e.expires_at>now())
  union
  select o.learner_id from public.course_orders o where o.batch_id=batch and o.lesson_id is null
    and (o.status='paid' or (o.status='pending' and o.payment_due_at>now()))
  union
  select w.learner_id from public.batch_waitlist w where w.batch_id=batch and w.offer_expires_at>now();
$$;
revoke all on function public.batch_seat_holders(uuid) from public, anon, authenticated;

-- Checks a learner may take a seat in a batch; staff may place learners in any active batch.
-- Locks the batch so two learners can never take the last seat at once.
create function public.claim_batch_seat(batch uuid, course uuid, learner uuid, by_staff boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.course_batches%rowtype; taken integer; held boolean;
begin
  select * into b from public.course_batches where id=batch and course_id=course for update;
  if not found or b.archived_at is not null then
    raise exception 'Choose a batch that is open for enrolment' using errcode='22023';
  end if;
  if by_staff then return; end if;
  held := exists (select from public.batch_waitlist w where w.batch_id=batch and w.learner_id=learner and w.offer_expires_at>now());
  if not held and (now()<b.enrol_opens_at or now()>=b.enrol_closes_at) then
    raise exception 'Enrolment for this batch is not open' using errcode='22023';
  end if;
  if b.seat_limit is not null then
    select count(*) into taken from public.batch_seat_holders(batch) h where h.learner_id<>learner;
    if taken>=b.seat_limit then raise exception 'This batch is full' using errcode='22023'; end if;
  end if;
end;
$$;
revoke all on function public.claim_batch_seat(uuid, uuid, uuid, boolean) from public, anon, authenticated;

-- Moves the waitlist along: drops learners who have since enrolled, releases holds that ran
-- out, and holds free seats for the next learners in line. Runs whenever the course page or
-- the staff batch page is opened, and when learners join or leave a waitlist.
create function public.refresh_batch_offers(batch uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.course_batches%rowtype; free integer; w record; hold_until timestamptz;
begin
  select * into b from public.course_batches where id=batch for update;
  if not found then return; end if;
  delete from public.batch_waitlist x using public.course_enrolments e
    where x.batch_id=batch and e.course_id=x.course_id and e.learner_id=x.learner_id
      and e.revoked_at is null and (e.expires_at is null or e.expires_at>now());
  for w in delete from public.batch_waitlist x where x.batch_id=batch and x.offer_expires_at<=now()
      and not exists (select from public.course_orders o where o.batch_id=batch and o.learner_id=x.learner_id
        and o.lesson_id is null and (o.status='paid' or (o.status='pending' and o.payment_due_at>now())))
      returning x.learner_id loop
    insert into public.learner_notifications(learner_id,kind,entity_id,message)
      values (w.learner_id,'batch',b.course_id,format('The seat held for you in %s has been released.', b.name));
  end loop;
  if not b.waitlist or b.archived_at is not null or b.seat_limit is null
    or now()<b.enrol_opens_at or now()>=b.enrol_closes_at then return; end if;
  free := b.seat_limit-(select count(*) from public.batch_seat_holders(batch));
  if free<=0 then return; end if;
  hold_until := now()+make_interval(hours => b.offer_hours);
  for w in select x.learner_id from public.batch_waitlist x where x.batch_id=batch and x.offered_at is null
      order by x.joined_at, x.learner_id limit free loop
    update public.batch_waitlist set offered_at=now(), offer_expires_at=hold_until where batch_id=batch and learner_id=w.learner_id;
    insert into public.learner_notifications(learner_id,kind,entity_id,message)
      values (w.learner_id,'batch',b.course_id,format('A seat is open for you in %s. Enrol by %s IST to keep it.', b.name,
        to_char(hold_until at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI am')));
  end loop;
end;
$$;
revoke all on function public.refresh_batch_offers(uuid) from public, anon, authenticated;

-- The batches a visitor can see on a course page, with seats left and where they stand.
-- Staff see every active batch; learners see batches still taking enrolments plus their own.
create function public.course_batch_options(course uuid)
returns table(id uuid, name text, starts_on date, ends_on date, enrol_opens_at timestamptz, enrol_closes_at timestamptz,
  class_days smallint[], class_starts time, class_ends time, seat_limit integer, seats_left integer, waitlist boolean,
  waitlist_count integer, state text, mine text, my_position integer, offer_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); staff boolean := public.is_course_staff(); visible boolean; b record;
begin
  select (c.status='published' or staff) into visible from public.courses c where c.id=course;
  if not coalesce(visible,false) then return; end if;
  for b in select x.id from public.course_batches x where x.course_id=course and x.archived_at is null
      and exists (select from public.batch_waitlist w where w.batch_id=x.id) loop
    perform public.refresh_batch_offers(b.id);
  end loop;
  return query
  with own as (
    select e.batch_id, 'enrolled'::text as status, null::integer as place, null::timestamptz as held_until
      from public.course_enrolments e where e.course_id=course and e.learner_id=actor and e.revoked_at is null
        and (e.expires_at is null or e.expires_at>now()) and e.batch_id is not null
    union all
    select o.batch_id, 'ordered', null, null from public.course_orders o where o.course_id=course and o.learner_id=actor
      and o.lesson_id is null and o.batch_id is not null and (o.status='paid' or (o.status='pending' and o.payment_due_at>now()))
    union all
    select w.batch_id, case when w.offer_expires_at>now() then 'offered' else 'waitlisted' end,
      (select count(*)::integer from public.batch_waitlist v where v.batch_id=w.batch_id and v.offered_at is null
        and (v.joined_at, v.learner_id)<=(w.joined_at, w.learner_id)),
      w.offer_expires_at
      from public.batch_waitlist w where w.course_id=course and w.learner_id=actor
  ), seats as (
    select x.*, case when x.seat_limit is null then null
      else greatest(x.seat_limit-(select count(*)::integer from public.batch_seat_holders(x.id)), 0) end as left_now
    from public.course_batches x where x.course_id=course and x.archived_at is null
  )
  select s.id, s.name, s.starts_on, s.ends_on, s.enrol_opens_at, s.enrol_closes_at, s.class_days, s.class_starts, s.class_ends,
    s.seat_limit, s.left_now, s.waitlist,
    case when staff then (select count(*)::integer from public.batch_waitlist w where w.batch_id=s.id) end,
    case when now()<s.enrol_opens_at then 'upcoming' when now()>=s.enrol_closes_at then 'closed'
      when s.left_now=0 then 'full' else 'open' end,
    m.status, m.place, m.held_until
  from seats s left join lateral (select * from own where own.batch_id=s.id
    order by case own.status when 'enrolled' then 1 when 'ordered' then 2 else 3 end limit 1) m on true
  where staff or s.enrol_closes_at>now() or m.status is not null
  order by s.starts_on, s.name, s.id;
end;
$$;
revoke all on function public.course_batch_options(uuid) from public;
grant execute on function public.course_batch_options(uuid) to anon, authenticated;

create function public.join_batch_waitlist(batch uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); b public.course_batches%rowtype; taken integer;
begin
  if not public.is_active_account() or not exists (select from public.profiles p join auth.users u on u.id=p.id
    where p.id=actor and p.role='learner' and p.deactivated_at is null and u.email_confirmed_at is not null) then
    raise exception 'Active verified learner required' using errcode='42501';
  end if;
  select x.* into b from public.course_batches x join public.courses c on c.id=x.course_id
    where x.id=batch and x.archived_at is null and c.status='published' and c.enrolment_kind='batches' for update of x;
  if not found or not b.waitlist then raise exception 'This batch does not keep a waitlist' using errcode='22023'; end if;
  if now()<b.enrol_opens_at or now()>=b.enrol_closes_at then
    raise exception 'Enrolment for this batch is not open' using errcode='22023';
  end if;
  if public.has_course_access(b.course_id) then raise exception 'You already have access to this course' using errcode='22023'; end if;
  select count(*) into taken from public.batch_seat_holders(batch) h where h.learner_id<>actor;
  if taken<b.seat_limit then raise exception 'Seats are still available in this batch' using errcode='22023'; end if;
  -- One waitlist per course: joining another batch's list replaces the earlier place.
  delete from public.batch_waitlist where course_id=b.course_id and learner_id=actor and batch_id<>batch;
  insert into public.batch_waitlist(batch_id,course_id,learner_id) values (batch,b.course_id,actor) on conflict do nothing;
end;
$$;
revoke all on function public.join_batch_waitlist(uuid) from public, anon;
grant execute on function public.join_batch_waitlist(uuid) to authenticated;

create function public.leave_batch_waitlist(batch uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.batch_waitlist where batch_id=batch and learner_id=auth.uid();
  if found then perform public.refresh_batch_offers(batch); end if;
end;
$$;
revoke all on function public.leave_batch_waitlist(uuid) from public, anon;
grant execute on function public.leave_batch_waitlist(uuid) to authenticated;

-- Enrolling, by any route, takes the learner off the course's waitlist.
create function public.clear_waitlist_on_enrol() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revoked_at is null and (new.expires_at is null or new.expires_at>now()) then
    delete from public.batch_waitlist where course_id=new.course_id and learner_id=new.learner_id;
  end if;
  return new;
end;
$$;
create trigger clear_waitlist_on_enrol after insert or update of revoked_at, expires_at, batch_id on public.course_enrolments
  for each row execute function public.clear_waitlist_on_enrol();
revoke all on function public.clear_waitlist_on_enrol() from public, anon, authenticated;

-- Staff move a learner to another batch of the same course. When access runs until the batch
-- ends, the end date moves with them.
create function public.move_enrolment_batch(course uuid, learner uuid, batch uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare previous public.course_enrolments%rowtype; c public.courses%rowtype; b public.course_batches%rowtype; ends timestamptz;
begin
  if not public.is_course_staff() then raise exception 'Staff access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  perform public.lock_course_account(course,learner);
  select * into previous from public.course_enrolments where course_id=course and learner_id=learner and revoked_at is null for update;
  if not found then raise exception 'Active enrolment not found' using errcode='P0002'; end if;
  perform public.claim_batch_seat(batch, course, learner, true);
  select * into b from public.course_batches where id=batch;
  select * into c from public.courses where id=course;
  if previous.batch_id is not distinct from batch then return; end if;
  ends := case when c.access_mode='batch_end'
    then ((b.ends_on + 1 + c.access_after_end_days)::timestamp at time zone 'Asia/Kolkata') else previous.expires_at end;
  update public.course_enrolments set batch_id=batch, expires_at=ends where course_id=course and learner_id=learner;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),learner,'course_enrolments','UPDATE',jsonb_build_object('course',course,'state','Batch changed',
      'before',previous.batch_id,'after',batch,'previous_expiry',previous.expires_at,'expires_at',ends,'reason',btrim(reason)));
  if previous.batch_id is not null then perform public.refresh_batch_offers(previous.batch_id); end if;
end;
$$;
revoke all on function public.move_enrolment_batch(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.move_enrolment_batch(uuid, uuid, uuid, text) to authenticated;

-- Whether a lesson that may belong to one batch is part of this learner's course.
create function public.lesson_batch_matches(lesson_batch uuid, course uuid, learner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lesson_batch is null or exists (select from public.course_enrolments e
    where e.course_id=course and e.learner_id=learner and e.batch_id=lesson_batch);
$$;
revoke all on function public.lesson_batch_matches(uuid, uuid, uuid) from public, anon, authenticated;

-- Access period "until the batch ends + X days" counts from midnight IST after the last day.
create or replace function public.apply_course_access_default() returns trigger
language plpgsql set search_path = '' as $$
declare c public.courses%rowtype; b public.course_batches%rowtype;
begin
  if new.expires_at is null then
    select * into c from public.courses where id=new.course_id;
    if c.access_mode='batch_end' then
      select * into b from public.course_batches where id=new.batch_id;
      if not found then raise exception 'Choose a batch for this learner' using errcode='22023'; end if;
      new.expires_at := (b.ends_on + 1 + c.access_after_end_days)::timestamp at time zone 'Asia/Kolkata';
    elsif c.access_mode='date' then
      new.expires_at := c.access_until;
    else
      new.expires_at := new.granted_at + make_interval(days => c.default_access_days);
    end if;
    if new.expires_at <= new.granted_at then
      raise exception 'The access period for this course has already ended' using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.course_setup_problems(c courses)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select array_remove(array[
    case when c.language is null then 'Course language' end,
    case when c.duration_minutes is null then 'Total hours' end,
    case when c.weekly_effort_hours is null then 'Weekly effort' end,
    case when c.lesson_order is null then 'Lesson order' end,
    case when c.lesson_release is null then 'How lessons are released' end,
    case when c.join_window_minutes is null then 'When the Join button appears' end,
    case when c.recording_access is null then 'How long recordings stay available' end,
    case when c.enrolment_kind is null then 'How learners join' end,
    case when c.enrolment_kind='batches' and not exists (select from public.course_batches b
      where b.course_id=c.id and b.archived_at is null) then 'At least one batch' end,
    case when c.access_mode is null then 'Access period' end,
    case when c.access_mode='date' and c.access_until<=now() then 'Access end date has passed' end,
    case when c.after_expiry is null then 'What learners keep after access ends' end,
    case when c.certificate_enabled is null then 'Whether the course awards a certificate' end,
    case when c.certificate_enabled and c.certificate_lessons is null then 'Lessons needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_attendance is null then 'Live sessions needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_quiz is null then 'Quizzes needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_quiz<>'none' and c.certificate_min_score is null then 'Minimum certificate score' end,
    case when c.certificate_enabled and c.certificate_issue is null then 'How certificates are issued' end,
    case when c.certificate_enabled and c.certificate_valid_months is null then 'When certificates expire' end,
    case when c.certificate_enabled and c.certificate_result_display is null then 'Score or grade on the certificate' end,
    case when c.certificate_enabled and c.certificate_result_display in ('grade','both')
      and jsonb_array_length(c.certificate_grades)=0 then 'Grade bands' end,
    case when c.certificate_enabled and c.certificate_show_hours is null then 'Course hours on the certificate' end
  ], null);
$function$;

drop function public.join_free_course(uuid);
create function public.join_free_course(course uuid, batch uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); kind text;
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = actor and p.role = 'learner' and p.deactivated_at is null and u.email_confirmed_at is not null)
  then raise exception 'Active verified learner required' using errcode = '42501'; end if;
  select enrolment_kind into kind from public.courses where id = course and status = 'published' and free_enrolment for share;
  if not found then raise exception 'Free enrolment is unavailable' using errcode = '22023'; end if;
  if exists (select 1 from public.course_enrolments where course_id=course and learner_id=actor and revoked_at is not null)
  then raise exception 'Contact staff to restore course access' using errcode = '42501'; end if;
  if kind is distinct from 'batches' then
    insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason)
      values (course,actor,actor,'Free self-enrolment') on conflict do nothing;
    return;
  end if;
  if batch is null then raise exception 'Choose a batch' using errcode='22023'; end if;
  perform public.lock_course_account(course,actor);
  if public.has_course_access(course) then return; end if;
  perform public.claim_batch_seat(batch, course, actor);
  -- A learner whose earlier access has ended may join a new batch.
  insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason,batch_id)
    values (course,actor,actor,'Free self-enrolment',batch)
  on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by, granted_at=excluded.granted_at,
    grant_reason=excluded.grant_reason, batch_id=excluded.batch_id, expires_at=excluded.expires_at
  where course_enrolments.revoked_at is null and course_enrolments.expires_at<=now();
end;
$$;
revoke all on function public.join_free_course(uuid, uuid) from public, anon;
grant execute on function public.join_free_course(uuid, uuid) to authenticated;

drop function public.start_checkout(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.start_checkout(course uuid, lesson uuid DEFAULT NULL::uuid, code text DEFAULT NULL::text, batch uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  normalized text := nullif(upper(btrim(code)),'');
  entry public.course_orders%rowtype;
  saved public.course_orders%rowtype;
  product public.courses%rowtype;
  unit public.lessons%rowtype;
  current_access public.course_enrolments%rowtype;
  voucher public.checkout_coupons%rowtype;
  replaces uuid;
  due_at timestamptz;
  base integer;
  discount integer := 0;
  tax integer;
  tax_rate integer;
  payable integer;
  caption text;
  terms jsonb;
  expired boolean;
  lapsed boolean;
  invalid_voucher boolean := false;
  reprice_reason constant text := 'Payment window lapsed, order re-priced';
  chosen uuid;
begin
  if not public.is_active_account() or not exists (select from public.profiles p where p.id=actor and p.role='learner') then
    raise exception 'Active learner required' using errcode='42501';
  end if;
  if normalized is not null and normalized !~ '^[A-Z0-9][A-Z0-9-]{2,31}$' then
    raise exception 'Enter a valid coupon code' using errcode='22023';
  end if;
  perform public.lock_course_account(course,actor);
  select * into current_access from public.course_enrolments where course_id=course and learner_id=actor;
  expired := coalesce(current_access.expires_at<=now(),false);
  select * into product from public.courses where id=course and status='published' for share;
  if not found then raise exception 'This course is not available for payment' using errcode='22023'; end if;

  tax_rate := product.tax_basis_points;
  if lesson is not null then
    if not public.has_course_access(course) then raise exception 'You need active course access to buy this lesson' using errcode='42501'; end if;
    select * into unit from public.lessons where id=lesson and course_id=course and is_special and published for share;
    if not found then raise exception 'This special lesson is not available' using errcode='22023'; end if;
    if public.has_lesson_access(course,lesson) then
      select o.* into entry from public.special_lesson_access a join public.course_orders o on o.id=a.order_id
        where a.lesson_id=lesson and a.learner_id=actor and a.course_granted_at=current_access.granted_at
          and a.revoked_at is null and a.expires_at>now() and o.amount_paise=0
          and normalized is not null and o.coupon_code=normalized limit 1;
      if found then return entry.id; end if;
      raise exception 'You already have access to this lesson' using errcode='22023';
    end if;
    base := unit.special_price_paise;
    caption := unit.title;
    terms := jsonb_build_object('price_paise',base,'tax_basis_points',tax_rate);
  else
    if current_access.course_id is not null and current_access.revoked_at is null and not expired then
      select * into entry from public.course_orders o where o.id=current_access.source_order_id and o.amount_paise=0
        and normalized is not null and o.coupon_code=normalized;
      if found then return entry.id; end if;
      raise exception 'You already have access to this course' using errcode='22023';
    end if;
    if not expired and exists (select from public.course_orders o where o.course_id=course and o.learner_id=actor
      and o.lesson_id is null and o.status='approved') then
      raise exception 'Contact Worxana to restore your course access' using errcode='22023';
    end if;
    base := case when expired and product.returning_price_kind='fixed' then product.returning_price_value
      when expired and product.returning_price_kind='percent' then product.price_paise -
        round(product.price_paise::numeric*product.returning_price_value/10000)::integer else product.price_paise end;
    caption := product.title;
    terms := jsonb_build_object('price_paise',product.price_paise,'tax_basis_points',tax_rate,
      'returning_kind',case when expired then product.returning_price_kind end,
      'returning_value',case when expired then product.returning_price_value end);
  end if;

  select o.* into entry from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.lesson_id is not distinct from lesson and o.status in ('pending','paid') for update;
  if entry.status='paid' or entry.cancellation_requested_at is not null then
    if normalized is not null and normalized is distinct from entry.coupon_code then
      raise exception 'Coupons can only be changed on open, unpaid orders' using errcode='22023';
    end if;
    return entry.id;
  end if;
  if lesson is null and product.enrolment_kind='batches' then
    chosen := coalesce(batch, entry.batch_id);
    if chosen is null then raise exception 'Choose a batch' using errcode='22023'; end if;
    -- An order already holding this seat may come back to checkout after enrolment closes.
    if entry.id is null or entry.batch_id is distinct from chosen or entry.payment_due_at<=now() then
      perform public.claim_batch_seat(chosen, course, actor);
    end if;
    if entry.id is not null and entry.batch_id is distinct from chosen then
      update public.course_orders set batch_id=chosen where id=entry.id;
      entry.batch_id := chosen;
    end if;
  end if;
  lapsed := entry.payment_due_at<=now();
  if entry.id is not null and not lapsed and (normalized is null or normalized=entry.coupon_code) then return entry.id; end if;

  -- Lock both coupons in the same order when a reservation might move between them.
  perform 1 from public.checkout_coupons c where c.id=entry.coupon_id or c.code=normalized order by c.id for update;
  if lapsed and entry.coupon_id is not null then
    begin
      voucher := public.checkout_coupon(entry.coupon_code,course,lesson,actor,entry.id);
      invalid_voucher := voucher.id is distinct from entry.coupon_id;
    exception when sqlstate '22023' then
      invalid_voucher := true;
    end;
    discount := coalesce(public.checkout_coupon_discount(base,voucher),0);
  end if;

  if lapsed and (invalid_voucher or (entry.quote_terms is not null and entry.quote_terms is distinct from terms)
    or coalesce(entry.subtotal_paise,entry.amount_paise+entry.discount_paise-entry.tax_paise) is distinct from base
    or entry.discount_paise is distinct from discount
    or entry.tax_paise is distinct from round((base-discount)::numeric*tax_rate/10000)::integer) then
    replaces := entry.id;
    update public.course_orders set status='cancelled',closed_at=now(),close_reason=reprice_reason where id=replaces;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,replaces,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window lapsed, order re-priced','before','pending','after','cancelled',
        'amount_paise',entry.amount_paise,'reason',reprice_reason));
    entry := null;
  end if;

  if entry.id is not null and not lapsed then
    base := coalesce(entry.subtotal_paise,entry.amount_paise+entry.discount_paise-entry.tax_paise);
    if entry.quote_terms is null and entry.tax_paise<>round((base-entry.discount_paise)::numeric*tax_rate/10000)::integer then
      raise exception 'This order needs a fresh quote before a coupon can be applied' using errcode='22023';
    end if;
    tax_rate := coalesce((entry.quote_terms->>'tax_basis_points')::integer,tax_rate);
    terms := entry.quote_terms;
  end if;
  if base is null then raise exception 'This purchase is not available yet' using errcode='22023'; end if;
  select now()+make_interval(hours=>s.payment_window_hours) into strict due_at from public.checkout_settings s where s.singleton;
  if entry.id is not null and lapsed then
    update public.course_orders set payment_due_at=due_at where id=entry.id;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.id,'course_orders','UPDATE',
      jsonb_build_object('state','Payment window reopened','previous_payment_due_at',entry.payment_due_at,'payment_due_at',due_at));
    if normalized is null or normalized=entry.coupon_code then return entry.id; end if;
  end if;

  voucher := null;
  if normalized is not null then voucher := public.checkout_coupon(normalized,course,lesson,actor,entry.id); end if;
  discount := coalesce(public.checkout_coupon_discount(base,voucher),0);
  tax := round((base-discount)::numeric*tax_rate/10000)::integer;
  payable := base-discount+tax;

  if entry.id is null then
    insert into public.course_orders(course_id,lesson_id,learner_id,item_title,subtotal_paise,discount_paise,tax_paise,amount_paise,
      coupon_id,coupon_code,payment_due_at,status,approved_at,quote_terms,batch_id)
    values (course,lesson,actor,caption,base,discount,tax,payable,voucher.id,voucher.code,due_at,
      case when payable=0 then 'approved' else 'pending' end,case when payable=0 then now() end,terms,chosen)
    returning * into saved;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,saved.id,'course_orders','INSERT',
      jsonb_build_object('state',case when payable=0 then 'Access approved without payment' else 'Order opened' end,
        'course',course,'lesson',lesson,'subtotal_paise',base,'discount_paise',discount,'tax_paise',tax,'amount_paise',payable,
        'payment_due_at',due_at,'replaces_order',replaces));
  else
    update public.course_orders set subtotal_paise=base,discount_paise=discount,tax_paise=tax,amount_paise=payable,
      coupon_id=voucher.id,coupon_code=voucher.code,status=case when payable=0 then 'approved' else 'pending' end,
      approved_at=case when payable=0 then now() end where id=entry.id returning * into saved;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,saved.id,'course_orders','UPDATE',
      jsonb_build_object('state','Coupon applied to unpaid order',
        'before',jsonb_build_object('coupon_code',entry.coupon_code,'discount_paise',entry.discount_paise,'tax_paise',entry.tax_paise,'amount_paise',entry.amount_paise),
        'after',jsonb_build_object('coupon_code',saved.coupon_code,'discount_paise',saved.discount_paise,'tax_paise',saved.tax_paise,'amount_paise',saved.amount_paise)));
    if entry.coupon_id is not null and entry.coupon_id is distinct from voucher.id then
      insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,entry.coupon_id,'checkout_coupons','UPDATE',
        jsonb_build_object('state','Coupon use released','code',entry.coupon_code,'order',entry.id,'reason','Coupon replaced on unpaid order'));
    end if;
  end if;
  if voucher.id is not null and voucher.id is distinct from entry.coupon_id then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes) values (actor,voucher.id,'checkout_coupons','UPDATE',
      jsonb_build_object('state','Coupon redeemed','code',voucher.code,'order',saved.id,'discount_paise',discount));
  end if;
  if payable=0 then perform public.fulfil_course_order(saved,actor,coalesce('Coupon ' || voucher.code,'Returning learner price')); end if;
  return saved.id;
end;
$function$;
revoke all on function public.start_checkout(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.start_checkout(uuid, uuid, text, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.fulfil_course_order(entry course_orders, actor uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare definition public.lessons%rowtype; current_access public.course_enrolments%rowtype; deadline timestamptz;
begin
  perform 1 from public.courses where id=entry.course_id and status='published' for share;
  if not found then raise exception 'A published course is required' using errcode='22023'; end if;
  perform 1 from public.profiles where id=entry.learner_id and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'An active learner is required' using errcode='22023'; end if;
  if entry.lesson_id is null then
    insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason,source_order_id,batch_id)
      values (entry.course_id,entry.learner_id,actor,reason,entry.id,entry.batch_id)
    on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=excluded.granted_at,
      grant_reason=excluded.grant_reason,source_order_id=excluded.source_order_id,batch_id=excluded.batch_id,
      revoked_at=null,revoked_by=null,revoke_reason=null,expires_at=excluded.expires_at
    where course_enrolments.revoked_at is not null or course_enrolments.expires_at<=now();
    if not found then raise exception 'This learner already has course access' using errcode='22023'; end if;
    return;
  end if;
  select * into definition from public.lessons where id=entry.lesson_id and course_id=entry.course_id and is_special and published for share;
  if not found then raise exception 'A published special lesson is required' using errcode='22023'; end if;
  select * into current_access from public.course_enrolments where course_id=entry.course_id and learner_id=entry.learner_id
    and revoked_at is null and (expires_at is null or expires_at>now()) for update;
  if not found then raise exception 'The learner needs active course access for this lesson' using errcode='22023'; end if;
  if exists (select from public.special_lesson_access a where a.learner_id=entry.learner_id and a.lesson_id=entry.lesson_id
    and a.revoked_at is null and a.expires_at>now() and a.course_granted_at=current_access.granted_at) then
    raise exception 'This learner already has access to the special lesson' using errcode='22023';
  end if;
  deadline := least(now()+make_interval(days=>definition.special_access_days),current_access.expires_at);
  insert into public.special_lesson_access(order_id,learner_id,course_id,lesson_id,course_granted_at,starts_at,expires_at)
    values (entry.id,entry.learner_id,entry.course_id,entry.lesson_id,current_access.granted_at,now(),deadline);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (actor,entry.id,'special_lesson_access','INSERT',jsonb_build_object('lesson',entry.lesson_id,'learner',entry.learner_id,
      'after','Granted','expires_at',deadline,'reason',reason));
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    values (entry.learner_id,'payment',entry.id,'Your special lesson is unlocked.');
end;
$function$;

drop function public.grant_course_access(uuid, text, text);
CREATE OR REPLACE FUNCTION public.grant_course_access(course uuid, learner_email text, reason text, batch uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target uuid; existing public.course_enrolments%rowtype; kind text;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode='22023';
  end if;
  select p.id into target from public.profiles p join auth.users u on u.id=p.id
    where u.email=lower(btrim(learner_email)) and u.email_confirmed_at is not null and p.role='learner' and p.deactivated_at is null;
  if target is null then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  perform public.lock_course_account(course,target);
  perform 1 from public.profiles where id=target and role='learner' and deactivated_at is null for share;
  if not found then raise exception 'Active verified learner not found' using errcode='P0002'; end if;
  select enrolment_kind into kind from public.courses where id=course and status='published' for share;
  if not found then raise exception 'Publish the course first' using errcode='22023'; end if;
  if kind='batches' then
    if batch is null then raise exception 'Choose a batch' using errcode='22023'; end if;
    perform public.claim_batch_seat(batch, course, target, true);
  else
    batch := null;
  end if;
  select * into existing from public.course_enrolments where learner_id=target and course_id=course for update;
  if found and existing.revoked_at is null and (existing.expires_at is null or existing.expires_at>now()) then return; end if;
  if existing.source_order_id is not null and existing.revoked_at is not null
    and (existing.expires_at is null or existing.expires_at>now())
    and exists (select from public.course_orders o where o.id=existing.source_order_id and o.status='approved') then
    -- Preserve payment linkage and the existing dates when undoing a revocation.
    update public.course_enrolments set revoked_at=null, revoked_by=null, revoke_reason=null, grant_reason=btrim(reason),
      batch_id=coalesce(batch,batch_id)
      where course_id=course and learner_id=target;
  else
    insert into public.course_enrolments(course_id,learner_id,granted_by,grant_reason,batch_id)
      values (course,target,auth.uid(),btrim(reason),batch)
    on conflict (learner_id,course_id) do update set granted_by=excluded.granted_by,granted_at=excluded.granted_at,
      grant_reason=excluded.grant_reason,batch_id=excluded.batch_id,source_order_id=null,revoked_at=null,revoked_by=null,revoke_reason=null,expires_at=excluded.expires_at;
  end if;
end;
$function$;
revoke all on function public.grant_course_access(uuid, text, text, uuid) from public, anon;
grant execute on function public.grant_course_access(uuid, text, text, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.has_lesson_access(course uuid, lesson uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.has_course_access(course) and exists (
    select from public.lessons l where l.id=lesson and l.course_id=course and l.published and l.archived_at is null
      and public.lesson_batch_matches(l.batch_id, course, auth.uid())
      and (not l.is_special or exists (
        select from public.special_lesson_access a
        join public.course_enrolments e on e.course_id=a.course_id and e.learner_id=a.learner_id
        where a.lesson_id=l.id and a.learner_id=auth.uid() and a.revoked_at is null
          and a.course_granted_at=e.granted_at and a.expires_at>now()
      )))
    and coalesce((select g.is_open from public.lesson_gate(course, lesson, auth.uid()) g), false);
$function$;

CREATE OR REPLACE FUNCTION public.has_lesson_read_access(course uuid, lesson uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.has_lesson_access(course, lesson) or (public.course_read_only(course)
    and exists (select from public.lessons l where l.id=lesson and l.course_id=course and l.published
      and l.archived_at is null and not l.is_special and public.lesson_batch_matches(l.batch_id, course, auth.uid()))
    and coalesce((select g.is_open from public.lesson_gate(course, lesson, auth.uid()) g), false));
$function$;

CREATE OR REPLACE FUNCTION public.learner_lesson_outline(course uuid)
 RETURNS TABLE(id uuid, title text, module_title text, "position" integer, session_starts_at timestamp with time zone, is_special boolean, locked boolean, special_price_paise integer, opens_at timestamp with time zone, expires_at timestamp with time zone, special_access_days integer, course_expires_at timestamp with time zone, held text, available_at timestamp with time zone, session_ends_at timestamp with time zone, release_after_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select l.id,l.title,case when gate.can_open then l.module_title end,l.position,
    case when gate.can_open then l.session_starts_at end,l.is_special,not gate.can_open,l.special_price_paise,
    case when gate.can_open then entitlement.starts_at end,
    case when gate.can_open and l.is_special then least(entitlement.expires_at,e.expires_at) end,
    case when l.is_special then l.special_access_days end,e.expires_at,
    case when gate.can_open and not g.is_open then g.reason end,
    case when gate.can_open and not g.is_open then g.opens_at end,
    case when gate.can_open then l.session_ends_at end,
    case when gate.can_open and c.lesson_release='days' then l.release_after_days end
  from public.lessons l
  join public.courses c on c.id=l.course_id
  join public.course_enrolments e on e.course_id=l.course_id and e.learner_id=auth.uid() and e.revoked_at is null
  cross join lateral (select public.has_course_access(course) as live) access
  left join lateral (
    select a.starts_at,a.expires_at from public.special_lesson_access a where a.lesson_id=l.id and a.learner_id=e.learner_id
      and a.course_granted_at=e.granted_at and a.revoked_at is null and a.expires_at>now()
    order by a.expires_at desc limit 1
  ) entitlement on l.is_special
  cross join lateral (select (not l.is_special or entitlement.expires_at is not null) and (access.live or not l.is_special) as can_open) gate
  cross join lateral public.lesson_gate(course, l.id, auth.uid()) g
  where l.course_id=course and l.published and l.archived_at is null and public.lesson_batch_matches(l.batch_id, course, auth.uid())
    and (access.live or public.course_read_only(course))
  order by l.position,l.id;
$function$;

CREATE OR REPLACE FUNCTION public.learner_lessons_done(course uuid, learner uuid, module text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('total',count(*),'done',count(p.completed_at)
    filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at))
  from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=learner
  where l.course_id=course and l.published and l.archived_at is null and not l.is_special
    and public.lesson_batch_matches(l.batch_id, course, learner)
    and (module is null or l.module_title=module);
$function$;

CREATE OR REPLACE FUNCTION public.learner_course_overview()
 RETURNS TABLE(course_id uuid, title text, granted_at timestamp with time zone, total_lessons bigint, completed_lessons bigint, continue_lesson uuid, quiz_pending boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.id,c.title,e.granted_at,stats.total,stats.completed,coalesce(recent.lesson_id,first_lesson.id),
    exists (select 1 from public.course_quizzes q where q.course_id=c.id and q.published and coalesce(q.kind,'graded')='graded'
      and public.quiz_attempts_used(q.id,e.learner_id)<public.quiz_attempt_allowance(q.id,e.learner_id)
      and not coalesce((public.quiz_counted_attempt(q.id,e.learner_id)).passed,false))
  from public.course_enrolments e join public.courses c on c.id=e.course_id
  cross join lateral (
    select count(*) total,count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at) completed
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=e.learner_id
    where l.course_id=c.id and l.published and not l.is_special and public.lesson_batch_matches(l.batch_id, c.id, e.learner_id)
  ) stats
  left join lateral (
    select p.lesson_id from public.lesson_progress p join public.lessons l on l.id=p.lesson_id
    where p.course_id=c.id and p.learner_id=e.learner_id and l.published and not l.is_special
      and public.lesson_batch_matches(l.batch_id, c.id, e.learner_id) order by p.viewed_at desc,p.lesson_id limit 1
  ) recent on true
  left join lateral (
    select l.id from public.lessons l where l.course_id=c.id and l.published and not l.is_special
      and public.lesson_batch_matches(l.batch_id, c.id, e.learner_id) order by l.position,l.id limit 1
  ) first_lesson on true
  where public.is_active_account() and e.learner_id=auth.uid() and e.revoked_at is null
    and (e.expires_at is null or e.expires_at>now()) and c.status='published';
$function$;

CREATE OR REPLACE FUNCTION public.certificate_progress(course uuid, learner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.courses%rowtype;
  total_lessons bigint; done_lessons bigint; total_sessions bigint; attended bigint;
  q record; counted public.quiz_attempts%rowtype; released boolean; passed boolean; pct numeric;
  quizzes jsonb := '[]'; required_count integer := 0; quizzes_met boolean := true; score_met boolean := true;
  required_scores numeric[] := '{}'; other_scores numeric[] := '{}'; score numeric; grade text;
  lessons_met boolean; attendance_met boolean; ready boolean; minimum numeric;
begin
  select * into c from public.courses where id=course;
  if not found then return null; end if;
  select count(*),count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at),
    count(l.meet_url),count(a.lesson_id) filter (where l.meet_url is not null and a.present
      and (l.session_starts_at is null or a.marked_at>=l.session_starts_at)) into total_lessons,done_lessons,total_sessions,attended
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=learner
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=learner
    where l.course_id=course and l.published and not l.is_special and public.lesson_batch_matches(l.batch_id, course, learner);
  lessons_met := coalesce(c.certificate_lessons,0)=0 or (total_lessons>0 and done_lessons*100>=c.certificate_lessons*total_lessons);
  attendance_met := coalesce(c.certificate_attendance,0)=0
    or (total_sessions>0 and attended*100>=c.certificate_attendance*total_sessions);
  minimum := case when c.certificate_quiz is distinct from 'none' then coalesce(c.certificate_min_score,0) else 0 end;

  if c.certificate_quiz='required' and not exists (
    select 1 from public.course_quizzes where course_id=course and is_final and first_published_at is not null) then
    quizzes_met := false;
  end if;
  for q in select cq.id, cq.title, cq.is_final, cq.kind,
      case c.certificate_quiz when 'required' then cq.is_final when 'if_configured' then cq.is_final
        when 'all' then cq.kind='graded' else false end as required
    from public.course_quizzes cq where cq.course_id=course and cq.first_published_at is not null and cq.kind is distinct from 'survey'
    order by cq.is_final, cq.position nulls last, cq.title loop
    counted := public.quiz_counted_attempt(q.id, learner);
    released := public.quiz_results_released(q.id);
    passed := released and coalesce(counted.passed,false);
    pct := case when released then counted.percent end;
    if q.required then
      required_count := required_count+1;
      if not passed then quizzes_met := false; end if;
      if minimum>0 and coalesce(pct,-1)<minimum then score_met := false; end if;
      if pct is not null then required_scores := required_scores || pct; end if;
    elsif q.kind='graded' and pct is not null then
      other_scores := other_scores || pct;
    end if;
    if q.required or q.kind='graded' then
      quizzes := quizzes || jsonb_build_object('id',q.id,'title',q.title,'final',q.is_final,'required',q.required,
        'passed',passed,'percent',pct,'released',released,'attempted',counted.id is not null);
    end if;
  end loop;
  score := round(coalesce((select avg(v) from unnest(required_scores) v), (select avg(v) from unnest(other_scores) v)), 2);
  if score is not null then
    select band->>'label' into grade from jsonb_array_elements(c.certificate_grades) band
      where (band->>'min')::numeric<=score order by (band->>'min')::numeric desc limit 1;
  end if;
  ready := c.certificate_enabled is true and c.certificate_lessons is not null and c.certificate_attendance is not null
    and c.certificate_quiz is not null and c.certificate_issue is not null;
  return jsonb_build_object(
    'enabled', c.certificate_enabled is true, 'ready', ready, 'issue', c.certificate_issue,
    'lessons', jsonb_build_object('required', c.certificate_lessons, 'done', done_lessons, 'total', total_lessons, 'met', lessons_met),
    'attendance', jsonb_build_object('required', c.certificate_attendance, 'attended', attended, 'total', total_sessions, 'met', attendance_met),
    'quiz_rule', c.certificate_quiz, 'min_score', minimum, 'quizzes', quizzes, 'quizzes_met', quizzes_met, 'score_met', score_met,
    'score', score, 'grade', grade, 'valid_months', c.certificate_valid_months,
    'eligible', ready and lessons_met and attendance_met and quizzes_met and score_met);
end;
$function$;

CREATE OR REPLACE FUNCTION public.lesson_gate(course uuid, lesson uuid, learner uuid)
 RETURNS TABLE(is_open boolean, reason text, opens_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not (r.held or o.held), case when r.held then 'release' when o.held then 'order' end, case when r.held then r.at end
  from public.lessons l
  join public.courses c on c.id=l.course_id
  join public.course_enrolments e on e.course_id=l.course_id and e.learner_id=learner and e.revoked_at is null
  cross join lateral (select e.expires_at is not null and e.expires_at<=now() as ended) k
  cross join lateral (select case
      when l.is_special then null
      when c.lesson_release='date' then l.release_at
      when c.lesson_release='days' and l.release_after_days is not null
        then e.granted_at + make_interval(days => l.release_after_days)
    end as at) r0
  cross join lateral (select r0.at is not null and r0.at > case when k.ended then e.expires_at else now() end as held, r0.at) r
  cross join lateral (select c.lesson_order='sequential' and not l.is_special and not k.ended and exists (
      select from public.lessons p where p.course_id=l.course_id and p.published and p.archived_at is null and not p.is_special
        and public.lesson_batch_matches(p.batch_id, l.course_id, learner)
        and (p.position,p.id) < (l.position,l.id)
        and not exists (select from public.lesson_progress g where g.learner_id=learner and g.lesson_id=p.id
          and g.completed_at is not null and (p.session_starts_at is null or g.completed_at>=p.session_starts_at))
    ) as held) o
  where l.id=lesson and l.course_id=course;
$function$;

CREATE OR REPLACE FUNCTION public.course_attendance_roster(course uuid, lesson uuid)
 RETURNS TABLE(learner_id uuid, present boolean, marked_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with grants as (
    select e.learner_id,e.granted_at,e.expires_at,e.revoked_at
    from public.course_enrolments e where e.course_id=course
    union all
    select h.learner_id,h.granted_at,h.expires_at,h.revoked_at
    from public.course_access_history h where h.course_id=course
  ), candidates as (
    select g.learner_id from grants g
    union
    select a.learner_id from public.course_attendance a
    where a.course_id=course and a.lesson_id=lesson
  )
  select e.learner_id,a.present,a.marked_at from candidates e
  join public.lessons l on l.course_id=course and l.id=lesson and l.meet_url is not null
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and (a.learner_id is not null or (l.published and exists (
    select from grants g join public.profiles p on p.id=g.learner_id
    where g.learner_id=e.learner_id
      and g.granted_at<=coalesce(l.session_starts_at,now())
      and (g.revoked_at is null or g.revoked_at>coalesce(l.session_starts_at,now()))
      and (g.expires_at is null or g.expires_at>coalesce(l.session_starts_at,now()))
      and p.deactivated_at is null
      and public.lesson_batch_matches(l.batch_id, course, e.learner_id)
      and (not l.is_special or exists (select from public.special_lesson_access s
        where s.lesson_id=lesson and s.learner_id=e.learner_id and s.course_granted_at=g.granted_at
          and s.starts_at<=coalesce(l.session_starts_at,now())
          and s.expires_at>coalesce(l.session_starts_at,now())
          and (s.revoked_at is null or s.revoked_at>coalesce(l.session_starts_at,now()))))
  )));
$function$;

CREATE OR REPLACE FUNCTION public.has_meet_session_access(course uuid, lesson uuid, learner uuid, session_date timestamp with time zone, special boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with grants as (
    select e.learner_id,e.granted_at,e.expires_at,e.revoked_at from public.course_enrolments e
    where e.course_id=course and e.learner_id=learner
    union all
    select h.learner_id,h.granted_at,h.expires_at,h.revoked_at from public.course_access_history h
    where h.course_id=course and h.learner_id=learner
  )
  select public.lesson_batch_matches((select l.batch_id from public.lessons l where l.id=lesson), course, learner) and exists (
    select from grants e join public.profiles p on p.id=e.learner_id
    where e.granted_at<=session_date and (e.revoked_at is null or e.revoked_at>session_date)
      and (e.expires_at is null or e.expires_at>session_date) and p.deactivated_at is null
      and (not special or exists (select from public.special_lesson_access a
        where a.lesson_id=lesson and a.learner_id=learner and a.course_granted_at=e.granted_at
          and a.starts_at<=session_date and a.expires_at>session_date
          and (a.revoked_at is null or a.revoked_at>session_date)))
  );
$function$;
