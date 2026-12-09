alter table public.lessons add column session_ends_at timestamptz,
  add constraint session_end_after_start check (session_ends_at is null or (session_starts_at is not null and session_ends_at>session_starts_at));
grant select(session_ends_at),insert(session_ends_at),update(session_ends_at) on public.lessons to authenticated;

create function public.dashboard_sessions()
returns table(id uuid,course_id uuid,title text,course_title text,starts_at timestamptz,ends_at timestamptz,in_progress boolean)
language sql stable set search_path = '' as $$
  select l.id,l.course_id,l.title,c.title,l.session_starts_at,coalesce(l.session_ends_at,l.session_starts_at+interval '1 hour'),
    l.session_starts_at<=now()
  from public.lessons l join public.courses c on c.id=l.course_id where l.published and l.archived_at is null and c.status='published'
    and l.session_starts_at is not null and coalesce(l.session_ends_at,l.session_starts_at+interval '1 hour')>now()
  order by l.session_starts_at,l.id limit 10;
$$;
revoke all on function public.dashboard_sessions() from public, anon, authenticated;
grant execute on function public.dashboard_sessions() to authenticated;

alter table public.course_orders add column payment_due_at timestamptz,
  add column cancellation_requested_at timestamptz,
  add column cancellation_request_reason text check (char_length(btrim(cancellation_request_reason)) between 1 and 500);
update public.course_orders set payment_due_at=placed_at+interval '72 hours' where payment_due_at is null;
alter table public.course_orders alter column payment_due_at set default (now()+interval '72 hours'), alter column payment_due_at set not null;

create or replace function public.close_pending_order(order_reference uuid, outcome text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.course_orders%rowtype;
begin
  if not public.is_active_account() then raise exception 'Active account required' using errcode='42501'; end if;
  if outcome is null or outcome not in ('cancelled','failed') or reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Invalid order outcome or reason' using errcode='22023';
  end if;
  select * into entry from public.course_orders where id=order_reference for update;
  if not found or (not public.is_super_admin() and (entry.learner_id<>auth.uid() or outcome<>'cancelled')) then
    raise exception 'Order access required' using errcode='42501';
  end if;
  if entry.status=outcome then return; end if;
  if entry.status<>'pending' then raise exception 'Order is no longer pending' using errcode='22023'; end if;

  if public.is_super_admin() then
    update public.course_orders set status=outcome,closed_at=now(),close_reason=btrim(reason) where id=entry.id;
  elsif entry.cancellation_requested_at is null then
    update public.course_orders set cancellation_requested_at=now(),cancellation_request_reason=btrim(reason) where id=entry.id;
    insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
      values (auth.uid(),entry.id,'course_orders','UPDATE',jsonb_build_object('state','Cancellation requested','reason',btrim(reason)));
  end if;
end;
$$;
