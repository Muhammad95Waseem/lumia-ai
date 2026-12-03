-- 0002_functions.sql: every multi-step write is one SQL function (one transaction).
-- All functions are SECURITY DEFINER with a fixed search_path and are callable only by service_role.

-- ---------- Sign-up: create the profile from the Auth user's metadata ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tz text := coalesce(nullif(new.raw_user_meta_data->>'timezone', ''), 'UTC');
begin
  if tz !~ '^[A-Za-z0-9_+/-]{1,64}$' then tz := 'UTC'; end if;
  insert into public.profiles (user_id, first_name, last_name, timezone, terms_version)
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data->>'first_name'), ''), 'Student'), 60),
    left(coalesce(nullif(btrim(new.raw_user_meta_data->>'last_name'),  ''), 'User'), 60),
    tz,
    coalesce(nullif(new.raw_user_meta_data->>'terms_version', ''), 'unknown'));
  insert into public.learning_profiles (user_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- Usage limits ----------
-- Consume p_n units of one counter if it stays within p_limit. True when consumed.
create or replace function public.consume_quota(p_owner text, p_window text, p_activity text, p_limit integer, p_n integer default 1)
returns boolean language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  if p_n > p_limit then return false; end if;
  insert into public.usage_quotas as q (owner, window_key, activity, used)
  values (p_owner, p_window, p_activity, p_n)
  on conflict (owner, window_key, activity)
  do update set used = q.used + excluded.used, updated_at = now()
     where q.used + excluded.used <= p_limit
  returning used into v;
  return v is not null;
end $$;

-- Consume several counters all-or-nothing. p_items: [{"owner","window","activity","limit","n"}].
-- Returns NULL on success, otherwise "<activity>:<window>" of the first counter that is full.
create or replace function public.consume_quotas(p_items jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare it jsonb;
begin
  begin
    for it in select * from jsonb_array_elements(p_items) loop
      if not public.consume_quota(it->>'owner', it->>'window', it->>'activity',
                                  (it->>'limit')::integer, coalesce((it->>'n')::integer, 1)) then
        raise exception using errcode = 'P0001', message = 'quota:' || (it->>'activity') || ':' || (it->>'window');
      end if;
    end loop;
    return null;
  exception when sqlstate 'P0001' then
    return substring(sqlerrm from 7);     -- the sub-transaction rolled back the earlier counters
  end;
end $$;

create or replace function public.refund_quota(p_owner text, p_window text, p_activity text, p_n integer default 1)
returns void language sql security definer set search_path = public as $$
  update public.usage_quotas set used = greatest(used - p_n, 0), updated_at = now()
  where owner = p_owner and window_key = p_window and activity = p_activity;
$$;

-- ---------- Concurrency slots ----------
-- Returns a slot id (text), 'busy' when the resource is full, or 'owner_busy' when this owner already holds the maximum.
create or replace function public.acquire_slot(p_resource text, p_owner text, p_max_total integer, p_max_per_owner integer, p_ttl_seconds integer)
returns text language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform pg_advisory_xact_lock(hashtext('slot:' || p_resource));
  delete from public.job_slots where resource = p_resource and expires_at < now();
  if (select count(*) from public.job_slots where resource = p_resource and owner = p_owner) >= p_max_per_owner then
    return 'owner_busy';
  end if;
  if (select count(*) from public.job_slots where resource = p_resource) >= p_max_total then
    return 'busy';
  end if;
  insert into public.job_slots (resource, owner, expires_at)
  values (p_resource, p_owner, now() + make_interval(secs => p_ttl_seconds))
  returning slot_id into v;
  return v::text;
end $$;

create or replace function public.release_slot(p_resource text, p_slot uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.job_slots where resource = p_resource and slot_id = p_slot;
$$;

-- ---------- Chat ----------
-- Idempotent insert with a server sequence number. A repeated (session, client_message_id, role) returns the stored row.
create or replace function public.append_chat_message(
  p_user uuid, p_session uuid, p_client_message_id uuid, p_role text, p_content text,
  p_modes text[], p_status text, p_tokens integer)
returns public.chat_messages language plpgsql security definer set search_path = public as $$
declare m public.chat_messages; s public.chat_sessions;
begin
  select * into m from public.chat_messages
   where session_id = p_session and user_id = p_user and client_message_id = p_client_message_id and role = p_role;
  if found then return m; end if;
  begin
    update public.chat_sessions set last_seq = last_seq + 1, updated_at = now()
     where id = p_session and user_id = p_user returning * into s;
    if not found then raise exception 'session_not_found' using errcode = 'P0002'; end if;
    insert into public.chat_messages (session_id, user_id, seq, client_message_id, role, content, modes, status, tokens)
    values (p_session, p_user, s.last_seq, p_client_message_id, p_role, p_content, coalesce(p_modes, '{}'), p_status, p_tokens)
    returning * into m;
    return m;
  exception when unique_violation then
    select * into m from public.chat_messages
     where session_id = p_session and user_id = p_user and client_message_id = p_client_message_id and role = p_role;
    return m;
  end;
end $$;

-- Store the rolling summary. Only moves forward, so a slow summary job cannot overwrite a newer one.
create or replace function public.set_chat_summary(p_user uuid, p_session uuid, p_summary text, p_through_seq integer)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.chat_sessions set summary = p_summary, summary_through_seq = p_through_seq
   where id = p_session and user_id = p_user and summary_through_seq <= p_through_seq;
  return found;
end $$;

-- ---------- Evidence ----------
-- Insert one immutable event, update the day's points and queue topic matching. Replays return the original event.
create or replace function public.record_learning_event(
  p_user uuid, p_type text, p_course uuid, p_activity uuid, p_ref_key text,
  p_idempotency_key text, p_local_date date, p_occurred_at timestamptz, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ev uuid; pts integer := 0; prior integer;
begin
  insert into public.learning_events (user_id, type, course_id, activity_id, ref_key, idempotency_key, occurred_at, local_date, payload)
  values (p_user, p_type, p_course, p_activity, p_ref_key, p_idempotency_key, coalesce(p_occurred_at, now()), p_local_date, coalesce(p_payload, '{}'))
  on conflict (user_id, idempotency_key) do nothing
  returning id into ev;
  if ev is null then
    select id into ev from public.learning_events where user_id = p_user and idempotency_key = p_idempotency_key;
    return jsonb_build_object('event_id', ev, 'created', false, 'points', 0);
  end if;

  select count(*) into prior from public.learning_events
   where user_id = p_user and type = p_type and ref_key = p_ref_key and id <> ev
     and (p_type in ('reading_completed', 'coding_first_pass') or local_date = p_local_date);
  pts := case p_type
           when 'reading_completed' then case when prior = 0 then 1 else 0 end
           when 'coding_first_pass' then case when prior = 0 then 1 else 0 end
           when 'quiz_submitted'    then case when prior < 3 then 2 else 0 end
           when 'coding_submitted'  then case when prior < 3 then 2 else 0 end
         end;

  insert into public.daily_activity as d (user_id, local_date, points, breakdown)
  values (p_user, p_local_date, pts, jsonb_build_object(p_type, pts))
  on conflict (user_id, local_date) do update
    set points = d.points + excluded.points,
        breakdown = d.breakdown || jsonb_build_object(p_type, coalesce((d.breakdown->>p_type)::integer, 0) + pts);

  insert into public.topic_match_jobs (user_id, event_id) values (p_user, ev);
  return jsonb_build_object('event_id', ev, 'created', true, 'points', pts);
end $$;

-- ---------- Dashboard ----------
create or replace function public.create_subject_with_topics(p_user uuid, p_name text, p_topics text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; t text;
begin
  insert into public.subjects (user_id, name) values (p_user, btrim(p_name)) returning id into sid;
  foreach t in array coalesce(p_topics, '{}') loop
    if btrim(t) <> '' then
      insert into public.subject_topics (subject_id, user_id, name) values (sid, p_user, btrim(t))
      on conflict do nothing;
    end if;
  end loop;
  return sid;
end $$;

-- ---------- Courses ----------
create or replace function public.open_course_activity(p_user uuid, p_course uuid, p_activity uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.course_activities where id = p_activity and course_id = p_course and user_id = p_user;
  if not found then raise exception 'activity_not_found' using errcode = 'P0002'; end if;
  insert into public.course_progress as cp (course_id, user_id, status, current_activity_id, last_opened_at)
  values (p_course, p_user, 'in_progress', p_activity, now())
  on conflict (course_id) do update
    set current_activity_id = excluded.current_activity_id, last_opened_at = now(),
        status = case when cp.status = 'not_started' then 'in_progress' else cp.status end;
end $$;

-- Mark an activity complete (idempotent) and recompute progress in the same transaction.
create or replace function public.complete_course_activity(p_user uuid, p_activity uuid, p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid uuid; req_total integer; req_done integer; nxt uuid; st text;
begin
  select course_id into cid from public.course_activities where id = p_activity and user_id = p_user;
  if cid is null then raise exception 'activity_not_found' using errcode = 'P0002'; end if;

  insert into public.activity_completions (user_id, activity_id, attempt_id) values (p_user, p_activity, p_attempt)
  on conflict (user_id, activity_id) do nothing;

  select count(*) into req_total from public.course_activities where course_id = cid and required;
  select count(*) into req_done from public.course_activities a
   where a.course_id = cid and a.required
     and exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = a.id);
  select a.id into nxt from public.course_activities a
   where a.course_id = cid
     and not exists (select 1 from public.activity_completions c where c.user_id = p_user and c.activity_id = a.id)
   order by a.position limit 1;
  st := case when req_total > 0 and req_done = req_total then 'completed' else 'in_progress' end;

  insert into public.course_progress as cp (course_id, user_id, status, current_activity_id, last_opened_at)
  values (cid, p_user, st, nxt, now())
  on conflict (course_id) do update set status = excluded.status, current_activity_id = excluded.current_activity_id;

  return jsonb_build_object('course_id', cid, 'status', st, 'required_done', req_done,
                            'required_total', req_total, 'next_activity_id', nxt);
end $$;

-- ---------- Maintenance (daily job) ----------
create or replace function public.purge_expired() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a integer; b integer; c integer; d integer; e integer;
begin
  -- Every ephemeral row (active or replaced) holds answer keys, so it is deleted as soon as it expires.
  delete from public.ephemeral_sessions where expires_at < now();
  get diagnostics a = row_count;
  delete from public.job_slots where expires_at < now(); get diagnostics b = row_count;
  delete from public.sandbox_leases where expires_at < now();
  delete from public.usage_quotas where updated_at < now() - interval '60 days'; get diagnostics c = row_count;
  delete from public.jobs where status in ('done','failed','dead') and updated_at < now() - interval '30 days'; get diagnostics d = row_count;
  delete from public.topic_match_jobs where status in ('done','dead') and updated_at < now() - interval '30 days'; get diagnostics e = row_count;
  return jsonb_build_object('ephemeral', a, 'slots', b, 'quotas', c, 'jobs', d, 'topic_jobs', e);
end $$;

-- Called before the Auth user is deleted. Everything else is removed by ON DELETE CASCADE.
create or replace function public.purge_user_data(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.usage_quotas where owner = p_user::text;
  delete from public.job_slots where owner = p_user::text;
  insert into public.audit_log (actor, action, subject_hash)
  values ('system', 'account_deleted', encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'));
end $$;
