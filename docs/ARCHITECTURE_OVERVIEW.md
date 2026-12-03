# Architecture overview

A two-page orientation for a new developer. The authority is the Product Requirements (what), the System Architecture (why) and the Technical Design (how); the shared contract fixes names and paths. This page only tells you where things are.

## What it is

Lumia AI is a free AI tutor for programming students. A student chats with a tutor, asks it to generate a coding task, a quiz or a whole course, writes and runs C++, Java or Python against tests, takes quizzes, follows courses, tracks subjects and reminders on a dashboard, and sees analysis of their progress. It is sized for four to five accounts, one or two active at a time, on free tiers only.

## The parts

```
 Browser ──pages──▶ lumia-web (Next.js, Vercel)      reads its own rows ──▶ Supabase (RLS)
    │                    │ Workflow steps (HTTPS + secret)
    └──Bearer token─────▶ lumia-api (FastAPI, Vercel) ──secret key──▶ Supabase PostgreSQL
                              ├──▶ Gemini (the only AI)
                              └──▶ Vercel Sandbox (runs student code, no network)
 GitHub Actions: CI, daily backup, keep-alive, weekly sandbox snapshot
```

| Part | Folder | Does |
|---|---|---|
| Front end | `web/` | Pages, UI kit, Markdown renderer, Supabase reads of the user's own rows. Holds only public values. Also hosts the Vercel Workflows (`web/workflows/`) |
| API | `api/` | The only trusted application server: validation, authorisation, usage limits, Gemini and sandbox orchestration, judging, streaming, daily maintenance |
| Database and Auth | `supabase/` | PostgreSQL schema, functions, RLS, tests; Auth for sign-up, verification and recovery |
| Code execution | `sandbox/` | Snapshot build and harness. The sandbox receives a program and test inputs and returns raw output. Expected outputs and verdicts stay in the API |
| Delivery | `.github/workflows/`, `docs/` | CI, backups, keep-alive, this documentation |

## How a request flows

1. The browser signs in with Supabase Auth (email confirmation required) and holds a session in HttpOnly cookies.
2. For reading, the browser selects its own rows from Supabase; row-level security returns only rows where `user_id = auth.uid()`. It cannot write anything.
3. For every write or AI action it calls `lumia-api` with `Authorization: Bearer <access token>`. The API verifies the token against the project's public keys, takes `user_id` from it (never from the client), charges an allowance in PostgreSQL, does the work and writes through SQL functions, each one a single transaction.
4. Streaming answers use server-sent events: `status`, `token`, then exactly one `done` or `error`.
5. Long work (course generation, topic matching) is a Vercel Workflow that calls short idempotent API steps; the `jobs` table lets the page show progress.
6. Once a day Vercel Cron calls the API to clean expired data, count usage and refresh insights.

## Rules that shape the code

- **The browser is never the authority.** Scores, verdicts, completion and progress are computed on the server from recorded data; the AI may explain but never decides a number.
- **Secrets stay server-side.** Answer keys, hidden tests and reference solutions live in server-only tables or in an ephemeral session payload and are never returned to a client, logged, or put in a prompt.
- **One owner per row.** Every user-owned table has `user_id`; children use composite keys `(parent_id, user_id)` so a row cannot belong to another user's parent.
- **Evidence is immutable.** `learning_events` is the source of truth; daily activity, topic evidence, concept states and the radar are derived and can be rebuilt.
- **Temporary versus permanent.** Standalone quizzes and tasks live in `ephemeral_sessions` for 24 hours; courses and evidence stay until the user deletes them.
- **Free is not unlimited.** Every AI and sandbox activity has a per-user allowance and a global limit, counted in PostgreSQL before work starts and refunded on failure. Limits are configuration.
- **One AI provider, no fallback.** Failures surface as a retryable "AI is busy".
- **Forward-only migrations**, one numbered range per agent (`docs/RUNBOOK.md` section 5).

## Where to look

| You want | Go to |
|---|---|
| Table, owner, who may read or write it | `docs/DATABASE.md` |
| Endpoint shapes | `docs/openapi.json` and `api/app/schemas/` (given); `web/lib/api-types.ts` is generated from them |
| Deploy, secrets, rotation, restore, quotas, gates | `docs/RUNBOOK.md` |
| Folder ownership and interfaces between modules | the shared contract (`01_SHARED_CONTRACT.md` in the delivery package) |
| What CI checks | `.github/workflows/ci.yml` |

## Environments

Local: `next dev`, a local API server, the local Supabase stack with seed data. Preview: one Vercel preview per pull request against the development Supabase project and development keys. Production: the production Supabase project and keys. Two Supabase projects (`lumia-dev`, `lumia-prod`) fit the free plan.
