-- 0031_services_course_writes.sql (Agent 3): every generated part is saved by one function, so a part is
-- either fully stored (content row and secret row together) or not at all. Saving twice changes nothing.
-- Errors are raised with errcode P0001 and a stable message; the Python service maps the message to an AppError.

-- ---------- create the course row for a new generation (limits and one-at-a-time, race-safe) ----------
create or replace function public.create_course_for_generation(
  p_user uuid, p_title text, p_topic_key text, p_level_key text, p_source_session uuid,
  p_max_stored integer, p_max_in_progress integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  perform pg_advisory_xact_lock(hashtext('course_start:' || p_user::text));
  if exists (select 1 from public.courses where user_id = p_user and generation_state in ('queued', 'generating')) then
    raise exception 'job_in_progress' using errcode = 'P0001';
  end if;
  if (select count(*) from public.courses where user_id = p_user) >= p_max_stored then
    raise exception 'courses_stored' using errcode = 'P0001';
  end if;
  if (select count(*) from public.course_progress where user_id = p_user and status = 'in_progress') >= p_max_in_progress then
    raise exception 'courses_in_progress' using errcode = 'P0001';
  end if;
  insert into public.courses (user_id, title, topic_key, level_key, source_session_id)
  values (p_user, left(p_title, 200), p_topic_key, p_level_key, p_source_session)
  returning id into cid;
  return cid;
end $$;

-- Resume a failed course: completed parts stay, only the missing ones are generated again (CRS-2).
create or replace function public.restart_course_generation(p_user uuid, p_course uuid, p_job uuid)
returns void language plpgsql security definer set search_path = public as $$
declare st text;
begin
  perform pg_advisory_xact_lock(hashtext('course_start:' || p_user::text));
  select generation_state into st from public.courses where id = p_course and user_id = p_user for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  if st <> 'failed' then raise exception 'course_not_failed' using errcode = 'P0001'; end if;
  if exists (select 1 from public.courses where user_id = p_user and id <> p_course and generation_state in ('queued', 'generating')) then
    raise exception 'job_in_progress' using errcode = 'P0001';
  end if;
  update public.courses set generation_state = 'queued', error_code = null, job_id = p_job where id = p_course;
end $$;

-- ---------- helpers ----------
create or replace function public.course_structure_json(p_user uuid, p_course uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('modules', coalesce(jsonb_agg(jsonb_build_object(
           'module_id', m.id, 'position', m.position, 'title', m.title,
           'activities', (select coalesce(jsonb_agg(jsonb_build_object(
                            'activity_id', a.id, 'type', a.type, 'ready', a.content_state = 'ready') order by a.position), '[]'::jsonb)
                          from public.course_activities a where a.module_id = m.id and a.user_id = p_user)
         ) order by m.position), '[]'::jsonb))
  from public.course_modules m where m.course_id = p_course and m.user_id = p_user;
$$;

create or replace function public.refresh_course_counters(p_user uuid, p_course uuid)
returns void language sql security definer set search_path = public as $$
  update public.courses c set modules_ready = (
    select count(*) from public.course_modules m
     where m.course_id = c.id and m.user_id = c.user_id
       and not exists (select 1 from public.course_activities a where a.module_id = m.id and a.content_state = 'pending'))
  where c.id = p_course and c.user_id = p_user;
$$;

-- ---------- stage 1: the outline ----------
-- p_modules: [{title, activities: [{type, title, required, config}]}]. At most 5 modules, 15 activities,
-- 3 coding tasks and 5 quizzes (PRD UL-3). Config keys are whitelisted so it can never carry a key.
create or replace function public.save_course_outline(
  p_user uuid, p_course uuid, p_title text, p_description text, p_objectives text[], p_modules jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m jsonb; a jsonb; mid uuid; mpos integer := 0; apos integer := 0; req integer := 0; n_coding integer := 0; n_quiz integer := 0;
  is_req boolean; typ text;
begin
  perform 1 from public.courses where id = p_course and user_id = p_user for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.course_modules where course_id = p_course and user_id = p_user) then
    return public.course_structure_json(p_user, p_course) || jsonb_build_object('created', false);
  end if;
  if jsonb_typeof(p_modules) <> 'array' or jsonb_array_length(p_modules) not between 1 and 5 then
    raise exception 'outline_invalid' using errcode = 'P0001';
  end if;
  for m in select * from jsonb_array_elements(p_modules) loop
    mpos := mpos + 1;
    insert into public.course_modules (course_id, user_id, position, title)
    values (p_course, p_user, mpos, left(m->>'title', 200)) returning id into mid;
    for a in select * from jsonb_array_elements(m->'activities') loop
      apos := apos + 1;
      typ := a->>'type';
      is_req := coalesce((a->>'required')::boolean, true);
      if is_req then req := req + 1; end if;
      if typ = 'coding' then n_coding := n_coding + 1; end if;
      if typ = 'quiz' then n_quiz := n_quiz + 1; end if;
      insert into public.course_activities (course_id, user_id, module_id, position, type, title, required, config)
      values (p_course, p_user, mid, apos, typ, left(a->>'title', 200), is_req,
              case typ
                when 'quiz'   then jsonb_build_object('pass_threshold', a->'config'->'pass_threshold', 'question_count', a->'config'->'question_count')
                when 'coding' then jsonb_build_object('language', a->'config'->'language')
                else jsonb_build_object('estimated_minutes', a->'config'->'estimated_minutes')
              end);
    end loop;
  end loop;
  if apos not between 1 and 15 or n_coding > 3 or n_quiz > 5 or req < 1 then
    raise exception 'outline_invalid' using errcode = 'P0001';
  end if;
  update public.courses
     set title = left(p_title, 200), description = coalesce(p_description, ''), objectives = coalesce(p_objectives, '{}'),
         required_count = req, modules_total = mpos, modules_ready = 0, generation_state = 'generating', error_code = null
   where id = p_course;
  return public.course_structure_json(p_user, p_course) || jsonb_build_object('created', true);
end $$;

-- ---------- stage 2a: the readings of one module ----------
-- p_readings: [{activity_id, content}]
create or replace function public.save_course_module(p_user uuid, p_course uuid, p_module uuid, p_readings jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; aid uuid; saved integer := 0;
begin
  perform 1 from public.courses where id = p_course and user_id = p_user for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  for r in select * from jsonb_array_elements(p_readings) loop
    aid := (r->>'activity_id')::uuid;
    perform 1 from public.course_activities
     where id = aid and module_id = p_module and course_id = p_course and user_id = p_user and type = 'reading';
    if not found then raise exception 'activity_not_found' using errcode = 'P0001'; end if;
    insert into public.reading_contents (activity_id, user_id, content) values (aid, p_user, r->>'content')
    on conflict (activity_id) do nothing;
    update public.course_activities set content_state = 'ready' where id = aid and user_id = p_user;
    saved := saved + 1;
  end loop;
  perform public.refresh_course_counters(p_user, p_course);
  return jsonb_build_object('saved', saved);
end $$;

-- ---------- stage 2b: one coding task or one quiz ----------
-- p_coding: {language, statement, starter_code, difficulty, visible_tests: [AuthoredTest], hidden_tests: [AuthoredTest], reference_solution}
-- p_quiz:   {questions: [{prompt, options[4], correct_index, explanation, topic, qtype, difficulty}]}
create or replace function public.save_course_activity(p_user uuid, p_course uuid, p_activity uuid, p_coding jsonb, p_quiz jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare typ text; q jsonb; qid uuid; pos integer := 0;
begin
  perform 1 from public.courses where id = p_course and user_id = p_user for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  select type into typ from public.course_activities where id = p_activity and course_id = p_course and user_id = p_user;
  if typ is null or typ = 'reading' then raise exception 'activity_not_found' using errcode = 'P0001'; end if;
  if (typ = 'coding' and p_coding is null) or (typ = 'quiz' and p_quiz is null) then
    raise exception 'activity_payload_mismatch' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.course_activities where id = p_activity and content_state = 'ready') then
    return jsonb_build_object('created', false);
  end if;

  if typ = 'coding' then
    if jsonb_array_length(p_coding->'hidden_tests') < 2 then raise exception 'task_invalid' using errcode = 'P0001'; end if;
    insert into public.coding_task_defs (activity_id, user_id, language, statement, starter_code, visible_tests, difficulty)
    values (p_activity, p_user, p_coding->>'language', p_coding->>'statement', coalesce(p_coding->>'starter_code', ''),
            p_coding->'visible_tests', p_coding->>'difficulty');
    insert into public.coding_task_secrets (activity_id, hidden_tests, reference_solution)
    values (p_activity, p_coding->'hidden_tests', p_coding->>'reference_solution');
  else
    if jsonb_array_length(p_quiz->'questions') < 1 then raise exception 'quiz_invalid' using errcode = 'P0001'; end if;
    for q in select * from jsonb_array_elements(p_quiz->'questions') loop
      pos := pos + 1;
      if jsonb_array_length(q->'options') <> 4 or (q->>'correct_index')::integer not between 0 and 3 then
        raise exception 'quiz_invalid' using errcode = 'P0001';
      end if;
      insert into public.quiz_questions (activity_id, user_id, position, question, options, topic, qtype, difficulty)
      values (p_activity, p_user, pos, q->>'prompt', q->'options', q->>'topic', q->>'qtype', q->>'difficulty')
      returning id into qid;
      insert into public.quiz_question_keys (question_id, correct_option, explanation)
      values (qid, (q->>'correct_index')::smallint, coalesce(q->>'explanation', ''));
    end loop;
  end if;

  update public.course_activities set content_state = 'ready' where id = p_activity and user_id = p_user;
  perform public.refresh_course_counters(p_user, p_course);
  return jsonb_build_object('created', true);
end $$;

-- ---------- stage 3: finish or fail ----------
create or replace function public.finish_course(p_user uuid, p_course uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare first_activity uuid;
begin
  perform 1 from public.courses where id = p_course and user_id = p_user for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.course_activities where course_id = p_course and user_id = p_user and content_state = 'pending') then
    raise exception 'course_incomplete' using errcode = 'P0001';
  end if;
  perform public.refresh_course_counters(p_user, p_course);
  update public.courses set generation_state = 'ready', error_code = null where id = p_course;
  select id into first_activity from public.course_activities where course_id = p_course and user_id = p_user order by position limit 1;
  insert into public.course_progress (course_id, user_id, status, current_activity_id)
  values (p_course, p_user, 'not_started', first_activity) on conflict (course_id) do nothing;
  return jsonb_build_object('course_id', p_course, 'state', 'ready');
end $$;

-- Only a course that is still generating can fail; a ready course is never flipped back.
create or replace function public.fail_course(p_user uuid, p_course uuid, p_error text)
returns boolean language sql security definer set search_path = public as $$
  with u as (
    update public.courses set generation_state = 'failed', error_code = left(coalesce(p_error, 'internal_error'), 60)
     where id = p_course and user_id = p_user and generation_state in ('queued', 'generating') returning 1)
  select exists (select 1 from u);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'create_course_for_generation(uuid,text,text,text,uuid,integer,integer)',
    'restart_course_generation(uuid,uuid,uuid)',
    'course_structure_json(uuid,uuid)',
    'refresh_course_counters(uuid,uuid)',
    'save_course_outline(uuid,uuid,text,text,text[],jsonb)',
    'save_course_module(uuid,uuid,uuid,jsonb)',
    'save_course_activity(uuid,uuid,uuid,jsonb,jsonb)',
    'finish_course(uuid,uuid)',
    'fail_course(uuid,uuid,text)']
  loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
