-- 0001_schema.sql: tables, constraints and indexes
-- Conventions: uuid primary keys, timestamptz in UTC, user_id on every user-owned table,
-- composite foreign keys (id, user_id) so a child row can never belong to another user.

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- Identity ----------
create table public.profiles (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  first_name        text not null check (char_length(first_name) between 1 and 60),
  last_name         text not null check (char_length(last_name)  between 1 and 60),
  timezone          text not null default 'UTC' check (timezone ~ '^[A-Za-z0-9_+/-]{1,64}$'),
  terms_version     text not null,
  terms_accepted_at timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- ---------- Chat ----------
create table public.chat_sessions (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  title               text not null default 'New chat' check (char_length(title) between 1 and 120),
  summary             text not null default '' check (char_length(summary) <= 8000),
  summary_through_seq integer not null default 0,
  last_seq            integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (id, user_id)
);
create index chat_sessions_user_recent on public.chat_sessions (user_id, updated_at desc);

create table public.chat_messages (
  id                uuid primary key default gen_random_uuid(),
  session_id        uuid not null,
  user_id           uuid not null,
  seq               integer not null,
  client_message_id uuid not null,
  role              text not null check (role in ('user','assistant')),
  content           text not null check (role <> 'user' or char_length(content) <= 4000),
  modes             text[] not null default '{}' check (modes <@ array['code','quiz','course']),
  status            text not null default 'complete' check (status in ('complete','stopped','failed')),
  tokens            integer not null default 0 check (tokens >= 0),
  created_at        timestamptz not null default now(),
  foreign key (session_id, user_id) references public.chat_sessions (id, user_id) on delete cascade,
  unique (session_id, seq),
  unique (session_id, client_message_id, role),
  unique (id, user_id)
);

create table public.chat_generations (
  id                   uuid primary key default gen_random_uuid(),
  session_id           uuid not null,
  user_id              uuid not null,
  user_message_id      uuid not null unique references public.chat_messages(id) on delete cascade,
  assistant_message_id uuid references public.chat_messages(id) on delete set null,
  status               text not null default 'running' check (status in ('running','done','failed','stopped')),
  stages               jsonb not null default '{}'::jsonb,
  error_code           text,
  started_at           timestamptz not null default now(),
  finished_at          timestamptz,
  foreign key (session_id, user_id) references public.chat_sessions (id, user_id) on delete cascade
);
create index chat_generations_running on public.chat_generations (status) where status = 'running';

create table public.chat_resources (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null,
  user_id     uuid not null,
  kind        text not null check (kind in ('task','quiz','course')),
  ref_id      uuid,                        -- course id or ephemeral session id; no content is stored here
  summary     jsonb not null default '{}'::jsonb,
  state       text not null default 'available' check (state in ('available','expired','replaced')),
  created_at  timestamptz not null default now(),
  foreign key (session_id, user_id) references public.chat_sessions (id, user_id) on delete cascade
);
create index chat_resources_session on public.chat_resources (session_id);

create table public.learning_profiles (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  style_prefs     jsonb not null default '{}'::jsonb,
  goals           jsonb not null default '[]'::jsonb,
  subject_levels  jsonb not null default '{}'::jsonb,
  struggle_topics jsonb not null default '[]'::jsonb,
  updated_at      timestamptz not null default now()
);

-- ---------- Standalone (ephemeral) quiz and task sessions: server only ----------
create table public.ephemeral_sessions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  kind             text not null check (kind in ('quiz','task')),
  status           text not null default 'active' check (status in ('active','replaced','expired')),
  version          integer not null default 1,
  payload          jsonb not null,          -- contains answer keys and hidden tests: never client-readable
  expires_at       timestamptz not null,
  last_activity_at timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
create unique index ephemeral_one_active on public.ephemeral_sessions (user_id, kind) where status = 'active';
create index ephemeral_expiry on public.ephemeral_sessions (expires_at);

-- ---------- Background work ----------
create table public.jobs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('course_generation','tutor_insight')),
  status      text not null default 'queued' check (status in ('queued','running','done','failed','dead')),
  attempts    integer not null default 0,
  run_after   timestamptz not null default now(),
  lease_until timestamptz,
  input       jsonb not null default '{}'::jsonb,
  progress    jsonb not null default '{}'::jsonb,
  error_code  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index jobs_pending on public.jobs (status, run_after);
create index jobs_user on public.jobs (user_id, created_at desc);

-- ---------- Courses ----------
create table public.courses (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  title            text not null check (char_length(title) between 1 and 200),
  description      text not null default '',
  objectives       text[] not null default '{}',
  generation_state text not null default 'queued' check (generation_state in ('queued','generating','ready','failed')),
  job_id           uuid references public.jobs(id) on delete set null,
  required_count   integer not null default 0 check (required_count >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (id, user_id)
);
create index courses_user_recent on public.courses (user_id, created_at desc);

create table public.course_modules (
  id        uuid primary key default gen_random_uuid(),
  course_id uuid not null,
  user_id   uuid not null,
  position  integer not null check (position >= 1),
  title     text not null,
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade,
  unique (course_id, position),
  unique (id, user_id)
);

create table public.course_activities (
  id        uuid primary key default gen_random_uuid(),
  course_id uuid not null,
  user_id   uuid not null,
  module_id uuid not null,
  position  integer not null check (position >= 1),   -- order across the whole course
  type      text not null check (type in ('reading','coding','quiz')),
  title     text not null,
  required  boolean not null default true,
  config    jsonb not null default '{}'::jsonb,       -- for example {"pass_threshold": 70}
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade,
  foreign key (module_id, user_id) references public.course_modules (id, user_id) on delete cascade,
  unique (course_id, position),
  unique (id, user_id)
);
create index course_activities_module on public.course_activities (module_id, position);

create table public.reading_contents (
  activity_id uuid primary key,
  user_id     uuid not null,
  content     text not null,
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade
);

create table public.coding_task_defs (
  activity_id   uuid primary key,
  user_id       uuid not null,
  language      text not null check (language in ('python','cpp','java')),
  statement     text not null,
  starter_code  text not null default '',
  visible_tests jsonb not null check (jsonb_typeof(visible_tests) = 'array' and jsonb_array_length(visible_tests) = 3),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade
);

create table public.coding_task_secrets (   -- server only
  activity_id        uuid primary key references public.course_activities(id) on delete cascade,
  hidden_tests       jsonb not null,
  reference_solution text not null
);

create table public.quiz_questions (
  id          uuid primary key default gen_random_uuid(),
  activity_id uuid not null,
  user_id     uuid not null,
  position    integer not null check (position >= 1),
  question    text not null,
  options     jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade,
  unique (activity_id, position)
);

create table public.quiz_question_keys (   -- server only
  question_id    uuid primary key references public.quiz_questions(id) on delete cascade,
  correct_option smallint not null check (correct_option between 0 and 3),
  explanation    text not null default ''
);

create table public.assessment_attempts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  source          text not null check (source in ('standalone','course')),
  kind            text not null check (kind in ('quiz','coding')),
  activity_id     uuid,
  idempotency_key text not null,
  total           integer not null default 0,
  correct         integer not null default 0,
  score           numeric(5,2) not null default 0 check (score between 0 and 100),
  started_at      timestamptz,
  submitted_at    timestamptz not null default now(),
  active_seconds  integer,
  per_topic       jsonb not null default '{}'::jsonb,
  per_type        jsonb not null default '{}'::jsonb,
  responses       jsonb,                   -- per-question responses, course quizzes only
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete set null (activity_id),
  unique (user_id, idempotency_key),
  unique (id, user_id)
);
create index assessment_attempts_user on public.assessment_attempts (user_id, submitted_at desc);

create table public.course_progress (
  course_id           uuid primary key,
  user_id             uuid not null,
  status              text not null default 'not_started' check (status in ('not_started','in_progress','completed')),
  current_activity_id uuid,
  last_opened_at      timestamptz,
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade,
  foreign key (current_activity_id, user_id) references public.course_activities (id, user_id) on delete set null (current_activity_id)
);

create table public.activity_completions (
  user_id      uuid not null,
  activity_id  uuid not null,
  attempt_id   uuid,
  completed_at timestamptz not null default now(),
  primary key (user_id, activity_id),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade,
  foreign key (attempt_id)          references public.assessment_attempts (id) on delete set null
);

create table public.activity_drafts (
  user_id     uuid not null,
  activity_id uuid not null,
  content     text not null check (char_length(content) <= 100000),
  updated_at  timestamptz not null default now(),
  primary key (user_id, activity_id),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete cascade
);

-- ---------- Evidence and analytics ----------
create table public.learning_events (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  type            text not null check (type in ('reading_completed','quiz_submitted','coding_submitted','coding_first_pass')),
  course_id       uuid,
  activity_id     uuid,
  ref_key         text not null,            -- the reading, quiz or task the event is about (for daily caps)
  idempotency_key text not null,
  occurred_at     timestamptz not null default now(),
  local_date      date not null,
  payload         jsonb not null default '{}'::jsonb,
  foreign key (course_id, user_id)   references public.courses (id, user_id)           on delete set null (course_id),
  foreign key (activity_id, user_id) references public.course_activities (id, user_id) on delete set null (activity_id),
  unique (user_id, idempotency_key),
  unique (id, user_id)
);
create index learning_events_day on public.learning_events (user_id, local_date);

create table public.daily_activity (
  user_id    uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  points     integer not null default 0 check (points >= 0),
  level      smallint generated always as (
               case when points = 0 then 0 when points <= 2 then 1 when points <= 5 then 2
                    when points <= 9 then 3 else 4 end) stored,
  breakdown  jsonb not null default '{}'::jsonb,
  primary key (user_id, local_date)
);

create table public.concept_states (
  user_id       uuid not null references auth.users(id) on delete cascade,
  language      text not null check (language in ('python','cpp','java')),
  concept       text not null,
  state         text not null check (state in ('unseen','attempted','demonstrated','mastered')),
  success_stats jsonb not null default '{}'::jsonb,
  updated_at    timestamptz not null default now(),
  primary key (user_id, language, concept)
);

create table public.radar_snapshots (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  taken_at            timestamptz not null default now(),
  methodology_version integer not null,
  scores              jsonb not null,
  evidence_counts     jsonb not null
);
create index radar_snapshots_user on public.radar_snapshots (user_id, taken_at desc);

create table public.tutor_insights (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  local_date   date not null,
  text         text not null,
  action       text,
  evidence_ref jsonb,
  feedback     text check (feedback in ('helpful','not_helpful')),
  created_at   timestamptz not null default now(),
  unique (user_id, local_date)
);

-- ---------- Dashboard ----------
create table public.subjects (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index subjects_name_unique on public.subjects (user_id, lower(btrim(name)));

create table public.subject_topics (
  id         uuid primary key default gen_random_uuid(),
  subject_id uuid not null,
  user_id    uuid not null,
  name       text not null check (char_length(btrim(name)) between 1 and 100),
  status     text not null default 'not_started' check (status in ('not_started','learning','understood')),
  updated_at timestamptz not null default now(),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete cascade,
  unique (id, user_id)
);
create unique index subject_topics_name_unique on public.subject_topics (subject_id, lower(btrim(name)));

create table public.topic_evidence (
  id         uuid primary key default gen_random_uuid(),
  topic_id   uuid not null,
  user_id    uuid not null,
  event_id   uuid not null,
  weight     numeric(6,3) not null check (weight >= 0),
  confidence numeric(4,3) not null check (confidence between 0 and 1),
  basis      text not null default '',
  foreign key (topic_id, user_id) references public.subject_topics (id, user_id) on delete cascade,
  foreign key (event_id, user_id) references public.learning_events (id, user_id) on delete cascade,
  unique (topic_id, event_id)
);

create table public.topic_match_jobs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  event_id   uuid not null unique references public.learning_events(id) on delete cascade,
  status     text not null default 'queued' check (status in ('queued','running','done','failed','dead')),
  attempts   integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);
create index topic_match_pending on public.topic_match_jobs (status, updated_at);

create table public.reminders (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  type          text not null check (type in ('assignment','quiz','exam')),
  title         text not null check (char_length(btrim(title)) between 1 and 120),
  assigned_date date not null,
  deadline      date not null,
  subject_id    uuid,
  completed     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (deadline >= assigned_date),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete set null (subject_id)
);
create index reminders_deadline on public.reminders (user_id, deadline);

-- ---------- Operations: usage limits, concurrency slots, audit ----------
create table public.usage_quotas (
  owner      text    not null,              -- 'global' or a user id
  window_key text    not null,              -- 'd:2026-11-09', 'w:2026-W46', 'm:2026-11-09T14:05', 'p:2026-11-09' (Pacific day)
  activity   text    not null,
  used       integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (owner, window_key, activity)
);

create table public.job_slots (
  resource   text        not null,          -- 'sandbox', 'gemini', 'course_generation'
  slot_id    uuid        not null default gen_random_uuid(),
  owner      text        not null,
  expires_at timestamptz not null,
  primary key (resource, slot_id)
);
create index job_slots_expiry on public.job_slots (resource, expires_at);

create table public.sandbox_leases (   -- one live sandbox per user, reused for up to 180 seconds
  user_id      uuid primary key references auth.users(id) on delete cascade,
  sandbox_name text not null,
  expires_at   timestamptz not null
);

create table public.audit_log (
  id           bigint generated always as identity primary key,
  actor        text not null,
  action       text not null,
  subject_hash text,
  at           timestamptz not null default now()
);

-- ---------- updated_at triggers ----------
create trigger trg_profiles_updated   before update on public.profiles        for each row execute function public.set_updated_at();
create trigger trg_sessions_updated   before update on public.chat_sessions   for each row execute function public.set_updated_at();
create trigger trg_courses_updated    before update on public.courses         for each row execute function public.set_updated_at();
create trigger trg_jobs_updated       before update on public.jobs            for each row execute function public.set_updated_at();
create trigger trg_subjects_updated   before update on public.subjects       for each row execute function public.set_updated_at();
create trigger trg_topics_updated     before update on public.subject_topics  for each row execute function public.set_updated_at();
create trigger trg_reminders_updated  before update on public.reminders       for each row execute function public.set_updated_at();
