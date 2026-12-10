-- Preserve a stable end time for Drive permissions when a course becomes unavailable.
-- Existing unpublished courses use the migration time: earlier archive timestamps were not stored.
alter table public.courses add column recording_unavailable_at timestamptz;
update public.courses set recording_unavailable_at=statement_timestamp() where status <> 'published';
create function public.set_course_recording_availability() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'published' then
    new.recording_unavailable_at := null;
  elsif tg_op = 'INSERT' then
    new.recording_unavailable_at := statement_timestamp();
  elsif old.status = 'published' or old.recording_unavailable_at is null then
    new.recording_unavailable_at := statement_timestamp();
  else
    new.recording_unavailable_at := old.recording_unavailable_at;
  end if;
  return new;
end;
$$;
create trigger course_recording_availability before insert or update on public.courses
for each row execute function public.set_course_recording_availability();

create or replace function public.drive_sharing_to_remove()
returns table (learner_id uuid, learner_name text, learner_email text, lesson_id uuid, lesson_title text,
  course_id uuid, course_title text, recording_url text, recording_key text, ended_at timestamptz, end_reason text)
language sql stable security definer set search_path = '' as $$
  with revision_states as (
    select r.lesson_id,r.course_id,r.recorded_at,r.revision_sequence,r.content->>'title' as title,
      r.content->>'drive_url' as url,coalesce((r.content->>'is_special')::boolean,false) as special,
      (r.operation='DELETE' or r.content->>'published' is distinct from 'true') as withdrawn,
      case when r.operation<>'DELETE' and r.content->>'published'='true'
        and r.content->>'drive_restricted'='true'
        and r.content->>'drive_url' like 'https://drive.google.com/%'
        then public.drive_recording_key(r.content->>'drive_url') end as file_key
    from public.lesson_revisions r where public.is_super_admin()
  ), timeline as (
    select s.*,lag(s.file_key) over history as previous_key,lag(s.special) over history as previous_special
    from revision_states s
    window history as (partition by s.lesson_id order by s.recorded_at,s.revision_sequence)
  ), recording_periods as (
    select t.*,lead(t.recorded_at) over history as retired_at,
      case when lead(t.withdrawn) over history then 'Recording removed' else 'Recording replaced' end as retirement_reason
    from timeline t where (t.file_key,t.special) is distinct from (t.previous_key,t.previous_special)
    window history as (partition by t.lesson_id order by t.recorded_at,t.revision_sequence)
  ), recordings as (
    select r.lesson_id,r.course_id,r.title,r.url,r.special,r.file_key,r.recorded_at as confirmed_at,r.retired_at,r.retirement_reason
    from recording_periods r where r.file_key is not null and r.retired_at is not null
    union all
    select l.id,l.course_id,l.title,l.drive_url,l.is_special,live.file_key,
      coalesce(r.recorded_at,'-infinity'::timestamptz),
      case when c.status <> 'published' then c.recording_unavailable_at end,
      case when c.status <> 'published' then 'Course unpublished' end
    from public.lessons l join public.courses c on c.id=l.course_id
    cross join lateral (select public.drive_recording_key(l.drive_url) as file_key) live
    left join recording_periods r on r.lesson_id=l.id and r.file_key=live.file_key and r.retired_at is null
    where public.is_super_admin() and l.published and l.archived_at is null
      and l.drive_restricted and l.drive_url like 'https://drive.google.com/%'
  ), grants as (
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,true as current_grant from public.course_enrolments
    union all
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,false from public.course_access_history
  ), course_periods as (
    select g.*,least(g.expires_at,g.revoked_at,p.deactivated_at) as closed_at,
      case when g.expires_at=least(g.expires_at,g.revoked_at,p.deactivated_at) then 'Expired'
        when g.revoked_at=least(g.expires_at,g.revoked_at,p.deactivated_at) and exists (
          select from public.bank_payment_events b where b.order_id=g.source_order_id and b.kind='refund' and b.recorded_at=g.revoked_at
        ) then 'Refunded' else 'Removed' end as reason
    from grants g join public.profiles p on p.id=g.learner_id and p.role='learner'
    where public.is_super_admin()
  ), entitlements as (
    select e.learner_id,r.*,e.granted_at as starts_at,e.closed_at,e.current_grant,e.reason
    from course_periods e join recordings r on r.course_id=e.course_id and not r.special
    union all
    select a.learner_id,r.*,greatest(a.starts_at,e.granted_at),least(e.closed_at,a.expires_at,a.revoked_at),e.current_grant,
      case when e.closed_at=least(e.closed_at,a.expires_at,a.revoked_at) then e.reason
        when a.expires_at=least(e.closed_at,a.expires_at,a.revoked_at) then 'Expired'
        when o.status='refunded' and exists (
          select from public.bank_payment_events b where b.order_id=a.order_id and b.kind='refund' and b.recorded_at=a.revoked_at
        ) then 'Refunded' else 'Removed' end
    from public.special_lesson_access a
    join course_periods e on e.course_id=a.course_id and e.learner_id=a.learner_id and e.granted_at=a.course_granted_at
    join recordings r on r.lesson_id=a.lesson_id and r.special
    join public.course_orders o on o.id=a.order_id
  ), periods as (
    select e.*,least(e.closed_at,e.retired_at) as stops_at,
      case when e.retired_at=least(e.closed_at,e.retired_at) then e.retirement_reason else e.reason end as stop_reason
    from entitlements e
    where (e.retired_at is null or e.starts_at<e.retired_at)
      and (e.closed_at is null or greatest(e.starts_at,e.closed_at)>=e.confirmed_at)
  ), latest as (
    select distinct on (p.learner_id,p.file_key) p.* from periods p where p.stops_at<=now()
      and not exists (select from periods active where active.learner_id=p.learner_id and active.file_key=p.file_key
        and active.current_grant and active.starts_at<=now() and (active.stops_at is null or active.stops_at>now()))
    order by p.learner_id,p.file_key,p.stops_at desc,p.lesson_id
  )
  select q.learner_id,nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email::text,q.lesson_id,q.title,
    c.id,c.title,q.url,q.file_key,q.stops_at,q.stop_reason
  from latest q join public.courses c on c.id=q.course_id join auth.users u on u.id=q.learner_id
  where u.email is not null and not exists (select from public.drive_sharing_removals done
    where done.learner_id=q.learner_id and done.recording_key=q.file_key and done.ended_at=q.stops_at);
$$;

-- Finance must project the same verified receipt data used on learner pages.
drop function public.finance_checkout_orders(text,uuid,date,date,text,integer,text);
create function public.finance_checkout_orders(candidate text, course uuid, from_date date, to_date date,
  stage text, amount integer, reference text)
returns table (id uuid,course_id uuid,course_title text,learner_id uuid,learner_name text,learner_email text,
  amount_paise integer,refunded_paise bigint,status text,placed_at timestamptz,lesson_id uuid,item_title text,
  payment_due_at timestamptz,cancellation_requested_at timestamptz,received_paise integer,paid_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.*,o.lesson_id,coalesce(o.item_title,l.title,f.course_title),o.payment_due_at,o.cancellation_requested_at,
    o.received_paise,o.paid_at
  from public.finance_orders(candidate,course,from_date,to_date,stage,amount,reference) f
  join public.course_orders o on o.id=f.id left join public.lessons l on l.id=o.lesson_id;
$$;
revoke all on function public.finance_checkout_orders(text,uuid,date,date,text,integer,text) from public,anon,authenticated;
grant execute on function public.finance_checkout_orders(text,uuid,date,date,text,integer,text) to authenticated;
