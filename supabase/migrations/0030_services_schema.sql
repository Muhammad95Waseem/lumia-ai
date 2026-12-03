-- 0030_services_schema.sql (Agent 3): columns and one server-only table for chat, courses and analysis.
-- Forward-only. The baseline files 0001-0003 are not edited; every change here is additive.

-- ---------- courses: generation progress and the derived percentage ----------
alter table public.courses
  add column topic_key          text,
  add column level_key          text,
  add column source_session_id  uuid,
  add column modules_total      smallint not null default 0 check (modules_total >= 0),
  add column modules_ready      smallint not null default 0 check (modules_ready >= 0),
  add column percent_complete   smallint not null default 0 check (percent_complete between 0 and 100),
  add column error_code         text;

-- A deleted chat keeps its courses (PRD 6.3.10): the link is cleared, never the course.
alter table public.courses
  add constraint courses_source_session_fk
  foreign key (source_session_id, user_id) references public.chat_sessions (id, user_id)
  on delete set null (source_session_id);

create index courses_user_topic on public.courses (user_id, topic_key, level_key);

-- ---------- course content ----------
-- Every activity row exists from the outline on (required counts are fixed, CRS-5); its content arrives later.
alter table public.course_activities
  add column content_state text not null default 'pending' check (content_state in ('pending', 'ready'));

alter table public.quiz_questions
  add column topic      text,
  add column qtype      text check (qtype in ('recall', 'conceptual', 'application')),
  add column difficulty text check (difficulty in ('beginner', 'intermediate', 'advanced'));

alter table public.coding_task_defs
  add column difficulty text check (difficulty in ('beginner', 'intermediate', 'advanced'));

-- ---------- chat resources: idempotent generation and a title the browser can read ----------
alter table public.chat_resources
  add column title             text not null default '',
  add column client_message_id uuid;

-- One card per (chat, request, kind): a double-clicked Retry cannot create a second resource (CHAT-16).
create unique index chat_resources_request
  on public.chat_resources (session_id, client_message_id, kind) where client_message_id is not null;
create index chat_resources_ref on public.chat_resources (ref_id) where ref_id is not null;

-- ---------- outline cache (server only, not user-owned) ----------
create table public.course_outline_cache (
  topic_key  text        not null,
  level_key  text        not null,
  outline    jsonb       not null,
  created_at timestamptz not null default now(),
  primary key (topic_key, level_key)
);
alter table public.course_outline_cache enable row level security;
revoke all on public.course_outline_cache from anon, authenticated;   -- new tables get Supabase default grants
grant all on public.course_outline_cache to service_role;

-- ---------- keep result cards honest when a temporary task or quiz is replaced or purged ----------
create or replace function public.sync_chat_resource_state() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.chat_resources set state = 'expired'
     where ref_id = old.id and kind in ('task', 'quiz') and state = 'available';
    return old;
  end if;
  if new.status in ('replaced', 'expired') and new.status is distinct from old.status then
    update public.chat_resources set state = new.status
     where ref_id = new.id and kind in ('task', 'quiz') and state = 'available';
  end if;
  return new;
end $$;

create trigger trg_ephemeral_resource_state
  after update of status or delete on public.ephemeral_sessions
  for each row execute function public.sync_chat_resource_state();

revoke execute on function public.sync_chat_resource_state() from public, anon, authenticated;
grant execute on function public.sync_chat_resource_state() to service_role;
