-- 0034_services_analysis.sql (Agent 3): helpers for the deterministic radar (PRD ANL-R3/ANL-R4). No Gemini is involved.
-- The formulas live in app/services/analysis.py; SQL only reads the events (payload keys of SD2) and stores the result.

-- Quiz and coding submission events, oldest first (the newest 1000 of each kind), and the latest snapshot.
create or replace function public.radar_inputs(p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'quizzes', coalesce((select jsonb_agg(jsonb_build_object(
                   'event_id', q.id, 'occurred_at', q.occurred_at, 'local_date', q.local_date, 'ref_key', q.ref_key, 'payload', q.payload) order by q.occurred_at)
                 from (select id, occurred_at, local_date, ref_key, payload from public.learning_events
                        where user_id = p_user and type = 'quiz_submitted' order by occurred_at desc limit 1000) q), '[]'::jsonb),
    'codings', coalesce((select jsonb_agg(jsonb_build_object(
                   'event_id', c.id, 'occurred_at', c.occurred_at, 'local_date', c.local_date, 'ref_key', c.ref_key, 'payload', c.payload) order by c.occurred_at)
                 from (select id, occurred_at, local_date, ref_key, payload from public.learning_events
                        where user_id = p_user and type = 'coding_submitted' order by occurred_at desc limit 1000) c), '[]'::jsonb),
    'latest', (select jsonb_build_object('taken_at', s.taken_at, 'methodology_version', s.methodology_version, 'scores', s.scores)
                 from public.radar_snapshots s where s.user_id = p_user order by s.taken_at desc limit 1));
$$;

-- Rebuild the latest snapshot: within the same ISO week and methodology version the row is updated in place;
-- otherwise (new week, new version, or p_force_new for a significant change) a new row is added.
create or replace function public.save_radar_snapshot(p_user uuid, p_version integer, p_scores jsonb, p_counts jsonb, p_force_new boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.radar_snapshots; sid uuid;
begin
  perform pg_advisory_xact_lock(hashtext('radar:' || p_user::text));
  select * into s from public.radar_snapshots where user_id = p_user order by taken_at desc limit 1;
  if found and not p_force_new and s.methodology_version = p_version
     and date_trunc('week', s.taken_at at time zone 'UTC') = date_trunc('week', now() at time zone 'UTC') then
    update public.radar_snapshots set scores = p_scores, evidence_counts = p_counts, taken_at = now() where id = s.id;
    return jsonb_build_object('id', s.id, 'action', 'updated');
  end if;
  insert into public.radar_snapshots (user_id, methodology_version, scores, evidence_counts)
  values (p_user, p_version, p_scores, p_counts) returning id into sid;
  return jsonb_build_object('id', sid, 'action', 'inserted');
end $$;

-- Replace the user's concept states with the freshly derived set (derived data, rebuildable from events).
-- p_states: [{language, concept, state, success_stats}]
create or replace function public.replace_concept_states(p_user uuid, p_states jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  delete from public.concept_states cs
   where cs.user_id = p_user
     and not exists (select 1 from jsonb_array_elements(p_states) as e(v)
                      where e.v->>'language' = cs.language and e.v->>'concept' = cs.concept);
  insert into public.concept_states as cs (user_id, language, concept, state, success_stats)
  select p_user, e.v->>'language', e.v->>'concept', e.v->>'state', coalesce(e.v->'success_stats', '{}'::jsonb)
    from jsonb_array_elements(p_states) as e(v)
  on conflict (user_id, language, concept) do update
    set state = excluded.state, success_stats = excluded.success_stats, updated_at = now()
    where (cs.state, cs.success_stats) is distinct from (excluded.state, excluded.success_stats);
  return jsonb_array_length(p_states);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'radar_inputs(uuid)',
    'save_radar_snapshot(uuid,integer,jsonb,jsonb,boolean)',
    'replace_concept_states(uuid,jsonb)']
  loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
