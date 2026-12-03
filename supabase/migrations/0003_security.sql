-- 0003_security.sql: row level security, grants and function privileges.
-- The browser never calls the data API for writes. FastAPI uses the service role.
-- RLS and grants exist so that a leaked publishable key or a user token can read only that user's own rows.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Start from nothing, then grant read access to the owner tables only.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

do $$
declare t text;
begin
  -- tables with a user_id column the owner may read
  foreach t in array array[
    'profiles','chat_sessions','chat_messages','chat_generations','chat_resources','learning_profiles',
    'courses','course_modules','course_activities','reading_contents','coding_task_defs','quiz_questions',
    'course_progress','activity_completions','activity_drafts','learning_events','assessment_attempts',
    'daily_activity','concept_states','radar_snapshots','tutor_insights','subjects','subject_topics',
    'topic_evidence','reminders']
  loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))',
                   t || '_owner_select', t);
  end loop;
end $$;

-- Server-only tables (no grant, no policy): ephemeral_sessions, jobs, topic_match_jobs, coding_task_secrets,
-- quiz_question_keys, usage_quotas, job_slots, sandbox_leases, audit_log.

-- Functions: nobody but the service role may call them.
revoke execute on all functions in schema public from public, anon, authenticated;
grant  execute on all functions in schema public to service_role;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
