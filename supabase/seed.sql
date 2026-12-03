-- seed.sql: DEVELOPMENT DATA ONLY. Never run in production (TD 3.2). Needs the real Supabase auth schema:
-- it is NOT loaded on the plain-PostgreSQL stub used by the SQL tests.
-- Two users (password for both: LumiaDev#2026): ada@example.test, ben@example.test.
-- Adds no ephemeral_sessions rows (9000_tests.sql asserts that table is empty after purge_expired).
-- ASSUMPTION: option objects are {"id","text"} with ids a-d, and course tests are {"input","expected"[,"visible"]};
-- the given wire models (api/app/schemas) were not in this package, so check them against AuthoredTest / AuthoredQuiz.

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'ada@example.test', extensions.crypt('LumiaDev#2026', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}',
   '{"first_name":"Ada","last_name":"Lovelace","timezone":"Asia/Karachi","terms_version":"2026-11"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated',
   'ben@example.test', extensions.crypt('LumiaDev#2026', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}',
   '{"first_name":"Ben","last_name":"Okafor","timezone":"UTC","terms_version":"2026-11"}', now(), now(), '', '', '', '');
-- the on_auth_user_created trigger has created both profiles and learning profiles

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u where u.email in ('ada@example.test', 'ben@example.test');

-- ---------- Dashboard: subjects, topics, reminders ----------
select public.create_subject_with_topics('11111111-1111-4111-8111-111111111111', 'Algorithms', array['Sorting', 'Graphs', 'Recursion']);
select public.create_subject_with_topics('11111111-1111-4111-8111-111111111111', 'Python', array['Lists', 'Functions']);
select public.create_subject_with_topics('22222222-2222-4222-8222-222222222222', 'Databases', array['SQL joins', 'Indexes']);

update public.subject_topics set status = 'understood'
 where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Sorting';
update public.subject_topics set status = 'learning'
 where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Graphs';

insert into public.reminders (user_id, type, title, assigned_date, deadline, subject_id, completed) values
  ('11111111-1111-4111-8111-111111111111', 'assignment', 'Sorting worksheet (overdue)', current_date - 10, current_date - 2,
     (select id from public.subjects where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Algorithms'), false),
  ('11111111-1111-4111-8111-111111111111', 'quiz', 'Graphs quiz (today)', current_date - 3, current_date,
     (select id from public.subjects where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Algorithms'), false),
  ('11111111-1111-4111-8111-111111111111', 'exam', 'Python midterm', current_date, current_date + 14,
     (select id from public.subjects where user_id = '11111111-1111-4111-8111-111111111111' and name = 'Python'), false),
  ('11111111-1111-4111-8111-111111111111', 'assignment', 'Lab report (done)', current_date - 8, current_date - 5, null, true),
  ('22222222-2222-4222-8222-222222222222', 'exam', 'Databases final', current_date, current_date + 30,
     (select id from public.subjects where user_id = '22222222-2222-4222-8222-222222222222' and name = 'Databases'), false);

-- ---------- A ready course for Ada: reading, coding task, quiz ----------
insert into public.courses (id, user_id, title, description, objectives, generation_state, required_count) values
  ('c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Python Basics',
   'A short course on lists and functions.', array['Use lists', 'Write functions'], 'ready', 3);
insert into public.course_modules (id, course_id, user_id, position, title) values
  ('c0000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 1, 'Lists and functions');
insert into public.course_activities (id, course_id, user_id, module_id, position, type, title, required, config) values
  ('c0000000-0000-4000-8000-0000000000b1', 'c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-0000000000a1', 1, 'reading', 'Lists in Python', true, '{}'),
  ('c0000000-0000-4000-8000-0000000000b2', 'c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-0000000000a1', 2, 'coding',  'Sum of a list',    true, '{}'),
  ('c0000000-0000-4000-8000-0000000000b3', 'c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-0000000000a1', 3, 'quiz',    'Lists quiz',       true, '{"pass_threshold": 0.7}');

insert into public.reading_contents (activity_id, user_id, content) values
  ('c0000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111',
   E'# Lists in Python\n\nA list stores an ordered collection: `xs = [3, 1, 2]`. Use `len(xs)`, `xs.append(4)` and `sum(xs)`.');
insert into public.coding_task_defs (activity_id, user_id, language, statement, starter_code, visible_tests) values
  ('c0000000-0000-4000-8000-0000000000b2', '11111111-1111-4111-8111-111111111111', 'python',
   'Read n numbers (first line n, then n integers on one line) and print their sum.',
   E'n = int(input())\nxs = list(map(int, input().split()))\n',
   '[{"input":"3\n1 2 3\n","expected":"6\n","visible":true},{"input":"1\n5\n","expected":"5\n","visible":true},{"input":"2\n-4 4\n","expected":"0\n","visible":true}]');
insert into public.coding_task_secrets (activity_id, hidden_tests, reference_solution) values
  ('c0000000-0000-4000-8000-0000000000b2',
   '[{"input":"4\n10 20 30 40\n","expected":"100\n","visible":false},{"input":"1\n0\n","expected":"0\n","visible":false}]',
   E'n = int(input())\nxs = list(map(int, input().split()))\nprint(sum(xs))\n');

insert into public.quiz_questions (id, activity_id, user_id, position, question, options) values
  ('c0000000-0000-4000-8000-0000000000d1', 'c0000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', 1,
   'What does len([4, 5, 6]) return?',
   '[{"id":"a","text":"2"},{"id":"b","text":"3"},{"id":"c","text":"4"},{"id":"d","text":"6"}]'),
  ('c0000000-0000-4000-8000-0000000000d2', 'c0000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', 2,
   'Which method adds an item at the end of a list?',
   '[{"id":"a","text":"push"},{"id":"b","text":"add"},{"id":"c","text":"append"},{"id":"d","text":"insertEnd"}]'),
  ('c0000000-0000-4000-8000-0000000000d3', 'c0000000-0000-4000-8000-0000000000b3', '11111111-1111-4111-8111-111111111111', 3,
   'What is sum([1, 2, 3])?',
   '[{"id":"a","text":"5"},{"id":"b","text":"6"},{"id":"c","text":"123"},{"id":"d","text":"An error"}]');
insert into public.quiz_question_keys (question_id, correct_option, explanation) values
  ('c0000000-0000-4000-8000-0000000000d1', 1, 'The list has three items.'),
  ('c0000000-0000-4000-8000-0000000000d2', 2, 'append adds one item at the end.'),
  ('c0000000-0000-4000-8000-0000000000d3', 1, '1 + 2 + 3 = 6.');

-- ---------- Evidence through the real function, so the aggregates stay consistent ----------
select public.record_learning_event('11111111-1111-4111-8111-111111111111', 'reading_completed',
  'c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000b1', 'reading:c0000000-0000-4000-8000-0000000000b1',
  'seed-reading-1', current_date - 2, now() - interval '2 days',
  jsonb_build_object('title', 'Lists in Python', 'topic', 'Lists', 'dwell_seconds', 240,
                     'course_id', 'c0000000-0000-4000-8000-000000000001', 'activity_id', 'c0000000-0000-4000-8000-0000000000b1'));
select public.complete_course_activity('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-0000000000b1', null);

select public.record_learning_event('11111111-1111-4111-8111-111111111111', 'quiz_submitted', null, null, 'quiz:seed-quiz-1',
  'seed-quiz-1', current_date - 1, now() - interval '1 day',
  jsonb_build_object('percent', 80, 'correct', 8, 'total', 10, 'difficulty', 'beginner', 'source', 'standalone',
                     'active_seconds', 300, 'topic', 'Sorting', 'per_topic', jsonb_build_object('Sorting', jsonb_build_array(8, 10)),
                     'items', '[]'::jsonb));
select public.record_learning_event('11111111-1111-4111-8111-111111111111', 'coding_submitted', null, null, 'task:seed-task-1',
  'seed-task-1', current_date, now() - interval '1 hour',
  jsonb_build_object('passed', false, 'passed_tests', 3, 'total_tests', 5, 'visible_passed', 3, 'visible_total', 3,
                     'hidden_passed', 0, 'hidden_total', 2, 'language', 'python', 'difficulty', 'beginner', 'topic', 'Lists',
                     'attempt_number', 1, 'active_seconds', 420, 'hint_level', 0, 'solution_viewed', false, 'shortcut', false,
                     'source', 'standalone'));
select public.record_learning_event('22222222-2222-4222-8222-222222222222', 'quiz_submitted', null, null, 'quiz:seed-quiz-2',
  'seed-quiz-2', current_date, now(),
  jsonb_build_object('percent', 60, 'correct', 3, 'total', 5, 'difficulty', 'beginner', 'source', 'standalone',
                     'active_seconds', 150, 'topic', 'SQL joins', 'per_topic', jsonb_build_object('SQL joins', jsonb_build_array(3, 5)),
                     'items', '[]'::jsonb));

-- ---------- Chat and a Tutor Insight for Ada ----------
insert into public.chat_sessions (id, user_id, title) values
  ('c1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Teach me bubble sort');
select public.append_chat_message('11111111-1111-4111-8111-111111111111', 'c1000000-0000-4000-8000-000000000001',
  'c1000000-0000-4000-8000-0000000000a1', 'user', 'Teach me bubble sort', '{}', 'complete', 5);
select public.append_chat_message('11111111-1111-4111-8111-111111111111', 'c1000000-0000-4000-8000-000000000001',
  'c1000000-0000-4000-8000-0000000000a1', 'assistant',
  'Bubble sort repeatedly compares neighbouring items and swaps them when they are out of order.', '{}', 'complete', 20);

insert into public.tutor_insights (user_id, local_date, text, action) values
  ('11111111-1111-4111-8111-111111111111', current_date,
   'You scored well on Sorting. Your last coding attempt passed all visible tests but no hidden test; try an empty list and a single item.',
   'Open the Sandbox and rerun your last task.');
