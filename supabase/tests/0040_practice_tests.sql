-- 0040_practice_tests.sql (Agent 4). Run after every migration and 9000_tests.sql's stub setup:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/0040_practice_tests.sql
-- Plain DO blocks with assert (TD 13.1). Everything runs in one transaction that is rolled back.
-- UNVERIFIED: inserts into auth.users with only `id`; adjust if the stub or a real project needs more columns.
begin;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b2');
insert into public.courses (id, user_id, title) values ('c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Course');
insert into public.course_modules (id, course_id, user_id, position, title)
  values ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 1, 'M1');
insert into public.course_activities (id, course_id, user_id, module_id, position, type, title)
  values ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1',
          'd0000000-0000-0000-0000-000000000001', 1, 'coding', 'Task');

-- EPH-2, EPH-3: replacement is atomic, leaves exactly one active session and clears the old one.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1'; a uuid; b uuid; n integer;
begin
  a := public.replace_ephemeral_session(u, 'task', '{"title": "A", "reference_solution": "secret"}', 86400);
  perform public.record_code_submission(u, a, null, gen_random_uuid(), 1, 'k-old', 'h', 'python', 'print(1)', 'sh', 5, 1, false, 3, '{}');
  b := public.replace_ephemeral_session(u, 'task', '{"title": "B"}', 86400);
  assert a <> b, 'a new session id is returned';
  select count(*) into n from public.ephemeral_sessions where user_id = u and kind = 'task' and status = 'active';
  assert n = 1, 'exactly one active task session';
  assert (select status from public.ephemeral_sessions where id = a) = 'replaced', 'old session is replaced';
  assert (select payload from public.ephemeral_sessions where id = a) = '{}'::jsonb, 'old payload (keys) is cleared';
  assert (select count(*) from public.code_submissions where session_id = a) = 0, 'old snapshots are removed';
  assert (select count(*) from public.task_state where session_id = a) = 0, 'old task state is removed';
  assert (select count(*) from public.assessment_attempts where idempotency_key = 'k-old') = 1, 'evidence attempt is kept';
  -- quiz and task sessions are independent
  perform public.replace_ephemeral_session(u, 'quiz', '{"title": "Q"}', 86400);
  select count(*) into n from public.ephemeral_sessions where user_id = u and status = 'active';
  assert n = 2, 'one active session per kind';
end $$;

-- Hints: one level at a time, never skipping, never going down.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1'; s uuid; lvl integer;
begin
  s := (select id from public.ephemeral_sessions where user_id = u and kind = 'task' and status = 'active');
  assert public.advance_hint_level(u, s, null, 1) = 1, 'level 1';
  begin
    perform public.advance_hint_level(u, s, null, 3);
    assert false, 'skipping a level must fail';
  exception when others then
    assert sqlerrm = 'hint_skip', 'skip is refused with hint_skip, got ' || sqlerrm;
  end;
  assert public.advance_hint_level(u, s, null, 2) = 2, 'level 2';
  assert public.advance_hint_level(u, s, null, 1) = 2, 'asking for a lower level does not lower the maximum';
  assert public.advance_hint_level(u, s, null, 3) = 3 and public.advance_hint_level(u, s, null, 4) = 4, 'levels 3 and 4';
  perform public.mark_solution_viewed(u, s, null);
  assert (select solution_viewed and hint_level = 4 from public.task_state where session_id = s), 'aggregate state kept';
end $$;

-- Another user cannot touch this session; an unknown or non-task session is refused.
do $$
declare s uuid := (select id from public.ephemeral_sessions where user_id = '00000000-0000-0000-0000-0000000000a1' and kind = 'task' and status = 'active');
        q uuid := (select id from public.ephemeral_sessions where user_id = '00000000-0000-0000-0000-0000000000a1' and kind = 'quiz' and status = 'active');
begin
  begin perform public.advance_hint_level('00000000-0000-0000-0000-0000000000b2', s, null, 1); assert false, 'foreign user';
  exception when others then assert sqlerrm = 'session_not_active', 'foreign session: ' || sqlerrm; end;
  begin perform public.advance_hint_level('00000000-0000-0000-0000-0000000000a1', q, null, 1); assert false, 'quiz id as task';
  exception when others then assert sqlerrm = 'session_not_active', 'quiz session is not a task: ' || sqlerrm; end;
  begin perform public.advance_hint_level('00000000-0000-0000-0000-0000000000a1', null, null, 1); assert false, 'no task';
  exception when others then assert sqlerrm = 'task_required', 'a task is required: ' || sqlerrm; end;
  begin perform public.advance_hint_level('00000000-0000-0000-0000-0000000000a1', s, 'e0000000-0000-0000-0000-000000000001', 1); assert false, 'both';
  exception when others then assert sqlerrm = 'task_required', 'session and activity together: ' || sqlerrm; end;
end $$;

-- SBX-7, EPH-6: a submission is stored once per idempotency key, numbered, and replayed unchanged.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1';
        s uuid := (select id from public.ephemeral_sessions where user_id = u and kind = 'task' and status = 'active');
        att uuid := gen_random_uuid(); r jsonb;
begin
  r := public.record_code_submission(u, s, null, att, 1, 'k1', 'hash1', 'python', 'print(1)', 'sh1', 5, 3, false, 7,
                                     '{"verdict": "wrong_answer"}');
  assert (r ->> 'created')::boolean and (r ->> 'attempt_id')::uuid = att, 'first submission is created';
  r := public.record_code_submission(u, s, null, gen_random_uuid(), 2, 'k1', 'other', 'python', 'print(2)', 'sh2', 5, 5, true, 7, '{}');
  assert not (r ->> 'created')::boolean and (r ->> 'attempt_id')::uuid = att, 'a replay returns the first attempt';
  assert r ->> 'request_hash' = 'hash1' and r -> 'result' ->> 'verdict' = 'wrong_answer', 'replay returns the stored hash and result';
  assert (select count(*) from public.code_submissions where user_id = u and idempotency_key = 'k1') = 1, 'stored once';
  assert (select count(*) from public.assessment_attempts where user_id = u and idempotency_key = 'k1') = 1, 'one attempt';
  assert (select hint_level = 4 and solution_viewed from public.code_submissions where id = att), 'hint metadata is kept with the snapshot';
  begin
    perform public.record_code_submission(u, s, null, gen_random_uuid(), 5, 'k2', 'h', 'python', 'x', 'sh', 5, 5, true, 1, '{}');
    assert false, 'a wrong submission number must fail';
  exception when others then assert sqlerrm = 'number_conflict', 'number conflict: ' || sqlerrm; end;
  r := public.record_code_submission(u, s, null, gen_random_uuid(), 2, 'k2', 'h2', 'cpp', 'int main(){}', 'sh2', 5, 5, true, 9, '{}');
  assert (r ->> 'created')::boolean, 'second submission is created';
  assert (select submissions = 2 and first_passed from public.task_state where session_id = s), 'state counts and remembers the pass';
  assert (select source from public.assessment_attempts where idempotency_key = 'k2') = 'standalone', 'standalone attempt row';
end $$;

-- A key already used by a quiz attempt cannot be reused for code.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1';
        s uuid := (select id from public.ephemeral_sessions where user_id = u and kind = 'task' and status = 'active');
begin
  insert into public.assessment_attempts (user_id, source, kind, idempotency_key) values (u, 'standalone', 'quiz', 'k-quiz');
  begin
    perform public.record_code_submission(u, s, null, gen_random_uuid(), 3, 'k-quiz', 'h', 'python', 'x', 'sh', 5, 5, true, 1, '{}');
    assert false, 'key reuse must fail';
  exception when others then assert sqlerrm = 'idempotency_key_used', 'key reuse: ' || sqlerrm; end;
end $$;

-- Course task: same function, attempt row has source 'course' and the activity.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1'; act uuid := 'e0000000-0000-0000-0000-000000000001'; r jsonb;
begin
  perform public.advance_hint_level(u, null, act, 1);
  r := public.record_code_submission(u, null, act, gen_random_uuid(), 1, 'kc1', 'h', 'java', 'class Main {}', 'sh', 5, 5, true, 4, '{}');
  assert (r ->> 'created')::boolean, 'course submission is created';
  assert (select source = 'course' and activity_id = act from public.assessment_attempts where idempotency_key = 'kc1'), 'course attempt row';
  assert (select number = 1 and hint_level = 1 from public.code_submissions where idempotency_key = 'kc1'), 'course snapshot';
  begin
    perform public.advance_hint_level('00000000-0000-0000-0000-0000000000b2', null, act, 1);
    assert false, 'foreign course activity';
  exception when others then assert sqlerrm = 'activity_not_found', 'foreign activity: ' || sqlerrm; end;
end $$;

-- Quiz: stored once, final, and the key is bound to one attempt.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1';
        q uuid := (select id from public.ephemeral_sessions where user_id = u and kind = 'quiz' and status = 'active');
        att uuid := gen_random_uuid(); r jsonb;
begin
  r := public.record_standalone_attempt(u, q, att, 'kq1', 4, 3, 75, now(), 60, '{"loops": [2, 2]}', '{"recall": [3, 4]}',
                                        '{"attempt_id": "x", "result": {"percent": 75}}');
  assert (r ->> 'created')::boolean, 'quiz attempt is created';
  assert (select score = 75 and total = 4 and correct = 3 and source = 'standalone' and kind = 'quiz'
            from public.assessment_attempts where id = att), 'attempt row';
  assert (select payload -> 'submitted' -> 'result' ->> 'percent' from public.ephemeral_sessions where id = q) = '75', 'result stored in the session';
  r := public.record_standalone_attempt(u, q, gen_random_uuid(), 'kq2', 4, 4, 100, now(), 1, '{}', '{}', '{}');
  assert not (r ->> 'created')::boolean and r -> 'submitted' -> 'result' ->> 'percent' = '75', 'a quiz is final after its first submission';
  assert (select count(*) from public.assessment_attempts where user_id = u and kind = 'quiz' and idempotency_key in ('kq1', 'kq2')) = 1, 'no second attempt';
  begin
    perform public.record_standalone_attempt('00000000-0000-0000-0000-0000000000b2', q, gen_random_uuid(), 'kq3', 1, 1, 100, now(), 1, '{}', '{}', '{}');
    assert false, 'foreign quiz';
  exception when others then assert sqlerrm = 'session_not_active', 'foreign quiz: ' || sqlerrm; end;
end $$;

-- A quiz key that another attempt already used is refused.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1'; q uuid;
begin
  q := public.replace_ephemeral_session(u, 'quiz', '{"title": "Q2"}', 86400);
  begin
    perform public.record_standalone_attempt(u, q, gen_random_uuid(), 'k1', 1, 1, 100, now(), 1, '{}', '{}', '{}');
    assert false, 'key reuse must fail';
  exception when others then assert sqlerrm = 'idempotency_key_used', 'quiz key reuse: ' || sqlerrm; end;
end $$;

-- An expired session is refused, and purge_expired removes its snapshots and state with it (EPH-4).
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1';
        s uuid := (select id from public.ephemeral_sessions where user_id = u and kind = 'task' and status = 'active');
begin
  update public.ephemeral_sessions set expires_at = now() - interval '1 minute' where id = s;
  begin perform public.advance_hint_level(u, s, null, 1); assert false, 'expired';
  exception when others then assert sqlerrm = 'session_not_active', 'expired session: ' || sqlerrm; end;
  perform public.purge_expired();
  assert (select count(*) from public.ephemeral_sessions where id = s) = 0, 'expired session purged';
  assert (select count(*) from public.code_submissions where session_id = s) = 0, 'snapshots purged with it';
  assert (select count(*) from public.task_state where session_id = s) = 0, 'task state purged with it';
  assert (select count(*) from public.assessment_attempts where idempotency_key = 'k1') = 1, 'evidence stays';
end $$;

-- Deleting a course removes the course task's snapshots and state (BR-8); attempts and events stay.
do $$
declare u uuid := '00000000-0000-0000-0000-0000000000a1';
begin
  delete from public.courses where id = 'c0000000-0000-0000-0000-000000000001';
  assert (select count(*) from public.code_submissions where activity_id is not null) = 0, 'course snapshots removed';
  assert (select count(*) from public.task_state where activity_id is not null) = 0, 'course task state removed';
  assert (select count(*) from public.assessment_attempts where idempotency_key = 'kc1' and activity_id is null) = 1, 'attempt kept, link cleared';
end $$;

-- Privileges: server-only tables and functions (TD 3.5, 3.6).
do $$
declare r record;
begin
  for r in select unnest(array['public.task_state', 'public.code_submissions']) as t loop
    assert not has_table_privilege('authenticated', r.t, 'select'), r.t || ' is not readable by authenticated';
    assert not has_table_privilege('anon', r.t, 'select'), r.t || ' is not readable by anon';
    assert has_table_privilege('service_role', r.t, 'select'), r.t || ' is readable by service_role';
    assert (select relrowsecurity from pg_class where oid = r.t::regclass), r.t || ' has RLS enabled';
  end loop;
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('replace_ephemeral_session', 'ensure_task_state', 'advance_hint_level',
                                                         'mark_solution_viewed', 'record_standalone_attempt', 'record_code_submission')
  loop
    assert not has_function_privilege('authenticated', r.oid, 'execute'), 'authenticated cannot execute ' || r.oid::regprocedure::text;
    assert not has_function_privilege('anon', r.oid, 'execute'), 'anon cannot execute ' || r.oid::regprocedure::text;
    assert has_function_privilege('service_role', r.oid, 'execute'), 'service_role can execute ' || r.oid::regprocedure::text;
  end loop;
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('replace_ephemeral_session', 'ensure_task_state', 'advance_hint_level',
             'mark_solution_viewed', 'record_standalone_attempt', 'record_code_submission') and p.prosecdef) = 6, 'all are security definer';
end $$;

rollback;
