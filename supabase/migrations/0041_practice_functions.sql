-- 0041_practice_functions.sql (Agent 4): every multi-step write of the Sandbox and the Quiz is one function.
-- All are security definer with a fixed search_path, take p_user explicitly and are callable by service_role only.
-- Error markers (the exception message) are mapped to API errors by app/services/practice_sessions.py.

-- Replace the active session of one kind in one transaction (PRD EPH-2, EPH-3). The old row stays as `replaced`
-- with an empty payload so another tab can say why it is stale; its results and task state are removed.
create or replace function public.replace_ephemeral_session(p_user uuid, p_kind text, p_payload jsonb, p_ttl_seconds integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare old_id uuid; new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('ephemeral:' || p_user::text || ':' || p_kind));
  for old_id in
    select id from public.ephemeral_sessions where user_id = p_user and kind = p_kind and status = 'active' for update
  loop
    update public.ephemeral_sessions set status = 'replaced', payload = '{}'::jsonb where id = old_id;
    delete from public.code_submissions where session_id = old_id;
    delete from public.task_state where session_id = old_id;
  end loop;
  insert into public.ephemeral_sessions (user_id, kind, payload, expires_at)
  values (p_user, p_kind, p_payload, now() + make_interval(secs => p_ttl_seconds))
  returning id into new_id;
  return new_id;
end $$;

-- Internal: the state row of one task (a live standalone session or a course coding activity of this user).
create or replace function public.ensure_task_state(p_user uuid, p_session uuid, p_activity uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if (p_session is null) = (p_activity is null) then
    raise exception 'task_required' using errcode = '22023';
  end if;
  if p_session is not null then
    perform 1 from public.ephemeral_sessions
     where id = p_session and user_id = p_user and kind = 'task' and status = 'active' and expires_at > now();
    if not found then raise exception 'session_not_active' using errcode = 'P0002'; end if;
    insert into public.task_state (user_id, session_id) values (p_user, p_session)
      on conflict (session_id) where session_id is not null do nothing;
    select id into sid from public.task_state where session_id = p_session;
  else
    perform 1 from public.course_activities where id = p_activity and user_id = p_user;
    if not found then raise exception 'activity_not_found' using errcode = 'P0002'; end if;
    insert into public.task_state (user_id, activity_id) values (p_user, p_activity)
      on conflict (user_id, activity_id) where activity_id is not null do nothing;
    select id into sid from public.task_state where user_id = p_user and activity_id = p_activity;
  end if;
  return sid;
end $$;

-- One hint level at a time (PRD SBX-21): the level may repeat or go back, but never skip ahead.
create or replace function public.advance_hint_level(p_user uuid, p_session uuid, p_activity uuid, p_level integer)
returns integer language plpgsql security definer set search_path = public as $$
declare sid uuid; cur integer;
begin
  sid := public.ensure_task_state(p_user, p_session, p_activity);
  select hint_level into cur from public.task_state where id = sid for update;
  if p_level > cur + 1 then raise exception 'hint_skip' using errcode = 'P0001'; end if;
  update public.task_state set hint_level = greatest(hint_level, p_level), updated_at = now()
   where id = sid returning hint_level into cur;
  return cur;
end $$;

create or replace function public.mark_solution_viewed(p_user uuid, p_session uuid, p_activity uuid)
returns void language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  sid := public.ensure_task_state(p_user, p_session, p_activity);
  update public.task_state set solution_viewed = true, updated_at = now() where id = sid;
end $$;

-- A finished standalone quiz: the attempt row and the stored result in one transaction (PRD QZ-9, EPH-6).
-- A quiz is final after its first submission: a later call returns the stored submission with created = false.
create or replace function public.record_standalone_attempt(
  p_user uuid, p_session uuid, p_attempt uuid, p_idempotency_key text, p_total integer, p_correct integer,
  p_score numeric, p_started_at timestamptz, p_active_seconds integer, p_per_topic jsonb, p_per_type jsonb,
  p_submitted jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record; att uuid;
begin
  select id, status, expires_at, payload into s from public.ephemeral_sessions
   where id = p_session and user_id = p_user and kind = 'quiz' for update;
  if not found or s.status <> 'active' or s.expires_at <= now() then
    raise exception 'session_not_active' using errcode = 'P0002';
  end if;
  if jsonb_typeof(s.payload -> 'submitted') = 'object' then
    return jsonb_build_object('created', false, 'submitted', s.payload -> 'submitted');
  end if;
  insert into public.assessment_attempts
    (id, user_id, source, kind, idempotency_key, total, correct, score, started_at, active_seconds, per_topic, per_type)
  values (p_attempt, p_user, 'standalone', 'quiz', p_idempotency_key, p_total, p_correct, p_score, p_started_at,
          p_active_seconds, coalesce(p_per_topic, '{}'::jsonb), coalesce(p_per_type, '{}'::jsonb))
  on conflict (user_id, idempotency_key) do nothing
  returning id into att;
  if att is null then raise exception 'idempotency_key_used' using errcode = 'P0001'; end if;
  update public.ephemeral_sessions
     set payload = jsonb_set(payload, '{submitted}', p_submitted), version = version + 1, last_activity_at = now()
   where id = p_session;
  return jsonb_build_object('created', true, 'submitted', p_submitted);
end $$;

-- A finished code submission, standalone (p_session) or course (p_activity): the attempt row, the immutable snapshot
-- and the task state in one transaction (PRD SBX-7). A repeated idempotency key returns the stored submission.
create or replace function public.record_code_submission(
  p_user uuid, p_session uuid, p_activity uuid, p_attempt uuid, p_number integer, p_idempotency_key text,
  p_request_hash text, p_language text, p_source text, p_source_hash text, p_total integer, p_correct integer,
  p_passed boolean, p_active_seconds integer, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sid uuid; st record; prior record; att uuid;
begin
  sid := public.ensure_task_state(p_user, p_session, p_activity);
  select * into st from public.task_state where id = sid for update;
  select id, request_hash, result into prior from public.code_submissions
   where user_id = p_user and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('created', false, 'attempt_id', prior.id, 'request_hash', prior.request_hash,
                              'result', prior.result);
  end if;
  if p_number <> st.submissions + 1 then raise exception 'number_conflict' using errcode = 'P0001'; end if;
  insert into public.assessment_attempts
    (id, user_id, source, kind, activity_id, idempotency_key, total, correct, score, active_seconds)
  values (p_attempt, p_user, case when p_session is null then 'course' else 'standalone' end, 'coding', p_activity,
          p_idempotency_key, p_total, p_correct, round(p_correct * 100.0 / greatest(p_total, 1), 2), p_active_seconds)
  on conflict (user_id, idempotency_key) do nothing
  returning id into att;
  if att is null then raise exception 'idempotency_key_used' using errcode = 'P0001'; end if;
  insert into public.code_submissions
    (id, user_id, session_id, activity_id, number, language, source, source_hash, idempotency_key, request_hash,
     hint_level, solution_viewed, result)
  values (p_attempt, p_user, p_session, p_activity, p_number, p_language, p_source, p_source_hash, p_idempotency_key,
          p_request_hash, st.hint_level, st.solution_viewed, p_result);
  update public.task_state
     set submissions = p_number, first_passed = first_passed or p_passed, updated_at = now()
   where id = sid;
  return jsonb_build_object('created', true, 'attempt_id', p_attempt, 'request_hash', p_request_hash,
                            'result', p_result);
end $$;

-- Only the service role may call these (TD 3.6); other agents' functions are not touched.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('replace_ephemeral_session', 'ensure_task_state', 'advance_hint_level',
                         'mark_solution_viewed', 'record_standalone_attempt', 'record_code_submission')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
