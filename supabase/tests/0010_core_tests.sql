-- 0010_core_tests.sql (Agent 2): tests for migrations 0010 and 0011. Plain DO blocks with asserts, run with psql
-- after the baseline and 9000_tests. Everything happens inside one transaction that is rolled back.
begin;

-- Fixtures: two users (the sign-up trigger creates their profiles), one subject with topics each, three events.
create temp table fx (k text primary key, v uuid);
grant all on fx to public;

do $$
declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); sa uuid; sb uuid; t1 uuid; t2 uuid; tb uuid;
begin
  insert into auth.users (id, email) values (a, 'a@example.test'), (b, 'b@example.test');
  sa := public.create_subject_with_topics(a, '  Algorithms ', array['Sorting', 'sorting ', 'Graphs', '']);
  sb := public.create_subject_with_topics(b, 'Algorithms', array['Sorting']);
  select id into t1 from public.subject_topics where subject_id = sa and name = 'Sorting';
  select id into t2 from public.subject_topics where subject_id = sa and name = 'Graphs';
  select id into tb from public.subject_topics where subject_id = sb;
  insert into fx values ('a', a), ('b', b), ('sa', sa), ('sb', sb), ('t1', t1), ('t2', t2), ('tb', tb);

  -- create_subject_with_topics: trimmed name, duplicate (case-insensitive) and blank topics dropped
  assert (select name from public.subjects where id = sa) = 'Algorithms', 'subject name is trimmed';
  assert (select count(*) from public.subject_topics where subject_id = sa) = 2, 'duplicate and blank topics dropped';
end $$;

-- A duplicate subject name (case-insensitive) is a unique violation: the router maps SQLSTATE 23505 to 422.
do $$
declare a uuid := (select v from fx where k = 'a');
begin
  begin
    perform public.create_subject_with_topics(a, 'ALGORITHMS', array[]::text[]);
    assert false, 'duplicate subject name must be rejected';
  exception when unique_violation then
    null;
  end;
end $$;

-- 0010: new columns exist and are checked
do $$
declare a uuid := (select v from fx where k = 'a'); t1 uuid := (select v from fx where k = 't1'); ev uuid;
begin
  assert (select count(*) from information_schema.columns
           where table_name = 'topic_evidence' and column_name in ('level', 'assessment_pct', 'title', 'occurred_at')) = 4,
         'topic_evidence has the four new columns';
  ev := (public.record_learning_event(a, 'reading_completed', null, null, 'reading:x', 'k-bad', current_date, now(), '{}')->>'event_id')::uuid;
  begin
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level)
    values (t1, a, ev, 0.3, 0.9, 'bogus');
    assert false, 'an unknown level must be rejected';
  exception when check_violation then
    null;
  end;
  begin
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, assessment_pct)
    values (t1, a, ev, 0.3, 0.9, 'practice', 101);
    assert false, 'a percentage above 100 must be rejected';
  exception when check_violation then
    null;
  end;
end $$;

-- 0010: the owner reads topic_match_jobs through RLS; nobody else's rows
do $$
declare a uuid := (select v from fx where k = 'a'); b uuid := (select v from fx where k = 'b'); n integer;
begin
  perform public.record_learning_event(a, 'reading_completed', null, null, 'reading:y', 'k-rls-a', current_date, now(), '{}');
  perform public.record_learning_event(b, 'reading_completed', null, null, 'reading:y', 'k-rls-b', current_date, now(), '{}');
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;
  select count(*) into n from public.topic_match_jobs;
  reset role;
  assert n = 1, 'user B sees only the job of user B';
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- 0011: the functions are closed to the browser roles
do $$
declare a uuid := (select v from fx where k = 'a'); t1 uuid := (select v from fx where k = 't1');
begin
  set local role authenticated;
  begin
    perform public.recompute_topic_status(a, t1);
    reset role;
    assert false, 'authenticated must not execute recompute_topic_status';
  exception when insufficient_privilege then
    reset role;
  end;
end $$;

-- claim / finish: one worker wins, three failures dead-letter, done is final (DSH-T4)
do $$
declare a uuid := (select v from fx where k = 'a'); ev uuid; r jsonb;
begin
  ev := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:q1', 'k-claim', current_date, now(), '{}')->>'event_id')::uuid;
  r := public.claim_topic_match(a, ev);
  assert (r->>'claimed')::boolean and (r->>'attempts')::int = 1, 'first claim wins';
  assert not (public.claim_topic_match(a, ev)->>'claimed')::boolean, 'a running job is not claimed twice';
  assert public.finish_topic_match(a, ev, false, 'ai_busy') = 'failed', 'first failure is retryable';
  assert (public.claim_topic_match(a, ev)->>'attempts')::int = 2, 'second attempt';
  assert public.finish_topic_match(a, ev, false, 'ai_busy') = 'failed';
  assert (public.claim_topic_match(a, ev)->>'attempts')::int = 3, 'third attempt';
  assert public.finish_topic_match(a, ev, false, 'ai_busy') = 'dead', 'the third failure dead-letters';
  r := public.claim_topic_match(a, ev);
  assert r->>'status' = 'dead' and not (r->>'claimed')::boolean, 'a dead job is never claimed';
  assert (select last_error from public.topic_match_jobs where event_id = ev) = 'ai_busy';

  ev := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:q2', 'k-done', current_date, now(), '{}')->>'event_id')::uuid;
  perform public.claim_topic_match(a, ev);
  assert public.finish_topic_match(a, ev, true, null) = 'done';
  assert not (public.claim_topic_match(a, ev)->>'claimed')::boolean, 'a done job is not claimed again';
  assert public.claim_topic_match(a, gen_random_uuid())->>'status' = 'missing';
end $$;

-- Topic status rule: DSH-T1 (caps, Demonstrated needed), DSH-T2 (reassessment), DSH-T6 (no double counting)
do $$
declare a uuid := (select v from fx where k = 'a'); t1 uuid := (select v from fx where k = 't1');
        e uuid; i integer;
begin
  assert public.recompute_topic_status(a, t1) = 'not_started', 'no evidence: Not Started';

  -- six readings (6 x 0.3) are capped at 0.5 and never reach Understood
  for i in 1..6 loop
    e := (public.record_learning_event(a, 'reading_completed', null, null, 'reading:r' || i, 'k-r' || i, current_date, now() + i * interval '1 second', '{}')->>'event_id')::uuid;
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, title, occurred_at)
    values (t1, a, e, 0.3, 0.9, 'exposure', 'Reading ' || i, now());
  end loop;
  assert public.recompute_topic_status(a, t1) = 'learning', 'exposure alone is Learning';
  assert (select status from public.subject_topics where id = t1) = 'learning', 'the topic row is updated';

  -- practice 0.2 + 0.2 + 0.2: capped at 0.4; exposure 0.5 + practice 0.4 = 0.9 < 1.0
  for i in 1..3 loop
    e := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:p' || i, 'k-p' || i, current_date, now() + (10 + i) * interval '1 second', '{}')->>'event_id')::uuid;
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, assessment_pct, occurred_at)
    values (t1, a, e, 0.2, 0.9, 'practice', 60, now() + (10 + i) * interval '1 second');
  end loop;
  assert public.recompute_topic_status(a, t1) = 'learning', 'exposure and practice together stay below Understood';

  -- one Demonstrated 0.6 brings the capped total to 1.5 with a Demonstrated source: Understood
  e := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:d1', 'k-d1', current_date, now() + interval '20 seconds', '{}')->>'event_id')::uuid;
  insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, assessment_pct, occurred_at)
  values (t1, a, e, 0.6, 0.9, 'demonstrated', 80, now() + interval '20 seconds');
  assert public.recompute_topic_status(a, t1) = 'understood', 'a Demonstrated source with total >= 1.0 is Understood';

  -- DSH-T6: the same event cannot count twice for the same topic
  begin
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level)
    values (t1, a, e, 0.6, 0.9, 'demonstrated');
    assert false, 'duplicate evidence must be rejected';
  exception when unique_violation then
    null;
  end;

  -- DSH-T2: the last three assessments average below 50 percent: Understood drops to Learning
  for i in 1..3 loop
    e := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:f' || i, 'k-f' || i, current_date, now() + (30 + i) * interval '1 second', '{}')->>'event_id')::uuid;
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, assessment_pct, occurred_at)
    values (t1, a, e, 0.2, 0.9, 'practice', 20, now() + (30 + i) * interval '1 second');
  end loop;
  assert public.recompute_topic_status(a, t1) = 'learning', 'reassessment below 50 percent downgrades';

  -- statuses improve again with new Demonstrated evidence
  for i in 1..3 loop
    e := (public.record_learning_event(a, 'quiz_submitted', null, null, 'quiz:g' || i, 'k-g' || i, current_date, now() + (40 + i) * interval '1 second', '{}')->>'event_id')::uuid;
    insert into public.topic_evidence (topic_id, user_id, event_id, weight, confidence, level, assessment_pct, occurred_at)
    values (t1, a, e, 1.0, 0.9, 'demonstrated', 90, now() + (40 + i) * interval '1 second');
  end loop;
  assert public.recompute_topic_status(a, t1) = 'understood', 'status can improve again';
end $$;

-- DSH-T5: a rebuild from topic_evidence reproduces every status; it is idempotent
do $$
declare a uuid := (select v from fx where k = 'a'); t1 uuid := (select v from fx where k = 't1'); t2 uuid := (select v from fx where k = 't2');
begin
  update public.subject_topics set status = 'not_started' where user_id = a;
  assert public.recompute_user_topic_statuses(a) = 2, 'both topics visited';
  assert (select status from public.subject_topics where id = t1) = 'understood', 'rebuild reproduces Understood';
  assert (select status from public.subject_topics where id = t2) = 'not_started', 'a topic without evidence stays Not Started';
  assert public.recompute_user_topic_statuses(a) = 2 and (select status from public.subject_topics where id = t1) = 'understood', 'idempotent';
end $$;

-- Subject delete keeps its reminders with subject_id null and removes topics and evidence (PRD 7.3, DSH-S5)
do $$
declare a uuid := (select v from fx where k = 'a'); sa uuid := (select v from fx where k = 'sa'); rid uuid;
begin
  insert into public.reminders (user_id, type, title, assigned_date, deadline, subject_id)
  values (a, 'exam', 'Final', current_date, current_date + 3, sa) returning id into rid;
  delete from public.subjects where id = sa and user_id = a;
  assert exists (select 1 from public.reminders where id = rid and subject_id is null), 'reminder kept, subject cleared';
  assert not exists (select 1 from public.subject_topics where subject_id = sa), 'topics removed';
  assert not exists (select 1 from public.topic_evidence where user_id = a), 'evidence removed with its topics';
end $$;

-- Account deletion (PRD 3.6, NAV-D3): purge_user_data clears the owner-keyed counters and slots and writes ONE audit row
-- that holds a hash of the id, never the id or any personal data. The router relies on this and writes no second row.
do $$
declare b uuid := (select v from fx where k = 'b'); before_rows integer; row_ record;
begin
  insert into public.usage_quotas (owner, window_key, activity, used) values (b::text, 'd:2026-11-28', 'chat', 3);
  select count(*) into before_rows from public.audit_log;
  perform public.purge_user_data(b);
  assert not exists (select 1 from public.usage_quotas where owner = b::text), 'counters of the user are removed';
  assert (select count(*) from public.audit_log) = before_rows + 1, 'exactly one audit row is written';
  select * into row_ from public.audit_log order by id desc limit 1;
  assert row_.action = 'account_deleted' and row_.actor = 'system', 'the audit row names the action only';
  assert row_.subject_hash is distinct from b::text and row_.subject_hash ~ '^[0-9a-f]{64}$', 'only a hash of the id is kept';
  assert row_::text not like '%b@example.test%' and row_::text not like '%' || b::text || '%', 'no id or email in the row';
end $$;

rollback;
