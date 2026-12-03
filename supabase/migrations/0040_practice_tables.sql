-- 0040_practice_tables.sql (Agent 4): server-only state of the Sandbox that no baseline table can hold.
--   code_submissions  the immutable snapshot of each submission and its stored result (PRD SBX-7, EPH-6)
--   task_state        hints used, solution viewed, submission count, first pass (PRD SBX-21..23)
-- Both belong either to a standalone task session (deleted with it by purge_expired, EPH-4) or to a course
-- coding activity (deleted with the course, BR-8). Server only: RLS on, no grant, no policy (TD 3.5).

create table public.task_state (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  session_id      uuid references public.ephemeral_sessions(id) on delete cascade,
  activity_id     uuid,
  hint_level      smallint not null default 0 check (hint_level between 0 and 4),
  solution_viewed boolean not null default false,
  submissions     integer not null default 0 check (submissions >= 0),
  first_passed    boolean not null default false,
  updated_at      timestamptz not null default now(),
  check ((session_id is null) <> (activity_id is null)),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade
);
create unique index task_state_session  on public.task_state (session_id) where session_id is not null;
create unique index task_state_activity on public.task_state (user_id, activity_id) where activity_id is not null;

create table public.code_submissions (
  id              uuid primary key,                       -- the same id as the assessment_attempts row
  user_id         uuid not null references auth.users(id) on delete cascade,
  session_id      uuid references public.ephemeral_sessions(id) on delete cascade,
  activity_id     uuid,
  number          integer not null check (number >= 1),   -- submission number within the task
  language        text not null check (language in ('python','cpp','java')),
  source          text not null check (char_length(source) <= 100000),
  source_hash     text not null,
  idempotency_key text not null,
  request_hash    text not null,                          -- hash of task, language and source: a replay must match it
  hint_level      smallint not null default 0 check (hint_level between 0 and 4),
  solution_viewed boolean not null default false,
  result          jsonb not null,                         -- the SubmitResult returned to the client (no secrets in it)
  created_at      timestamptz not null default now(),
  check ((session_id is null) <> (activity_id is null)),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade,
  unique (user_id, idempotency_key)
);
create unique index code_submissions_session_number  on public.code_submissions (session_id, number) where session_id is not null;
create unique index code_submissions_activity_number on public.code_submissions (user_id, activity_id, number) where activity_id is not null;

alter table public.task_state enable row level security;
alter table public.code_submissions enable row level security;
revoke all on table public.task_state, public.code_submissions from public, anon, authenticated;
grant all on table public.task_state, public.code_submissions to service_role;
