-- 0035_services_insights.sql (Agent 3): aggregated inputs and an idempotent store for Tutor Insights.
-- Nothing here reads chat messages (PRD ANL-T3): only events, snapshots and course progress.

create or replace function public.insight_metrics(p_user uuid, p_local_date date)
returns jsonb language sql stable security definer set search_path = public as $$
  with last_i as (
    select * from public.tutor_insights where user_id = p_user order by local_date desc limit 1),
  since as (select coalesce((select created_at from last_i), '-infinity'::timestamptz) as t)
  select jsonb_build_object(
    'last_insight', (select jsonb_build_object('id', id, 'local_date', local_date, 'text', text, 'action', action, 'created_at', created_at) from last_i),
    'today_exists', exists (select 1 from public.tutor_insights where user_id = p_user and local_date = p_local_date),
    'total_events', (select count(*) from public.learning_events where user_id = p_user),
    'events_since_last', (select count(*) from public.learning_events e, since where e.user_id = p_user and e.occurred_at > since.t),
    'radar_latest', (select jsonb_build_object('taken_at', s.taken_at, 'scores', s.scores, 'evidence_counts', s.evidence_counts)
                       from public.radar_snapshots s where s.user_id = p_user order by s.taken_at desc limit 1),
    'radar_at_last_insight', (select jsonb_build_object('taken_at', s.taken_at, 'scores', s.scores)
                                from public.radar_snapshots s, since where s.user_id = p_user and s.taken_at <= since.t
                               order by s.taken_at desc limit 1),
    'radar_30d_ago', (select jsonb_build_object('taken_at', s.taken_at, 'scores', s.scores)
                        from public.radar_snapshots s where s.user_id = p_user and s.taken_at <= now() - interval '30 days'
                       order by s.taken_at desc limit 1),
    'recent_quizzes', coalesce((select jsonb_agg(jsonb_build_object('occurred_at', q.occurred_at, 'payload', q.payload) order by q.occurred_at desc)
                        from (select occurred_at, payload from public.learning_events
                               where user_id = p_user and type = 'quiz_submitted' order by occurred_at desc limit 20) q), '[]'::jsonb),
    'recent_codings', coalesce((select jsonb_agg(jsonb_build_object('occurred_at', c.occurred_at, 'payload', c.payload) order by c.occurred_at desc)
                        from (select occurred_at, payload from public.learning_events
                               where user_id = p_user and type = 'coding_submitted' order by occurred_at desc limit 20) c), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(jsonb_build_object(
                          'course_id', c.id, 'title', c.title, 'percent', c.percent_complete, 'current_title', a.title) order by cp.last_opened_at desc)
                        from public.course_progress cp
                        join public.courses c on c.id = cp.course_id and c.user_id = cp.user_id
                        left join public.course_activities a on a.id = cp.current_activity_id and a.user_id = cp.user_id
                       where cp.user_id = p_user and cp.status = 'in_progress'), '[]'::jsonb));
$$;

-- One insight per user and local date. p_replace is true only when new evidence justifies overwriting
-- today's row; a replaced insight loses its feedback because it is a new text.
create or replace function public.save_tutor_insight(p_user uuid, p_local_date date, p_text text, p_action text, p_evidence_ref jsonb, p_replace boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare iid uuid;
begin
  if p_action is not null and p_action not in ('practice_topic', 'continue_course', 'review_concept', 'take_quiz') then
    raise exception 'action_invalid' using errcode = 'P0001';
  end if;
  insert into public.tutor_insights (user_id, local_date, text, action, evidence_ref)
  values (p_user, p_local_date, p_text, p_action, p_evidence_ref)
  on conflict (user_id, local_date) do nothing returning id into iid;
  if iid is not null then return jsonb_build_object('id', iid, 'created', true, 'replaced', false); end if;

  select id into iid from public.tutor_insights where user_id = p_user and local_date = p_local_date;
  if p_replace then
    update public.tutor_insights set text = p_text, action = p_action, evidence_ref = p_evidence_ref, feedback = null, created_at = now()
     where id = iid;
    return jsonb_build_object('id', iid, 'created', false, 'replaced', true);
  end if;
  return jsonb_build_object('id', iid, 'created', false, 'replaced', false);
end $$;

do $$
declare f text;
begin
  foreach f in array array['insight_metrics(uuid,date)', 'save_tutor_insight(uuid,date,text,text,jsonb,boolean)']
  loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
