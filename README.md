# Lumia AI

A free AI tutor for programming students: Chat, Sandbox (C++, Java, Python), Quiz, Courses, Dashboard and Analysis.
Next.js on Vercel (`web/`), FastAPI on Vercel (`api/`), Supabase (Auth, PostgreSQL, RLS), Gemini, Vercel Sandbox.

## Setup in ten commands

Needs Docker, the Supabase CLI 3.1.0, Node.js 22.12+, `uv` 0.13.7 and `psql`.

```bash
git clone <repository-url> lumia && cd lumia                                    # 1
supabase start                                                                   # 2  local stack (applies migrations and seed)
supabase db reset                                                                # 3  re-apply everything (checkpoint 1)
for f in supabase/tests/0*.sql supabase/tests/9000_tests.sql; do PGPASSWORD=postgres psql "postgresql://postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -q -f "$f"; done   # 4  SQL tests
cd api && uv lock && uv sync && cp .env.example .env                             # 5  edit .env with `supabase status` values and a dev Gemini key
uv run uvicorn app.main:app --reload                                             # 6  API on :8000 (second terminal)
cd web && npm install -g npm@11 && npm install && cp .env.example .env.local                              # 7  edit .env.local with the local URL and publishable key
npm run gen:api                                                                  # 8  regenerate web/lib/api-types.ts
npm run dev                                                                      # 9  web on :3000
open http://localhost:3000 and log in as ada@example.test / LumiaDev#2026        # 10 seeded development user (local only)
```

`api/uv.lock` and `web/package-lock.json` are already committed (generated with uv and npm 11). npm 10 crashes on this dependency tree, so use npm 11 (`npm install -g npm@11`).
Step 4 never loads `stub_supabase.sql`; that file is for a plain PostgreSQL database only.

### SQL tests on a plain PostgreSQL 16 (what CI does)

```bash
createdb lumia_test
psql -d lumia_test -v ON_ERROR_STOP=1 -q -f supabase/tests/stub_supabase.sql
for f in $(ls supabase/migrations/*.sql | LC_ALL=C sort); do psql -d lumia_test -v ON_ERROR_STOP=1 -q -f "$f"; done
psql -d lumia_test -v ON_ERROR_STOP=1 -q -f supabase/tests/0020_tenant_integrity_tests.sql
psql -d lumia_test -v ON_ERROR_STOP=1 -tA -f supabase/tests/9000_tests.sql      # last line: ALL DATABASE TESTS PASSED
```

## The four integration checkpoints

| # | Command | Also run by |
|---|---|---|
| 1 | `supabase db reset` applies every migration, then the SQL tests above pass | CI jobs `database` and `supabase-local` |
| 2 | `cd api && uv sync && ruff check . && mypy app && pytest` | CI job `api` |
| 3 | `cd web && npm ci && npm run gen:api && npm run typecheck && npm run lint && npm test` | CI job `web` (plus the type-drift check on `web/lib/api-types.ts`) |
| 4 | The twelve journeys of PRD section 10.2 | `npx playwright test` in CI when `web/playwright.config.ts` exists; the manual list is in `docs/RUNBOOK.md` |

## Folder tree

```
lumia/
├─ api/                                   FastAPI (Vercel project lumia-api)
│  ├─ pyproject.toml  vercel.json  .env.example  .python-version          [2]
│  ├─ app/
│  │  ├─ config.py errors.py auth.py limits.py gemini.py                  [2]
│  │  ├─ deps.py sse.py slots.py events.py jobs.py main.py                [2]
│  │  ├─ sandbox.py judge.py                                              [4]
│  │  ├─ schemas/  (given)      services/authored.py (given)
│  │  ├─ routers/   account.py dashboard.py internal.py                   [2]
│  │  │             chat.py courses.py insights.py                        [3]
│  │  │             quiz.py sandbox.py                                    [4]
│  │  ├─ services/  profile.py                                            [2]
│  │  │             chat.py courses.py analysis.py insights.py            [3]
│  │  │             practice.py                                           [4]
│  │  ├─ steps/     __init__.py topic_match.py maintenance.py             [2]
│  │  │             courses.py insights.py                                [3]
│  │  ├─ prompts/ + ai_schemas/  topic_match.py [2]  chat.py course.py insights.py [3]  quiz.py task.py [4]
│  └─ tests/        core/** [2]   services/** [3]   practice/** [4]   conftest.py [2]
├─ web/                                   Next.js (Vercel project lumia-web)
│  ├─ package.json tsconfig.json eslint.config.mjs next.config.ts vercel.json middleware.ts …   [5]
│  ├─ app/  layout.tsx page.tsx globals.css not-found.tsx error.tsx   [5]
│  │  ├─ (auth)/**  auth/**  (app)/layout.tsx                          [5]
│  │  └─ (app)/chat/** sandbox/** quiz/**                              [6]
│  │     (app)/courses/** dashboard/** analysis/**                     [7]
│  ├─ components/  ui/** shell/** markdown/** auth/**                  [5]
│  │               chat/** sandbox/** quiz/**                          [6]
│  │               courses/** dashboard/** analysis/**                 [7]
│  ├─ lib/  api.ts sse.ts session.ts format.ts routes.ts supabase/** stores/ui.ts stores/registry.ts   [5]
│  │        chat/** practice/** stores/chat.ts stores/sandbox.ts stores/quiz.ts   [6]
│  │        courses/** dashboard/** analysis/** stores/courses.ts      [7]
│  │        api-types.ts (given, regenerated by the human)
│  ├─ workflows/  topic-matching.ts [2]   course-generation.ts [3]
│  └─ styles/** public/** tests/**  (tests in the folder of the feature owner)
├─ sandbox/            build_snapshot.ts  harness.py  README.md          [4]
├─ supabase/           migrations/ tests/ seed.sql config.toml templates/  [1; templates [5]; extra migrations by 2, 3, 4]
├─ .github/workflows/  ci.yml backup.yml keepalive.yml [1]   snapshot.yml [4]
└─ docs/  README.md .gitignore   openapi.json (given)
```

The bracketed numbers are the agent that wrote each part. Files this README adds to the tree: `docs/RUNBOOK.md`, `docs/ARCHITECTURE_OVERVIEW.md`, `docs/DATABASE.md`, `delivery/` (each agent's notes).

## Documentation

- [`docs/RUNBOOK.md`](docs/RUNBOOK.md): deploy order, environment variables, key rotation, restore, quotas, gates IG-1 to IG-8
- [`docs/ARCHITECTURE_OVERVIEW.md`](docs/ARCHITECTURE_OVERVIEW.md): two-page orientation
- [`docs/DATABASE.md`](docs/DATABASE.md): tables, owners, policies, what the browser can read
- The Product Requirements, System Architecture and Technical Design documents are the authority; this repository implements them.
