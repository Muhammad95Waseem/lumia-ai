-- 0030_services_tests.sql (Agent 3): tests for migrations 0030-0035. Run after the baseline and the other agents'
-- migrations, on a throw-away database, with:  psql -v ON_ERROR_STOP=1 -f supabase/tests/0030_services_tests.sql
-- Everything runs inside one transaction that is rolled back at the end. A failed assert stops the run.
begin;

create function pg_temp.expect_err(q text, prefix text) returns void language plpgsql as $$
declare m text := null;
begin
  begin execute q; exception when others then m := sqlerrm; end;
  assert m is not null, 'expected an error starting with ' || prefix;
  assert m like prefix || '%', 'wrong error: ' || m;
end $$;

create temp table t (k text primary key, v text);
create function pg_temp.g(key text) returns uuid language sql as $$ select v::uuid from t where k = key $$;
create function pg_temp.act(title_ text) returns uuid language sql as
  $$ select id from public.course_activities where course_id = pg_temp.g('c1') and title = title_ $$;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2');
insert into t values ('u1', '00000000-0000-0000-0000-0000000000a1'), ('u2', '00000000-0000-0000-0000-0000000000a2');

-- ======================= course creation, outline, content =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid; r jsonb;
begin
  c := public.create_course_for_generation(u1, 'Python basics', 'python', 'beginner', null, 10, 3);
  insert into t values ('c1', c::text);
  perform pg_temp.expect_err(format('select public.create_course_for_generation(%L,%L,%L,%L,null,10,3)', u1, 'x', 'x', 'x'), 'job_in_progress');

  r := public.save_course_outline(u1, c, 'Python basics', 'desc', array['obj'], $j$[
    {"title":"M1","activities":[
      {"type":"reading","title":"R1","required":true,"config":{"estimated_minutes":5,"secret":"no"}},
      {"type":"quiz","title":"Q1","required":true,"config":{"pass_threshold":0.7,"question_count":2,"correct":"leak"}}]},
    {"title":"M2","activities":[
      {"type":"coding","title":"C1","required":true,"config":{"language":"python"}},
      {"type":"reading","title":"R2","required":false,"config":{}}]}]$j$::jsonb);
  assert (r->>'created')::boolean, 'first outline is created';
  assert (select required_count from public.courses where id = c) = 3, 'required count fixed';
  assert (select modules_total from public.courses where id = c) = 2;
  assert (select generation_state from public.courses where id = c) = 'generating';
  assert (select config from public.course_activities where title = 'Q1' and course_id = c) = '{"pass_threshold":0.7,"question_count":2}'::jsonb,
         'config is whitelisted';
  assert not (public.save_course_outline(u1, c, 'again', '', '{}', '[]'::jsonb)->>'created')::boolean, 'outline is idempotent';
  assert (select title from public.courses where id = c) = 'Python basics', 'replay does not rewrite';
  perform pg_temp.expect_err(format('select public.save_course_outline(%L,%L,%L,%L,%L,%L)', pg_temp.g('u2'), c, 't', '', '{}', '[]'), 'course_not_found');
end $$;

-- ======================= gating =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid := pg_temp.g('c1'); m1 uuid; r jsonb;
begin
  perform pg_temp.expect_err(format('select public.open_course_activity_checked(%L,%L,%L)', u1, c, pg_temp.act('R1')), 'activity_not_ready');
  perform pg_temp.expect_err(format('select public.open_course_activity_checked(%L,%L,%L)', u1, c, pg_temp.act('Q1')), 'activity_locked:R1');
  perform pg_temp.expect_err(format('select public.open_course_activity_checked(%L,%L,%L)', pg_temp.g('u2'), c, pg_temp.act('R1')), 'activity_not_found');

  select module_id into m1 from public.course_activities where id = pg_temp.act('R1');
  r := public.save_course_module(u1, c, m1, jsonb_build_array(jsonb_build_object('activity_id', pg_temp.act('R1'), 'content', '# one')));
  assert (r->>'saved')::int = 1;
  perform public.save_course_module(u1, c, m1, jsonb_build_array(jsonb_build_object('activity_id', pg_temp.act('R1'), 'content', '# changed')));
  assert (select content from public.reading_contents where activity_id = pg_temp.act('R1')) = '# one', 'module save is idempotent';
  assert (select modules_ready from public.courses where id = c) = 0, 'module 1 still has a pending quiz';

  perform public.open_course_activity_checked(u1, c, pg_temp.act('R1'));
  assert (select status from public.course_progress where course_id = c) = 'in_progress';
  assert (select current_activity_id from public.course_progress where course_id = c) = pg_temp.act('R1');
  assert (select percent_complete from public.courses where id = c) = 0, 'opening never changes progress';

  r := public.complete_course_activity_checked(u1, pg_temp.act('R1'), null);
  assert (r->>'percent')::int = 33 and (r->>'created')::boolean and (r->>'next_activity_id')::uuid = pg_temp.act('Q1');
  r := public.complete_course_activity_checked(u1, pg_temp.act('R1'), null);
  assert (r->>'percent')::int = 33 and not (r->>'created')::boolean, 'completion is idempotent';
  assert (select count(*) from public.activity_completions where user_id = u1) = 1;
  assert (select current_activity_id from public.course_progress where course_id = c) = pg_temp.act('Q1');
  -- revisiting a finished activity does not move the current step back
  perform public.open_course_activity_checked(u1, c, pg_temp.act('R1'));
  assert (select current_activity_id from public.course_progress where course_id = c) = pg_temp.act('Q1');
end $$;

-- ======================= quiz: keys stay server-side, threshold, idempotent attempts =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid := pg_temp.g('c1'); q uuid := pg_temp.act('Q1'); r jsonb; a1 jsonb; a2 jsonb; keys jsonb;
begin
  r := public.save_course_activity(u1, c, q, null, $j$ {"questions":[
    {"prompt":"p1","options":["a","b","c","d"],"correct_index":2,"explanation":"e1","topic":"loops","qtype":"conceptual","difficulty":"beginner"},
    {"prompt":"p2","options":["a","b","c","d"],"correct_index":0,"explanation":"e2","topic":"lists","qtype":"recall","difficulty":"intermediate"}]} $j$::jsonb);
  assert (r->>'created')::boolean;
  assert not (public.save_course_activity(u1, c, q, null, '{"questions":[]}'::jsonb)->>'created')::boolean, 'activity save is idempotent';
  assert (select count(*) from public.quiz_question_keys k join public.quiz_questions x on x.id = k.question_id where x.activity_id = q) = 2;
  assert not exists (select 1 from information_schema.columns where table_name = 'quiz_questions' and column_name ilike '%correct%'),
         'no key column on the client-readable table';
  assert (select modules_ready from public.courses where id = c) = 1, 'module 1 is fully ready';

  keys := public.course_quiz_keys(u1, q);
  assert jsonb_array_length(keys) = 2 and (keys->0->>'correct_option')::int = 2;
  assert jsonb_array_length(public.course_quiz_keys(pg_temp.g('u2'), q)) = 0, 'another user gets no keys';

  perform pg_temp.expect_err(format('select public.complete_course_activity_checked(%L,%L,null)', u1, q), 'attempt_required');
  a1 := public.save_course_quiz_attempt(u1, c, q, 'key-1', now(), 2, 1, 50, 30, '{"loops":[1,1]}', '{"conceptual":[1,1]}',
          jsonb_build_object((keys->0->>'question_id'), 'c', (keys->1->>'question_id'), null::text));
  assert (a1->>'created')::boolean;
  assert not (a1->>'responses') ilike '%correct%' and not (a1->>'responses') ilike '%explanation%', 'responses hold selections only';
  assert (public.save_course_quiz_attempt(u1, c, q, 'key-1', now(), 2, 1, 50, 30, '{}', '{}', '{}')->>'attempt_id') = a1->>'attempt_id', 'replay returns the first attempt';
  perform pg_temp.expect_err(format('select public.complete_course_activity_checked(%L,%L,%L)', u1, q, (a1->>'attempt_id')::uuid), 'attempt_not_passing');

  a2 := public.save_course_quiz_attempt(u1, c, q, 'key-2', now(), 2, 2, 100, 30, '{}', '{}', '{}');
  r := public.complete_course_activity_checked(u1, q, (a2->>'attempt_id')::uuid);
  assert (r->>'percent')::int = 66 and (r->>'completed_required')::int = 2;
end $$;

-- ======================= coding: all tests must pass; wrong-kind attempts are rejected =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid := pg_temp.g('c1'); k uuid := pg_temp.act('C1'); bad uuid; good uuid; qatt uuid; r jsonb;
        vt jsonb := '[{"input":"1","expected":"1","visible":true,"compare":"exact","tolerance":null},
                      {"input":"2","expected":"2","visible":true,"compare":"exact","tolerance":null},
                      {"input":"3","expected":"3","visible":true,"compare":"exact","tolerance":null}]';
        ht jsonb := '[{"input":"4","expected":"4","visible":false,"compare":"exact","tolerance":null},
                      {"input":"5","expected":"5","visible":false,"compare":"exact","tolerance":null}]';
begin
  perform pg_temp.expect_err(format('select public.save_course_activity(%L,%L,%L,null,null)', u1, c, k), 'activity_payload_mismatch');
  perform pg_temp.expect_err(format('select public.save_course_activity(%L,%L,%L,%L::jsonb,null)', u1, c, k,
          jsonb_build_object('language','python','statement','s','visible_tests',vt,'hidden_tests','[]'::jsonb,'reference_solution','x')), 'task_invalid');
  perform public.save_course_activity(u1, c, k, jsonb_build_object('language','python','statement','s','starter_code','','difficulty','beginner',
          'visible_tests', vt, 'hidden_tests', ht, 'reference_solution', 'print(1)'), null);
  assert (select reference_solution from public.coding_task_secrets where activity_id = k) = 'print(1)';
  assert (select difficulty from public.coding_task_defs where activity_id = k) = 'beginner';

  insert into public.assessment_attempts (user_id, source, kind, activity_id, idempotency_key, total, correct, score)
  values (u1, 'course', 'coding', k, 'code-1', 5, 3, 60) returning id into bad;
  insert into public.assessment_attempts (user_id, source, kind, activity_id, idempotency_key, total, correct, score)
  values (u1, 'course', 'coding', k, 'code-2', 5, 5, 100) returning id into good;
  select id into qatt from public.assessment_attempts where idempotency_key = 'key-2';

  perform pg_temp.expect_err(format('select public.complete_course_activity_checked(%L,%L,%L)', u1, k, bad), 'attempt_not_passing');
  perform pg_temp.expect_err(format('select public.complete_course_activity_checked(%L,%L,%L)', u1, k, qatt), 'attempt_invalid');
  r := public.complete_course_activity_checked(u1, k, good);
  assert r->>'status' = 'completed' and (r->>'percent')::int = 100 and r->>'next_activity_id' is not null, 'optional R2 is still open';
  assert (select percent_complete from public.courses where id = c) = 100;
end $$;

-- ======================= finish, fail, restart, limits =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid := pg_temp.g('c1'); c2 uuid;
begin
  perform pg_temp.expect_err(format('select public.finish_course(%L,%L)', u1, c), 'course_incomplete');   -- R2 has no content yet
  perform public.save_course_module(u1, c, (select module_id from public.course_activities where id = pg_temp.act('R2')),
          jsonb_build_array(jsonb_build_object('activity_id', pg_temp.act('R2'), 'content', '# two')));
  assert (public.finish_course(u1, c)->>'state') = 'ready';
  assert (select modules_ready from public.courses where id = c) = 2;
  assert not public.fail_course(u1, c, 'ai_busy'), 'a ready course never fails';

  perform pg_temp.expect_err(format('select public.create_course_for_generation(%L,%L,%L,%L,null,1,3)', u1, 'x', 'x', 'x'), 'courses_stored');
  c2 := public.create_course_for_generation(u1, 'Second', 'second', 'beginner', null, 10, 3);
  assert public.fail_course(u1, c2, 'ai_invalid_output');
  assert (select error_code from public.courses where id = c2) = 'ai_invalid_output';
  perform public.restart_course_generation(u1, c2, null);
  assert (select generation_state from public.courses where id = c2) = 'queued' and (select error_code from public.courses where id = c2) is null;
  perform pg_temp.expect_err(format('select public.restart_course_generation(%L,%L,null)', u1, c), 'course_not_failed');
  perform public.fail_course(u1, c2, 'x');
  insert into t values ('c2', c2::text);
end $$;

-- ======================= deletion keeps evidence without the course link =======================
do $$
declare u1 uuid := pg_temp.g('u1'); c uuid := pg_temp.g('c1'); ev uuid;
begin
  insert into public.learning_events (user_id, type, course_id, activity_id, ref_key, idempotency_key, local_date, payload)
  values (u1, 'reading_completed', c, pg_temp.act('R1'), 'reading:x', 'ev-1', current_date,
          jsonb_build_object('title', 'R1', 'course_id', c, 'activity_id', pg_temp.act('R1')))
  returning id into ev;
  assert not public.delete_course(pg_temp.g('u2'), c), 'another user cannot delete it';
  assert public.delete_course(u1, c);
  assert not exists (select 1 from public.courses where id = c);
  assert not exists (select 1 from public.quiz_question_keys) and not exists (select 1 from public.coding_task_secrets), 'secrets cascade';
  assert (select course_id from public.learning_events where id = ev) is null and (select activity_id from public.learning_events where id = ev) is null;
  assert (select payload from public.learning_events where id = ev) = '{"title":"R1"}'::jsonb, 'payload references removed';
  assert exists (select 1 from public.assessment_attempts where idempotency_key = 'code-2'), 'attempts are kept';
  assert (select activity_id from public.assessment_attempts where idempotency_key = 'code-2') is null;
end $$;

-- ======================= chat: generation claim, replay, retry, cards, deletion =======================
do $$
declare u1 uuid := pg_temp.g('u1'); s uuid; um public.chat_messages; um2 public.chat_messages; r jsonb; cm uuid := gen_random_uuid(); cm2 uuid := gen_random_uuid();
        card jsonb; res uuid;
begin
  insert into public.chat_sessions (user_id) values (u1) returning id into s;
  insert into t values ('s1', s::text);

  select * into um from public.append_chat_message(u1, s, cm, 'user', 'hello', '{}', 'complete', 0);
  r := public.start_chat_generation(u1, s, um.id);
  assert r->>'state' = 'started';
  assert public.start_chat_generation(u1, s, um.id)->>'state' = 'in_progress', 'a double click does not start twice';
  r := public.finish_chat_generation(u1, s, um.id, 'answer', 'complete', 12, '{}', '[]', null);
  assert r->>'status' = 'done' and (r->>'seq')::int = 2;
  assert public.start_chat_generation(u1, s, um.id)->>'state' = 'done', 'a replay finds the stored answer';
  assert public.finish_chat_generation(u1, s, um.id, 'answer', 'complete', 12, '{}', '[]', null)->>'assistant_message_id' = r->>'assistant_message_id', 'finish is idempotent';
  assert (select count(*) from public.chat_messages where session_id = s) = 2;

  -- a failed generation keeps the user message and starts again on the same row
  select * into um2 from public.append_chat_message(u1, s, cm2, 'user', 'again', '{}', 'complete', 0);
  perform public.start_chat_generation(u1, s, um2.id);
  r := public.finish_chat_generation(u1, s, um2.id, '', 'failed', 0, '{}', '[]', 'ai_unavailable');
  assert r->>'status' = 'failed' and r->>'assistant_message_id' is null;
  assert (select count(*) from public.chat_messages where session_id = s and role = 'assistant') = 1, 'no assistant row for a failure';
  assert public.start_chat_generation(u1, s, um2.id)->>'state' = 'started';
  assert (select (stages->>'attempt')::int from public.chat_generations where user_message_id = um2.id) = 2;

  -- cards: claim once, replay returns the stored card, a failed mode can be released and claimed again
  card := public.claim_chat_resource(u1, s, cm2, 'quiz');
  assert card->>'state' = 'claimed';
  assert public.claim_chat_resource(u1, s, cm2, 'quiz')->>'state' = 'in_progress';
  perform public.release_chat_resource(u1, (card->>'id')::uuid);
  card := public.claim_chat_resource(u1, s, cm2, 'quiz');
  assert card->>'state' = 'claimed';
  res := gen_random_uuid();
  r := public.finish_chat_generation(u1, s, um2.id, 'Here is your quiz.', 'complete', 5, array['quiz'],
         jsonb_build_array(jsonb_build_object('id', card->>'id', 'ref_id', res, 'title', 'Loops', 'summary', '{"count":10}'::jsonb)), null);
  assert (select summary->>'message_id' from public.chat_resources where id = (card->>'id')::uuid) = r->>'assistant_message_id', 'card carries message_id';
  perform public.finish_chat_generation(u1, s, um2.id, 'Updated answer.', 'complete', 3, array['quiz'], '[]', null);
  assert (select content from public.chat_messages where id = (r->>'assistant_message_id')::uuid) = 'Updated answer.', 'a retried card request refreshes the answer text';
  assert (select count(*) from public.chat_messages where session_id = s and role = 'assistant') = 2, 'still one answer per request';
  perform public.finish_chat_generation(u1, s, um2.id, 'Partial', 'stopped', 1, '{}', '[]', null);
  assert (select content from public.chat_messages where id = (r->>'assistant_message_id')::uuid) = 'Updated answer.', 'a stop never overwrites a finished answer';
  card := public.claim_chat_resource(u1, s, cm2, 'quiz');
  assert card->>'state' = 'done' and (card->>'ref_id')::uuid = res and card->>'title' = 'Loops';
  perform public.release_chat_resource(u1, (card->>'id')::uuid);
  assert exists (select 1 from public.chat_resources where id = (card->>'id')::uuid), 'a finished card cannot be released';
  perform pg_temp.expect_err(format('select public.claim_chat_resource(%L,%L,%L,%L)', pg_temp.g('u2'), s, cm2, 'quiz'), 'session_not_found');
  insert into t values ('quiz_card', (card->>'id'));
end $$;

do $$
declare u1 uuid := pg_temp.g('u1'); s uuid := pg_temp.g('s1'); eq uuid; et uuid; c3 uuid;
begin
  -- the card follows its temporary quiz: replaced, then purged
  insert into public.ephemeral_sessions (user_id, kind, payload, expires_at, status)
  values (u1, 'quiz', jsonb_build_object('source_session_id', s::text), now() + interval '1 day', 'active') returning id into eq;
  update public.chat_resources set ref_id = eq where id = pg_temp.g('quiz_card');
  update public.ephemeral_sessions set status = 'replaced' where id = eq;
  assert (select state from public.chat_resources where id = pg_temp.g('quiz_card')) = 'replaced';
  delete from public.ephemeral_sessions where id = eq;
  assert (select state from public.chat_resources where id = pg_temp.g('quiz_card')) = 'replaced', 'a replaced card stays replaced';

  update public.chat_resources set state = 'available' where id = pg_temp.g('quiz_card');
  insert into public.ephemeral_sessions (user_id, kind, payload, expires_at) values (u1, 'quiz', '{}', now() + interval '1 day') returning id into eq;
  update public.chat_resources set ref_id = eq where id = pg_temp.g('quiz_card');
  delete from public.ephemeral_sessions where id = eq;                       -- purge
  assert (select state from public.chat_resources where id = pg_temp.g('quiz_card')) = 'expired';

  -- resetting what is remembered clears the summaries and keeps the messages (CHAT-29)
  update public.chat_sessions set summary = 'learner studies loops', summary_through_seq = 2 where id = s;
  assert public.reset_chat_summaries(pg_temp.g('u2')) = 0, 'another user is untouched';
  assert public.reset_chat_summaries(u1) = 1 and public.reset_chat_summaries(u1) = 0;
  assert (select summary from public.chat_sessions where id = s) = '' and (select summary_through_seq from public.chat_sessions where id = s) = 0;
  assert (select count(*) from public.chat_messages where session_id = s) > 0, 'the messages are kept';

  -- chat deletion removes temporary items (by payload and by card) and keeps courses
  insert into public.ephemeral_sessions (user_id, kind, payload, expires_at) values (u1, 'quiz', jsonb_build_object('source_session_id', s::text), now() + interval '1 day') returning id into eq;
  insert into public.ephemeral_sessions (user_id, kind, payload, expires_at) values (u1, 'task', '{}', now() + interval '1 day') returning id into et;
  insert into public.chat_resources (session_id, user_id, kind, ref_id) values (s, u1, 'task', et);
  c3 := public.create_course_for_generation(u1, 'From chat', 'k', 'beginner', s, 10, 3);
  assert (select source_session_id from public.courses where id = c3) = s;
  assert not public.delete_chat_session(pg_temp.g('u2'), s), 'another user cannot delete the chat';
  assert public.delete_chat_session(u1, s);
  assert not exists (select 1 from public.ephemeral_sessions where id in (eq, et));
  assert not exists (select 1 from public.chat_sessions where id = s) and not exists (select 1 from public.chat_messages where session_id = s);
  assert exists (select 1 from public.courses where id = c3) and (select source_session_id from public.courses where id = c3) is null, 'the course survives';
end $$;

-- ======================= radar and insights helpers =======================
do $$
declare u1 uuid := pg_temp.g('u1'); r jsonb; i jsonb; m jsonb;
begin
  r := public.save_radar_snapshot(u1, 1, '{"theory":null}', '{}', false);
  assert r->>'action' = 'inserted';
  assert public.save_radar_snapshot(u1, 1, '{"theory":50}', '{}', false)->>'action' = 'updated', 'same week, same version: rebuilt in place';
  assert (select count(*) from public.radar_snapshots where user_id = u1) = 1;
  assert public.save_radar_snapshot(u1, 1, '{"theory":80}', '{}', true)->>'action' = 'inserted', 'significant change adds a row';
  -- now() is the transaction start, so give the earlier rows distinct older timestamps before asking for "latest"
  update public.radar_snapshots set taken_at = now() - interval '10 days' where id = (r->>'id')::uuid;
  update public.radar_snapshots set taken_at = now() - interval '5 days' where user_id = u1 and taken_at = now();
  assert public.save_radar_snapshot(u1, 2, '{"theory":80}', '{}', false)->>'action' = 'inserted', 'a new methodology version adds a row';
  assert (public.radar_inputs(u1)->'latest'->>'methodology_version')::int = 2;

  assert public.replace_concept_states(u1, '[{"language":"python","concept":"loops","state":"attempted","success_stats":{"n":1}},{"language":"java","concept":"classes","state":"demonstrated"}]') = 2;
  assert public.replace_concept_states(u1, '[{"language":"python","concept":"loops","state":"demonstrated","success_stats":{"n":2}}]') = 1;
  assert (select count(*) from public.concept_states where user_id = u1) = 1 and (select state from public.concept_states where user_id = u1) = 'demonstrated';

  i := public.save_tutor_insight(u1, date '2026-11-28', 'first', 'take_quiz', '{"topic":"loops"}', false);
  assert (i->>'created')::boolean;
  assert not (public.save_tutor_insight(u1, date '2026-11-28', 'other', null, null, false)->>'replaced')::boolean;
  assert (select text from public.tutor_insights where user_id = u1) = 'first', 'idempotent per local date';
  update public.tutor_insights set feedback = 'helpful' where user_id = u1;
  assert (public.save_tutor_insight(u1, date '2026-11-28', 'second', null, null, true)->>'replaced')::boolean;
  assert (select feedback from public.tutor_insights where user_id = u1) is null and (select count(*) from public.tutor_insights where user_id = u1) = 1;
  perform pg_temp.expect_err(format('select public.save_tutor_insight(%L,%L,%L,%L,null,false)', u1, date '2026-11-29', 't', 'delete_everything'), 'action_invalid');

  m := public.insight_metrics(u1, date '2026-11-28');
  assert (m->>'today_exists')::boolean and m->'last_insight'->>'text' = 'second';
  assert jsonb_typeof(m->'recent_quizzes') = 'array' and not (m::text ilike '%"content"%'), 'no message text in the metrics';
end $$;

-- ======================= privileges: only the service role may call these functions or read the cache =======================
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (
              'create_course_for_generation','restart_course_generation','course_structure_json','refresh_course_counters',
              'save_course_outline','save_course_module','save_course_activity','finish_course','fail_course',
              'course_activity_blocker','course_progress_json','open_course_activity_checked','complete_course_activity_checked',
              'course_quiz_keys','save_course_quiz_attempt','delete_course','start_chat_generation','claim_chat_resource',
              'release_chat_resource','finish_chat_generation','delete_chat_session','radar_inputs','save_radar_snapshot',
              'replace_concept_states','insight_metrics','save_tutor_insight','sync_chat_resource_state','reset_chat_summaries')
  loop
    assert not has_function_privilege('authenticated', f.sig, 'execute'), 'authenticated can run ' || f.sig::text;
    assert not has_function_privilege('anon', f.sig, 'execute'), 'anon can run ' || f.sig::text;
    assert has_function_privilege('service_role', f.sig, 'execute'), 'service_role cannot run ' || f.sig::text;
  end loop;
  assert not has_table_privilege('authenticated', 'public.course_outline_cache', 'select'), 'the outline cache is server only';
  assert not has_table_privilege('anon', 'public.course_outline_cache', 'select');
  assert has_table_privilege('service_role', 'public.course_outline_cache', 'insert');
end $$;

rollback;
