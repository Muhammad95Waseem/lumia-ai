-- 0032_services_course_progress.sql (Agent 3): gating, verified completion and progress.
-- The baseline open_course_activity / complete_course_activity (0002) are left untouched and are not used by the API:
-- they neither enforce order nor verify the attempt. The functions below do both, in one transaction.
-- Gating rule: an activity can be opened when every EARLIER REQUIRED activity is completed, or when it is
-- itself completed (revisiting never locks). Progress = completed required / total required, floored (BR-4).

-- First incomplete required activity before a position, or null when the way is clear.
create or replace function public.course_activity_blocker(p_user uuid, p_course uuid, p_position integer)
returns text language sql stable security definer set search_path = public as $$
  select b.title from public.course_activities b
   where b.course_id = p_course and b.user_id = p_user and b.required and b.position < p_position
     and not exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = b.id)
   order by b.position limit 1;
$$;

create or replace function public.course_progress_json(p_user uuid, p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare req_total integer; req_done integer; st text; cur uuid; nxt uuid; done_ids jsonb;
begin
  select count(*) into req_total from public.course_activities where course_id = p_course and user_id = p_user and required;
  select count(*) into req_done from public.course_activities a
   where a.course_id = p_course and a.user_id = p_user and a.required
     and exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = a.id);
  select coalesce(jsonb_agg(c.activity_id order by a.position), '[]'::jsonb) into done_ids
    from public.activity_completions c join public.course_activities a on a.id = c.activity_id and a.user_id = c.user_id
   where c.user_id = p_user and a.course_id = p_course;
  select a.id into nxt from public.course_activities a
   where a.course_id = p_course and a.user_id = p_user
     and not exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = a.id)
   order by a.position limit 1;
  select status, current_activity_id into st, cur from public.course_progress where course_id = p_course and user_id = p_user;
  return jsonb_build_object(
    'course_id', p_course, 'status', coalesce(st, 'not_started'),
    'percent', case when req_total = 0 then 0 else (req_done * 100) / req_total end,
    'completed_required', req_done, 'required_total', req_total,
    'current_activity_id', cur, 'next_activity_id', nxt, 'completed_activity_ids', done_ids);
end $$;

-- ---------- open ----------
-- Raises: activity_not_found, activity_locked:<title of the blocking activity>, activity_not_ready.
create or replace function public.open_course_activity_checked(p_user uuid, p_course uuid, p_activity uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.course_activities; blocker text; first_open uuid; is_done boolean;
begin
  select * into a from public.course_activities where id = p_activity and course_id = p_course and user_id = p_user;
  if not found then raise exception 'activity_not_found' using errcode = 'P0001'; end if;
  perform 1 from public.activity_completions where user_id = p_user and activity_id = p_activity;
  is_done := found;
  if not is_done then
    blocker := public.course_activity_blocker(p_user, p_course, a.position);
    if blocker is not null then raise exception 'activity_locked:%', blocker using errcode = 'P0001'; end if;
  end if;
  if a.content_state <> 'ready' then raise exception 'activity_not_ready' using errcode = 'P0001'; end if;

  select x.id into first_open from public.course_activities x
   where x.course_id = p_course and x.user_id = p_user
     and not exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = x.id)
   order by x.position limit 1;
  -- Revisiting a finished activity must not move the saved current step backwards (CRS-9, CRS-13).
  insert into public.course_progress as cp (course_id, user_id, status, current_activity_id, last_opened_at)
  values (p_course, p_user, 'in_progress', first_open, now())
  on conflict (course_id) do update
    set last_opened_at = now(),
        status = case when cp.status = 'not_started' then 'in_progress' else cp.status end,
        current_activity_id = coalesce(cp.current_activity_id, excluded.current_activity_id);
  return jsonb_build_object('course_id', p_course, 'activity_id', p_activity, 'type', a.type);
end $$;

-- ---------- complete ----------
-- Raises: activity_not_found, activity_locked:<title>, activity_not_ready, attempt_required, attempt_invalid,
-- attempt_not_passing. Idempotent: an already completed activity just returns the current progress.
create or replace function public.complete_course_activity_checked(p_user uuid, p_activity uuid, p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.course_activities; att public.assessment_attempts; blocker text; thr numeric;
  req_total integer; req_done integer; nxt uuid; st text; added boolean := false; prog jsonb;
begin
  select * into a from public.course_activities where id = p_activity and user_id = p_user;
  if not found then raise exception 'activity_not_found' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('course_progress:' || a.course_id::text));

  perform 1 from public.activity_completions where user_id = p_user and activity_id = p_activity;
  if not found then
    blocker := public.course_activity_blocker(p_user, a.course_id, a.position);
    if blocker is not null then raise exception 'activity_locked:%', blocker using errcode = 'P0001'; end if;
    if a.content_state <> 'ready' then raise exception 'activity_not_ready' using errcode = 'P0001'; end if;

    if a.type in ('coding', 'quiz') then
      if p_attempt is null then raise exception 'attempt_required' using errcode = 'P0001'; end if;
      select * into att from public.assessment_attempts
       where id = p_attempt and user_id = p_user and source = 'course' and activity_id = p_activity
         and kind = case a.type when 'coding' then 'coding' else 'quiz' end;
      if not found then raise exception 'attempt_invalid' using errcode = 'P0001'; end if;
      if a.type = 'coding' and (att.total = 0 or att.correct < att.total) then
        raise exception 'attempt_not_passing' using errcode = 'P0001';       -- BR-10: all tests, hidden included
      end if;
      if a.type = 'quiz' then
        thr := (a.config->>'pass_threshold')::numeric;                        -- null = submit only
        if thr is not null and att.score < thr * 100 then raise exception 'attempt_not_passing' using errcode = 'P0001'; end if;
      end if;
    end if;

    insert into public.activity_completions (user_id, activity_id, attempt_id)
    values (p_user, p_activity, case when a.type = 'reading' then null else p_attempt end)
    on conflict (user_id, activity_id) do nothing;
    added := found;
  end if;

  select count(*) into req_total from public.course_activities where course_id = a.course_id and user_id = p_user and required;
  select count(*) into req_done from public.course_activities x
   where x.course_id = a.course_id and x.user_id = p_user and x.required
     and exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = x.id);
  select x.id into nxt from public.course_activities x
   where x.course_id = a.course_id and x.user_id = p_user
     and not exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = x.id)
   order by x.position limit 1;
  st := case when req_total > 0 and req_done = req_total then 'completed' else 'in_progress' end;

  insert into public.course_progress as cp (course_id, user_id, status, current_activity_id, last_opened_at)
  values (a.course_id, p_user, st, nxt, now())
  on conflict (course_id) do update set status = excluded.status, current_activity_id = excluded.current_activity_id;
  update public.courses set percent_complete = case when req_total = 0 then 0 else (req_done * 100) / req_total end
   where id = a.course_id and user_id = p_user;

  prog := public.course_progress_json(p_user, a.course_id);
  return prog || jsonb_build_object('created', added);
end $$;

-- ---------- course quizzes: keys stay server-side; the attempt stores only what the learner selected ----------
create or replace function public.course_quiz_keys(p_user uuid, p_activity uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'question_id', q.id, 'position', q.position, 'correct_option', k.correct_option, 'explanation', k.explanation,
           'topic', q.topic, 'qtype', q.qtype, 'difficulty', q.difficulty) order by q.position), '[]'::jsonb)
    from public.quiz_questions q join public.quiz_question_keys k on k.question_id = q.id
   where q.activity_id = p_activity and q.user_id = p_user;
$$;

-- p_responses is {question_id: selected option id or null}. The correct option is never written here
-- (assessment_attempts is owner-readable). A replayed idempotency key returns the stored attempt.
create or replace function public.save_course_quiz_attempt(
  p_user uuid, p_course uuid, p_activity uuid, p_key text, p_started_at timestamptz,
  p_total integer, p_correct integer, p_score numeric, p_active_seconds integer,
  p_per_topic jsonb, p_per_type jsonb, p_responses jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.course_activities; blocker text; att public.assessment_attempts; made boolean := false;
begin
  select * into a from public.course_activities
   where id = p_activity and course_id = p_course and user_id = p_user and type = 'quiz';
  if not found then raise exception 'activity_not_found' using errcode = 'P0001'; end if;

  select * into att from public.assessment_attempts where user_id = p_user and idempotency_key = p_key;
  if not found then
    blocker := public.course_activity_blocker(p_user, p_course, a.position);
    if blocker is not null and not exists (
         select 1 from public.activity_completions where user_id = p_user and activity_id = p_activity) then
      raise exception 'activity_locked:%', blocker using errcode = 'P0001';
    end if;
    if a.content_state <> 'ready' then raise exception 'activity_not_ready' using errcode = 'P0001'; end if;
    insert into public.assessment_attempts
      (user_id, source, kind, activity_id, idempotency_key, total, correct, score, started_at, active_seconds, per_topic, per_type, responses)
    values (p_user, 'course', 'quiz', p_activity, p_key, p_total, p_correct, p_score, p_started_at, p_active_seconds,
            coalesce(p_per_topic, '{}'), coalesce(p_per_type, '{}'), p_responses)
    on conflict (user_id, idempotency_key) do nothing
    returning * into att;
    made := found;
    if not made then
      select * into att from public.assessment_attempts where user_id = p_user and idempotency_key = p_key;
    end if;
  end if;
  if att.activity_id is distinct from p_activity or att.kind <> 'quiz' then
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;
  return jsonb_build_object('attempt_id', att.id, 'created', made, 'responses', att.responses,
                            'total', att.total, 'correct', att.correct, 'score', att.score);
end $$;

-- ---------- delete (BR-8): evidence stays, the course reference is removed ----------
-- The composite foreign keys already null course_id / activity_id on events and attempts; the ids that the
-- reading event copies into its payload are removed here as well.
create or replace function public.delete_course(p_user uuid, p_course uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.learning_events set payload = payload - 'course_id' - 'activity_id'
   where user_id = p_user and course_id = p_course;
  delete from public.courses where id = p_course and user_id = p_user;
  return found;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'course_activity_blocker(uuid,uuid,integer)',
    'course_progress_json(uuid,uuid)',
    'open_course_activity_checked(uuid,uuid,uuid)',
    'complete_course_activity_checked(uuid,uuid,uuid)',
    'course_quiz_keys(uuid,uuid)',
    'save_course_quiz_attempt(uuid,uuid,uuid,text,timestamptz,integer,integer,numeric,integer,jsonb,jsonb,jsonb)',
    'delete_course(uuid,uuid)']
  loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
