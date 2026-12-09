create or replace function public.guard_special_lesson() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_special and not new.is_special and exists (select from public.course_orders where lesson_id=old.id) then
    raise exception 'Archive a special lesson that already has an order' using errcode='22023';
  end if;
  if not old.is_special and new.is_special and (old.published or new.published) and (
    exists (select from public.lesson_progress where lesson_id=old.id)
    or exists (select from public.course_attendance where lesson_id=old.id)
  ) then
    raise exception 'Create a new special lesson instead' using errcode='22023';
  end if;
  return new;
end;
$$;

create table public.drive_sharing_removals (
  learner_id uuid not null references public.profiles(id),
  recording_key text not null check (recording_key ~ '^[0-9a-f]{64}$'),
  ended_at timestamptz not null,
  removed_by uuid not null references public.profiles(id),
  marked_at timestamptz not null default now(),
  primary key (learner_id,recording_key,ended_at)
);
alter table public.drive_sharing_removals enable row level security;
revoke all on public.drive_sharing_removals from public,anon,authenticated;

create function public.drive_sharing_to_remove()
returns table (learner_id uuid, learner_name text, learner_email text, lesson_id uuid, lesson_title text,
  course_id uuid, course_title text, recording_url text, recording_key text, ended_at timestamptz, end_reason text)
language sql stable security definer set search_path = '' as $$
  with recordings as (
    select l.id,l.course_id,l.title,l.drive_url,l.is_special,
      encode(sha256(convert_to(coalesce(
        substring(l.drive_url from '^https://drive[.]google[.]com/(?:file/d|drive/folders)/([A-Za-z0-9_-]+)(?:[/?#]|$)'),
        substring(l.drive_url from '^https://drive[.]google[.]com/(?:open|uc)[?](?:[^#]*&)?id=([A-Za-z0-9_-]+)(?:[&#]|$)'),
        l.drive_url),'UTF8')),'hex') as sharing_key
    from public.lessons l where l.drive_restricted and l.drive_url like 'https://drive.google.com/%'
  ), grants as (
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,true as current_grant from public.course_enrolments
    union all
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,false from public.course_access_history
  ), course_periods as (
    select g.*, least(g.expires_at,g.revoked_at,p.deactivated_at) as closed_at,
      case when g.expires_at=least(g.expires_at,g.revoked_at,p.deactivated_at) then 'Expired'
        when g.revoked_at=least(g.expires_at,g.revoked_at,p.deactivated_at) and exists (
          select from public.bank_payment_events b where b.order_id=g.source_order_id and b.kind='refund' and b.recorded_at=g.revoked_at
        ) then 'Refunded' else 'Removed' end as reason
    from grants g join public.profiles p on p.id=g.learner_id and p.role='learner'
    where public.is_super_admin()
  ), periods as (
    select e.learner_id,r.id,r.sharing_key,e.closed_at,e.current_grant,e.reason
    from course_periods e join recordings r on r.course_id=e.course_id and not r.is_special
    union all
    select a.learner_id,r.id,r.sharing_key,least(e.closed_at,a.expires_at,a.revoked_at),e.current_grant,
      case when e.closed_at=least(e.closed_at,a.expires_at,a.revoked_at) then e.reason
        when a.expires_at=least(e.closed_at,a.expires_at,a.revoked_at) then 'Expired'
        when o.status='refunded' and exists (
          select from public.bank_payment_events b where b.order_id=a.order_id and b.kind='refund' and b.recorded_at=a.revoked_at
        ) then 'Refunded' else 'Removed' end
    from public.special_lesson_access a
    join course_periods e on e.course_id=a.course_id and e.learner_id=a.learner_id and e.granted_at=a.course_granted_at
    join recordings r on r.id=a.lesson_id and r.is_special
    join public.course_orders o on o.id=a.order_id
  ), latest as (
    select distinct on (p.learner_id,p.sharing_key) p.* from periods p where p.closed_at<=now()
      and not exists (select from periods active where active.learner_id=p.learner_id and active.sharing_key=p.sharing_key
        and active.current_grant and (active.closed_at is null or active.closed_at>now()))
    order by p.learner_id,p.sharing_key,p.closed_at desc,p.id
  )
  select q.learner_id,nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email,r.id,r.title,c.id,c.title,r.drive_url,q.sharing_key,q.closed_at,q.reason
  from latest q join recordings r on r.id=q.id join public.courses c on c.id=r.course_id
  join auth.users u on u.id=q.learner_id
  where u.email is not null and not exists (select from public.drive_sharing_removals done
    where done.learner_id=q.learner_id and done.recording_key=q.sharing_key and done.ended_at=q.closed_at);
$$;

create function public.mark_drive_sharing_removed(learner uuid, recording text, ended timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare pending record;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if learner is null or recording is null or recording !~ '^[0-9a-f]{64}$' or ended is null then
    raise exception 'Choose a pending Drive removal' using errcode='22023';
  end if;
  select * into pending from public.drive_sharing_to_remove() q
    where q.learner_id=learner and q.recording_key=recording and q.ended_at=ended;
  if found then
    perform public.lock_course_account(pending.course_id,learner);
    select * into pending from public.drive_sharing_to_remove() q
      where q.learner_id=learner and q.recording_key=recording and q.ended_at=ended;
  end if;
  if not found then
    if exists (select from public.drive_sharing_removals r where r.learner_id=learner and r.recording_key=recording and r.ended_at=ended) then return; end if;
    raise exception 'That Drive removal is no longer pending' using errcode='22023';
  end if;
  insert into public.drive_sharing_removals(learner_id,recording_key,ended_at,removed_by)
    values (learner,recording,ended,auth.uid()) on conflict do nothing;
  if found then
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
      values (auth.uid(),pending.lesson_id,'drive_sharing_removals','INSERT',jsonb_build_object(
        'state','Drive sharing marked as removed','before','Pending','after','Removed','learner',learner,
        'course',pending.course_id,'recording_key',recording,'ended_at',ended,'reason',pending.end_reason));
  end if;
end;
$$;
revoke all on function public.drive_sharing_to_remove(),public.mark_drive_sharing_removed(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.drive_sharing_to_remove(),public.mark_drive_sharing_removed(uuid,text,timestamptz) to authenticated;
