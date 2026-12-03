-- 0020_tenant_integrity.sql: forward fix of the baseline (TD 3.4 "a child row can never point at another user's parent").
-- 0001_schema.sql declares five single-column foreign keys whose parent is user-owned. Each one let a row of user A
-- reference a row of user B. They are replaced by composite keys (id, user_id). No column is renamed, dropped or retyped.
-- Proof: supabase/tests/0020_tenant_integrity_tests.sql fails on the baseline and passes after this file.
-- Safe on populated data: rows written through the API already satisfy the composite keys.

-- assessment_attempts already has unique (id, user_id); chat_messages already has unique (id, user_id).
-- jobs does not, so it gets one (user_id is nullable there; a job without an owner cannot be linked to a course).
alter table public.jobs
  add constraint jobs_id_user_unique unique (id, user_id);

-- activity_completions.attempt_id -> the attempt must belong to the same user
alter table public.activity_completions drop constraint if exists activity_completions_attempt_id_fkey;
alter table public.activity_completions
  add constraint activity_completions_attempt_owner_fkey
  foreign key (attempt_id, user_id) references public.assessment_attempts (id, user_id)
  on delete set null (attempt_id);

-- chat_generations: both message references must belong to the generation's user
alter table public.chat_generations drop constraint if exists chat_generations_user_message_id_fkey;
alter table public.chat_generations drop constraint if exists chat_generations_assistant_message_id_fkey;
alter table public.chat_generations
  add constraint chat_generations_user_message_owner_fkey
  foreign key (user_message_id, user_id) references public.chat_messages (id, user_id)
  on delete cascade;
alter table public.chat_generations
  add constraint chat_generations_assistant_message_owner_fkey
  foreign key (assistant_message_id, user_id) references public.chat_messages (id, user_id)
  on delete set null (assistant_message_id);

-- topic_match_jobs.event_id -> the event must belong to the same user
alter table public.topic_match_jobs drop constraint if exists topic_match_jobs_event_id_fkey;
alter table public.topic_match_jobs
  add constraint topic_match_jobs_event_owner_fkey
  foreign key (event_id, user_id) references public.learning_events (id, user_id)
  on delete cascade;

-- courses.job_id -> the generation job must belong to the course owner
alter table public.courses drop constraint if exists courses_job_id_fkey;
alter table public.courses
  add constraint courses_job_owner_fkey
  foreign key (job_id, user_id) references public.jobs (id, user_id)
  on delete set null (job_id);
