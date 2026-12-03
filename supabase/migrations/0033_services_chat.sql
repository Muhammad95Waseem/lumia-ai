-- 0033_services_chat.sql (Agent 3): atomic chat generation state, idempotent result cards and chat deletion.
-- Baseline functions used as they are: append_chat_message (idempotent insert with seq), set_chat_summary.

-- ---------- one generation row per user message (CHAT-4, CHAT-22) ----------
-- Returns {state: started | in_progress | done, generation_id, assistant_message_id}.
-- A failed generation, or a "running" one older than p_stale_seconds (a function that died), is started again
-- on the same row, so a Retry reuses the same message (CHAT-5) and a double click cannot run twice.
create or replace function public.start_chat_generation(p_user uuid, p_session uuid, p_user_message uuid, p_stale_seconds integer default 300)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.chat_generations; gid uuid;
begin
  perform 1 from public.chat_messages where id = p_user_message and session_id = p_session and user_id = p_user and role = 'user';
  if not found then raise exception 'message_not_found' using errcode = 'P0001'; end if;

  insert into public.chat_generations (session_id, user_id, user_message_id)
  values (p_session, p_user, p_user_message)
  on conflict (user_message_id) do nothing returning id into gid;
  if gid is not null then
    return jsonb_build_object('state', 'started', 'generation_id', gid, 'assistant_message_id', null);
  end if;

  select * into g from public.chat_generations where user_message_id = p_user_message and user_id = p_user for update;
  if g.assistant_message_id is not null or g.status = 'done' then
    return jsonb_build_object('state', 'done', 'generation_id', g.id, 'assistant_message_id', g.assistant_message_id);
  end if;
  if g.status = 'running' and g.started_at > now() - make_interval(secs => p_stale_seconds) then
    return jsonb_build_object('state', 'in_progress', 'generation_id', g.id, 'assistant_message_id', null);
  end if;
  update public.chat_generations
     set status = 'running', error_code = null, finished_at = null, started_at = now(),
         stages = jsonb_set(stages, '{attempt}', to_jsonb(coalesce((stages->>'attempt')::integer, 1) + 1))
   where id = g.id;
  return jsonb_build_object('state', 'started', 'generation_id', g.id, 'assistant_message_id', null);
end $$;

-- ---------- result cards: claim before generating, so a repeated request creates one resource (CHAT-16) ----------
-- Returns {state: claimed | done | in_progress, id, ...}. 'done' carries the stored card fields.
create or replace function public.claim_chat_resource(p_user uuid, p_session uuid, p_cmid uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chat_resources;
begin
  perform 1 from public.chat_sessions where id = p_session and user_id = p_user;
  if not found then raise exception 'session_not_found' using errcode = 'P0001'; end if;

  insert into public.chat_resources (session_id, user_id, kind, client_message_id)
  values (p_session, p_user, p_kind, p_cmid)
  on conflict (session_id, client_message_id, kind) where client_message_id is not null do nothing
  returning * into r;
  if found then return jsonb_build_object('state', 'claimed', 'id', r.id); end if;

  select * into r from public.chat_resources
   where session_id = p_session and user_id = p_user and client_message_id = p_cmid and kind = p_kind;
  if r.ref_id is not null then
    return jsonb_build_object('state', 'done', 'id', r.id, 'kind', r.kind, 'ref_id', r.ref_id, 'title', r.title,
                              'summary', r.summary, 'resource_state', r.state);
  end if;
  if r.created_at > now() - interval '10 minutes' then
    return jsonb_build_object('state', 'in_progress', 'id', r.id);
  end if;
  update public.chat_resources set created_at = now() where id = r.id;      -- a crashed request left it: take it over
  return jsonb_build_object('state', 'claimed', 'id', r.id);
end $$;

create or replace function public.release_chat_resource(p_user uuid, p_resource uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.chat_resources where id = p_resource and user_id = p_user and ref_id is null;
$$;

-- ---------- finish: the assistant message, its cards and the generation status in one transaction ----------
-- p_status: complete | stopped | failed. Only complete and stopped text is stored; a failed generation keeps
-- the user message and can be retried. p_resources: [{id, ref_id, title, summary}] for cards claimed above.
create or replace function public.finish_chat_generation(
  p_user uuid, p_session uuid, p_user_message uuid, p_content text, p_status text, p_tokens integer,
  p_modes text[], p_resources jsonb, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare um public.chat_messages; am public.chat_messages; r jsonb; gstatus text; gid uuid;
begin
  select * into um from public.chat_messages
   where id = p_user_message and session_id = p_session and user_id = p_user and role = 'user';
  if not found then raise exception 'message_not_found' using errcode = 'P0001'; end if;

  if p_status in ('complete', 'stopped') and btrim(coalesce(p_content, '')) <> '' then
    select * into am from public.append_chat_message(
      p_user, p_session, um.client_message_id, 'assistant', p_content, coalesce(p_modes, '{}'), p_status, coalesce(p_tokens, 0));
    -- A retried card request (CHAT-16) finishes the same answer again: keep the text true to the cards that now exist.
    if p_status = 'complete' and am.content is distinct from p_content then
      update public.chat_messages set content = p_content, status = 'complete' where id = am.id returning * into am;
    end if;
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_resources, '[]'::jsonb)) loop
    update public.chat_resources
       set ref_id = (r->>'ref_id')::uuid, title = left(coalesce(r->>'title', ''), 200),
           summary = coalesce(r->'summary', '{}'::jsonb)
                     || case when am.id is null then '{}'::jsonb else jsonb_build_object('message_id', am.id) end
     where id = (r->>'id')::uuid and session_id = p_session and user_id = p_user;
  end loop;

  gstatus := case when am.id is null then 'failed' when p_status = 'stopped' then 'stopped' else 'done' end;
  insert into public.chat_generations (session_id, user_id, user_message_id, assistant_message_id, status, error_code, finished_at)
  values (p_session, p_user, p_user_message, am.id, gstatus, case when gstatus = 'failed' then left(p_error, 60) end, now())
  on conflict (user_message_id) do update
    set assistant_message_id = excluded.assistant_message_id, status = excluded.status,
        error_code = excluded.error_code, finished_at = excluded.finished_at
  returning id into gid;

  return jsonb_build_object('generation_id', gid, 'status', gstatus, 'assistant_message_id', am.id, 'seq', am.seq);
end $$;

-- ---------- delete a chat (PRD 6.3.10) ----------
-- Removes messages, generations, cards and summary (cascade) and the temporary tasks and quizzes created from the
-- chat. Courses created from it are kept: courses.source_session_id is set to null by its foreign key.
create or replace function public.delete_chat_session(p_user uuid, p_session uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from public.ephemeral_sessions
   where user_id = p_user
     and (id in (select ref_id from public.chat_resources
                  where session_id = p_session and user_id = p_user and kind in ('task', 'quiz') and ref_id is not null)
          or payload->>'source_session_id' = p_session::text);
  delete from public.chat_sessions where id = p_session and user_id = p_user;
  return found;
end $$;

-- ---------- "Reset what Lumia remembers" (PRD CHAT-29) ----------
-- Clears the rolling summaries of the user's chats; the messages are kept. The learning profile itself belongs to the
-- profile service: the endpoint that resets both calls this function (see Change requests in NOTES.md).
create or replace function public.reset_chat_summaries(p_user uuid)
returns integer language sql security definer set search_path = public as $$
  with u as (
    update public.chat_sessions set summary = '', summary_through_seq = 0
     where user_id = p_user and (summary <> '' or summary_through_seq <> 0) returning 1)
  select count(*)::integer from u;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'reset_chat_summaries(uuid)',
    'start_chat_generation(uuid,uuid,uuid,integer)',
    'claim_chat_resource(uuid,uuid,uuid,text)',
    'release_chat_resource(uuid,uuid)',
    'finish_chat_generation(uuid,uuid,uuid,text,text,integer,text[],jsonb,text)',
    'delete_chat_session(uuid,uuid)']
  loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
