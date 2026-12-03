-- 0010_core_topic_evidence.sql (Agent 2): the "Why?" panel columns on topic_evidence and browser read access to
-- topic_match_jobs for the "Updating" indicator (PRD DSH-T4, DSH-T5). Forward-only, additive, nullable.

alter table public.topic_evidence
  add column if not exists level          text        check (level in ('exposure', 'practice', 'demonstrated')),
  add column if not exists assessment_pct integer     check (assessment_pct between 0 and 100),
  add column if not exists title          text        check (char_length(title) <= 200),
  add column if not exists occurred_at    timestamptz;

-- The matching queue holds no secret (event id, status, attempt count, a short error code). The browser reads its
-- own rows so the interface can show "Updating" and clear it when the job finishes.
grant select on public.topic_match_jobs to authenticated;
drop policy if exists topic_match_jobs_owner_select on public.topic_match_jobs;
create policy topic_match_jobs_owner_select on public.topic_match_jobs
  for select to authenticated using (user_id = (select auth.uid()));

-- Live update without a manual refresh: publish the two tables the interface watches (RLS still applies).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.topic_match_jobs;
    alter publication supabase_realtime add table public.subject_topics;
  end if;
exception when duplicate_object then
  null;  -- already published
end $$;
