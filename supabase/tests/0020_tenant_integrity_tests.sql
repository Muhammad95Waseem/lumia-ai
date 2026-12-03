-- 0020_tenant_integrity_tests.sql
-- Run with: psql -v ON_ERROR_STOP=1 -f 0020_tenant_integrity_tests.sql
-- After 0001-0003 only: every "must be rejected" assertion FAILS (this proves each gap exists).
-- After 0020: everything passes. Runs in one transaction that is rolled back.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000020a1', 'ta@example.com', '{}'),
  ('00000000-0000-0000-0000-0000000020b2', 'tb@example.com', '{}');

-- 1. activity_completions.attempt_id must be the user's own attempt
do $$ declare
  ua uuid := '00000000-0000-0000-0000-0000000020a1'; ub uuid := '00000000-0000-0000-0000-0000000020b2';
  c uuid; m uuid; a1 uuid; a2 uuid; att_a uuid; att_b uuid;
begin
  insert into courses (user_id, title, generation_state) values (ua, 'C', 'ready') returning id into c;
  insert into course_modules (course_id, user_id, position, title) values (c, ua, 1, 'M') returning id into m;
  insert into course_activities (course_id, user_id, module_id, position, type, title) values (c, ua, m, 1, 'quiz', 'Q1') returning id into a1;
  insert into course_activities (course_id, user_id, module_id, position, type, title) values (c, ua, m, 2, 'quiz', 'Q2') returning id into a2;
  insert into assessment_attempts (user_id, source, kind, idempotency_key) values (ua, 'standalone', 'quiz', 'ka') returning id into att_a;
  insert into assessment_attempts (user_id, source, kind, idempotency_key) values (ub, 'standalone', 'quiz', 'kb') returning id into att_b;

  begin
    perform public.complete_course_activity(ua, a2, att_b);
    assert false, 'complete_course_activity with another user''s attempt must be rejected';
  exception when foreign_key_violation then null; end;
  begin
    insert into activity_completions (user_id, activity_id, attempt_id) values (ua, a1, att_b);
    assert false, 'activity_completions pointing at another user''s attempt must be rejected';
  exception when foreign_key_violation then null; end;

  insert into activity_completions (user_id, activity_id, attempt_id) values (ua, a1, att_a);
  delete from assessment_attempts where id = att_a;
  assert (select attempt_id from activity_completions where user_id = ua and activity_id = a1) is null,
         'deleting the attempt clears attempt_id and keeps the completion';
end $$;

-- 2. chat_generations message references must be the user's own messages
do $$ declare
  ua uuid := '00000000-0000-0000-0000-0000000020a1'; ub uuid := '00000000-0000-0000-0000-0000000020b2';
  sa uuid; sb uuid; ma uuid; mas uuid; mb uuid; g uuid;
begin
  insert into chat_sessions (user_id, title) values (ua, 'a') returning id into sa;
  insert into chat_sessions (user_id, title) values (ub, 'b') returning id into sb;
  insert into chat_messages (session_id, user_id, seq, client_message_id, role, content)
    values (sa, ua, 1, gen_random_uuid(), 'user', 'hi') returning id into ma;
  insert into chat_messages (session_id, user_id, seq, client_message_id, role, content)
    values (sa, ua, 2, gen_random_uuid(), 'assistant', 'hello') returning id into mas;
  insert into chat_messages (session_id, user_id, seq, client_message_id, role, content)
    values (sb, ub, 1, gen_random_uuid(), 'user', 'yo') returning id into mb;

  begin
    insert into chat_generations (session_id, user_id, user_message_id) values (sa, ua, mb);
    assert false, 'chat_generations.user_message_id of another user must be rejected';
  exception when foreign_key_violation then null; end;
  begin
    insert into chat_generations (session_id, user_id, user_message_id, assistant_message_id) values (sa, ua, ma, mb);
    assert false, 'chat_generations.assistant_message_id of another user must be rejected';
  exception when foreign_key_violation then null; end;

  insert into chat_generations (session_id, user_id, user_message_id, assistant_message_id) values (sa, ua, ma, mas) returning id into g;
  delete from chat_messages where id = mas;
  assert (select assistant_message_id from chat_generations where id = g) is null,
         'deleting the assistant message clears the reference and keeps the generation';
  delete from chat_messages where id = ma;
  assert not exists (select 1 from chat_generations where id = g), 'deleting the user message deletes the generation';
end $$;

-- 3. topic_match_jobs.event_id must be the user's own event
do $$ declare
  ua uuid := '00000000-0000-0000-0000-0000000020a1'; ub uuid := '00000000-0000-0000-0000-0000000020b2';
  r jsonb; eid uuid;
begin
  r := public.record_learning_event(ub, 'quiz_submitted', null, null, 'q-tenant', 'k-tenant', '2026-11-09', now(), '{}');
  eid := (r->>'event_id')::uuid;
  delete from topic_match_jobs where event_id = eid;   -- free the unique(event_id) slot so only ownership is tested
  begin
    insert into topic_match_jobs (user_id, event_id) values (ua, eid);
    assert false, 'topic_match_jobs for another user''s event must be rejected';
  exception when foreign_key_violation then null; end;
  insert into topic_match_jobs (user_id, event_id) values (ub, eid);
  delete from learning_events where id = eid;
  assert not exists (select 1 from topic_match_jobs where event_id = eid), 'deleting the event deletes its job';
end $$;

-- 4. courses.job_id must be the owner's own job
do $$ declare
  ua uuid := '00000000-0000-0000-0000-0000000020a1'; ub uuid := '00000000-0000-0000-0000-0000000020b2';
  ja uuid; jb uuid; cy uuid;
begin
  insert into jobs (user_id, kind) values (ub, 'course_generation') returning id into jb;
  insert into jobs (user_id, kind) values (ua, 'course_generation') returning id into ja;
  begin
    insert into courses (user_id, title, job_id) values (ua, 'X', jb);
    assert false, 'courses.job_id of another user''s job must be rejected';
  exception when foreign_key_violation then null; end;
  insert into courses (user_id, title, job_id) values (ua, 'Y', ja) returning id into cy;
  delete from jobs where id = ja;
  assert (select job_id from courses where id = cy) is null, 'deleting the job clears courses.job_id and keeps the course';
end $$;

rollback;
select 'TENANT INTEGRITY TESTS PASSED' as result;
