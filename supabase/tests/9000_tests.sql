-- 9000_tests.sql: database tests. Run with: psql -v ON_ERROR_STOP=1 -f 9000_tests.sql
-- Each block raises an exception on failure. Everything runs in one transaction that is rolled back.
begin;

create temp table t_ids (name text primary key, id uuid);
grant all on t_ids to authenticated, service_role;

-- users and the sign-up trigger
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com', '{"first_name":"Ada","last_name":"Lee","timezone":"Asia/Karachi","terms_version":"2026-11"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com', '{}');
do $$ begin
  assert (select first_name from profiles where user_id = '00000000-0000-0000-0000-0000000000a1') = 'Ada', 'profile created from metadata';
  assert (select timezone from profiles where user_id = '00000000-0000-0000-0000-0000000000b2') = 'UTC', 'profile defaults';
end $$;

-- quotas: consume, limit, refund, all-or-nothing
do $$ declare r text; begin
  assert public.consume_quota('u1','d:2026-11-09','chat',2) and public.consume_quota('u1','d:2026-11-09','chat',2), 'two uses fit';
  assert not public.consume_quota('u1','d:2026-11-09','chat',2), 'third use refused';
  perform public.refund_quota('u1','d:2026-11-09','chat',1);
  assert public.consume_quota('u1','d:2026-11-09','chat',2), 'refund frees one use';
  r := public.consume_quotas('[{"owner":"u2","window":"d:x","activity":"chat","limit":5},{"owner":"u2","window":"d:x","activity":"run","limit":0}]');
  assert r = 'run:d:x', 'failing counter is reported: ' || coalesce(r, 'null');
  assert (select coalesce(sum(used),0) from usage_quotas where owner = 'u2') = 0, 'earlier counters rolled back';
  assert public.consume_quotas('[{"owner":"u2","window":"d:x","activity":"chat","limit":5}]') is null, 'success returns null';
end $$;

-- slots: per-owner and total limits, release
do $$ declare s1 text; s2 text; begin
  s1 := public.acquire_slot('sandbox','u1',2,1,180);
  assert s1 not in ('busy','owner_busy'), 'first slot';
  assert public.acquire_slot('sandbox','u1',2,1,180) = 'owner_busy', 'one per owner';
  s2 := public.acquire_slot('sandbox','u2',2,1,180);
  assert s2 not in ('busy','owner_busy'), 'second owner';
  assert public.acquire_slot('sandbox','u3',2,1,180) = 'busy', 'global limit';
  perform public.release_slot('sandbox', s1::uuid);
  assert public.acquire_slot('sandbox','u3',2,1,180) not in ('busy','owner_busy'), 'slot freed';
end $$;

-- chat: sequence numbers, idempotency, summary only moves forward
do $$ declare sid uuid; m1 chat_messages; m2 chat_messages; m3 chat_messages; cid uuid := gen_random_uuid(); begin
  insert into chat_sessions (user_id, title) values ('00000000-0000-0000-0000-0000000000a1','t') returning id into sid;
  m1 := public.append_chat_message('00000000-0000-0000-0000-0000000000a1', sid, cid, 'user', 'hello', '{code}', 'complete', 2);
  m2 := public.append_chat_message('00000000-0000-0000-0000-0000000000a1', sid, cid, 'user', 'hello', '{code}', 'complete', 2);
  m3 := public.append_chat_message('00000000-0000-0000-0000-0000000000a1', sid, cid, 'assistant', 'hi', '{}', 'complete', 1);
  assert m1.id = m2.id and m1.seq = 1, 'replay returns the same row';
  assert m3.seq = 2, 'assistant reply gets the next number';
  assert public.set_chat_summary('00000000-0000-0000-0000-0000000000a1', sid, 's2', 2), 'summary stored';
  assert not public.set_chat_summary('00000000-0000-0000-0000-0000000000a1', sid, 'old', 1), 'older summary refused';
  begin
    perform public.append_chat_message('00000000-0000-0000-0000-0000000000b2', sid, gen_random_uuid(), 'user', 'x', '{}', 'complete', 1);
    assert false, 'other user must not append';
  exception when sqlstate 'P0002' then null; end;
  insert into t_ids values ('session_a', sid);
end $$;

-- events: idempotency and daily caps
do $$ declare r jsonb; i integer; u uuid := '00000000-0000-0000-0000-0000000000a1'; begin
  r := public.record_learning_event(u,'quiz_submitted',null,null,'quiz-1','k1','2026-11-09',now(),'{}');
  assert (r->>'points')::int = 2 and (r->>'created')::boolean, 'quiz points';
  r := public.record_learning_event(u,'quiz_submitted',null,null,'quiz-1','k1','2026-11-09',now(),'{}');
  assert not (r->>'created')::boolean, 'replay does not create';
  for i in 2..5 loop perform public.record_learning_event(u,'quiz_submitted',null,null,'quiz-1','k'||i,'2026-11-09',now(),'{}'); end loop;
  assert (select points from daily_activity where user_id = u and local_date = '2026-11-09') = 6, 'cap of three scoring submissions per quiz per day';
  assert (select level from daily_activity where user_id = u and local_date = '2026-11-09') = 3, 'level derived from points';
  r := public.record_learning_event(u,'reading_completed',null,null,'r1','r1','2026-11-09',now(),'{}');
  r := public.record_learning_event(u,'reading_completed',null,null,'r1','r1b','2026-11-10',now(),'{}');
  assert (r->>'points')::int = 0, 'reading counts once';
  assert (select count(*) from topic_match_jobs where user_id = u) = 7, 'one matching job per event';
end $$;

-- dashboard: subject and topics are atomic and unique
do $$ declare sid uuid; u uuid := '00000000-0000-0000-0000-0000000000a1'; begin
  sid := public.create_subject_with_topics(u, ' Algorithms ', array['Sorting','sorting','Graphs']);
  assert (select count(*) from subject_topics where subject_id = sid) = 2, 'duplicate topic names collapse';
  begin
    perform public.create_subject_with_topics(u, 'algorithms', '{}');
    assert false, 'duplicate subject name must fail';
  exception when unique_violation then null; end;
  begin
    insert into reminders (user_id, type, title, assigned_date, deadline) values (u,'quiz','x','2026-11-10','2026-11-09');
    assert false, 'deadline before assigned date must fail';
  exception when check_violation then null; end;
end $$;

-- courses: progress is derived and ownership is enforced
do $$ declare c uuid; m uuid; a1 uuid; a2 uuid; r jsonb; u uuid := '00000000-0000-0000-0000-0000000000a1'; v uuid := '00000000-0000-0000-0000-0000000000b2'; begin
  insert into courses (user_id, title, generation_state) values (u,'C','ready') returning id into c;
  insert into course_modules (course_id, user_id, position, title) values (c,u,1,'M') returning id into m;
  insert into course_activities (course_id,user_id,module_id,position,type,title) values (c,u,m,1,'reading','R') returning id into a1;
  insert into course_activities (course_id,user_id,module_id,position,type,title) values (c,u,m,2,'quiz','Q') returning id into a2;
  r := public.complete_course_activity(u, a1, null);
  assert r->>'status' = 'in_progress' and (r->>'required_done')::int = 1 and (r->>'next_activity_id')::uuid = a2, 'partial progress';
  r := public.complete_course_activity(u, a1, null);
  assert (r->>'required_done')::int = 1, 'duplicate completion does not inflate progress';
  r := public.complete_course_activity(u, a2, null);
  assert r->>'status' = 'completed', 'completed';
  begin
    insert into course_activities (course_id,user_id,module_id,position,type,title) values (c,v,m,3,'reading','X');
    assert false, 'child of another user must fail';
  exception when foreign_key_violation then null; end;
  begin perform public.complete_course_activity(v, a1, null); assert false, 'other user cannot complete';
  exception when sqlstate 'P0002' then null; end;
  insert into t_ids values ('course_a', c);
end $$;

-- row level security: owner sees own rows, nothing else, and cannot write
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert (select count(*) from chat_sessions) = 1, 'A sees own session';
  assert (select count(*) from courses) = 1, 'A sees own course';
  begin insert into reminders (user_id,type,title,assigned_date,deadline) values (auth.uid(),'quiz','x','2026-11-10','2026-11-10'); assert false, 'client insert must fail';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from ephemeral_sessions; assert false, 'secret table readable';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from quiz_question_keys; assert false, 'answer keys readable';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from usage_quotas; assert false, 'quota table readable';
  exception when insufficient_privilege then null; end;
  begin perform public.consume_quota('x','y','z',1); assert false, 'function callable by client';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  assert (select count(*) from chat_sessions) = 0, 'B sees none of A''s sessions';
  assert (select count(*) from courses) = 0, 'B sees none of A''s courses';
  assert (select count(*) from learning_events) = 0, 'B sees none of A''s events';
  assert (select count(*) from profiles) = 1, 'B sees only B''s profile';
end $$;
reset role;

-- maintenance and account deletion
do $$ declare r jsonb; begin
  insert into ephemeral_sessions (user_id, kind, payload, expires_at) values ('00000000-0000-0000-0000-0000000000a1','quiz','{}', now() - interval '1 hour');
  r := public.purge_expired();
  assert (select count(*) from ephemeral_sessions) = 0 and (r->>'ephemeral')::int = 1, 'expired sessions are deleted with their keys';
  perform public.purge_user_data('00000000-0000-0000-0000-0000000000a1');
  delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
  assert (select count(*) from chat_sessions) = 0 and (select count(*) from learning_events) = 0 and (select count(*) from courses) = 0, 'account deletion cascades';
  assert exists (select 1 from audit_log where action = 'account_deleted'), 'audit row without personal data';
end $$;

rollback;
select 'ALL DATABASE TESTS PASSED' as result;
