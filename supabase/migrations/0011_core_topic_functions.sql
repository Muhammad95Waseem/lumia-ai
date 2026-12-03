-- 0011_core_topic_functions.sql (Agent 2): the topic-matching queue and the deterministic topic status rule
-- (PRD DSH-T1, DSH-T2, DSH-T4, DSH-T5, DSH-T6). One place for each rule: the status rule lives only here.

-- Claim the match job of one event. Returns {status, claimed, attempts}. Only one worker gets claimed = true;
-- a job that already used 3 attempts is dead-lettered instead of being claimed again.
create or replace function public.claim_topic_match(p_user uuid, p_event uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.topic_match_jobs%rowtype;
begin
  select * into j from public.topic_match_jobs where user_id = p_user and event_id = p_event for update;
  if not found then
    return jsonb_build_object('status', 'missing', 'claimed', false, 'attempts', 0);
  end if;
  if j.status in ('done', 'dead') then
    return jsonb_build_object('status', j.status, 'claimed', false, 'attempts', j.attempts);
  end if;
  if j.status = 'running' and j.updated_at > now() - interval '10 minutes' then
    return jsonb_build_object('status', 'running', 'claimed', false, 'attempts', j.attempts);
  end if;
  if j.attempts >= 3 then
    update public.topic_match_jobs set status = 'dead', updated_at = now() where id = j.id;
    return jsonb_build_object('status', 'dead', 'claimed', false, 'attempts', j.attempts);
  end if;
  update public.topic_match_jobs set status = 'running', attempts = attempts + 1, updated_at = now() where id = j.id;
  return jsonb_build_object('status', 'running', 'claimed', true, 'attempts', j.attempts + 1);
end $$;

-- Close a claimed job: done, or failed (dead once the third attempt has failed). Returns the new status.
create or replace function public.finish_topic_match(p_user uuid, p_event uuid, p_ok boolean, p_error text)
returns text language plpgsql security definer set search_path = public as $$
declare j public.topic_match_jobs%rowtype; s text;
begin
  select * into j from public.topic_match_jobs where user_id = p_user and event_id = p_event for update;
  if not found then
    return 'missing';
  end if;
  s := case when p_ok then 'done' when j.attempts >= 3 then 'dead' else 'failed' end;
  update public.topic_match_jobs
     set status = s, last_error = case when p_ok then null else left(p_error, 200) end, updated_at = now()
   where id = j.id;
  return s;
end $$;

-- Topic status from evidence rows alone (DSH-T1, DSH-T2). Exposure counts at most 0.5 and practice at most 0.4,
-- so neither alone nor both together reach Understood (BR-7). Understood needs total >= 1.0 and one Demonstrated
-- row. If the last three assessments average below 50 percent, Understood drops to Learning. Deterministic.
create or replace function public.recompute_topic_status(p_user uuid, p_topic uuid)
returns text language plpgsql security definer set search_path = public as $$
declare expo numeric; prac numeric; demo numeric; demo_n integer; total numeric; recent numeric; st text;
begin
  select coalesce(sum(weight) filter (where coalesce(level, 'exposure') = 'exposure'), 0),
         coalesce(sum(weight) filter (where level = 'practice'), 0),
         coalesce(sum(weight) filter (where level = 'demonstrated'), 0),
         count(*) filter (where level = 'demonstrated')
    into expo, prac, demo, demo_n
    from public.topic_evidence where user_id = p_user and topic_id = p_topic;

  total := least(expo, 0.5) + least(prac, 0.4) + demo;
  st := case
          when total <= 0 then 'not_started'
          when total >= 1.0 and demo_n >= 1 then 'understood'
          else 'learning'
        end;

  if st = 'understood' then
    select avg(assessment_pct) into recent from (
      select assessment_pct from public.topic_evidence
       where user_id = p_user and topic_id = p_topic and assessment_pct is not null
       order by occurred_at desc nulls last, id desc limit 3) last_three;
    if recent is not null and recent < 50 then
      st := 'learning';
    end if;
  end if;

  update public.subject_topics set status = st where id = p_topic and user_id = p_user and status is distinct from st;
  return st;
end $$;

-- Rebuild every topic status of one user from topic_evidence (DSH-T5). Returns the number of topics visited.
create or replace function public.recompute_user_topic_statuses(p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare t uuid; n integer := 0;
begin
  for t in select id from public.subject_topics where user_id = p_user loop
    perform public.recompute_topic_status(p_user, t);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.claim_topic_match(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.finish_topic_match(uuid, uuid, boolean, text) from public, anon, authenticated;
revoke execute on function public.recompute_topic_status(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.recompute_user_topic_statuses(uuid) from public, anon, authenticated;
grant execute on function public.claim_topic_match(uuid, uuid) to service_role;
grant execute on function public.finish_topic_match(uuid, uuid, boolean, text) to service_role;
grant execute on function public.recompute_topic_status(uuid, uuid) to service_role;
grant execute on function public.recompute_user_topic_statuses(uuid) to service_role;
