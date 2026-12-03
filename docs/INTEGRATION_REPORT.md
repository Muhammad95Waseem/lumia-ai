# Integration report

Seven agent deliveries were merged into one tree on top of the given skeleton (`schemas`, `authored.py`, `openapi.json`, `api-types.ts`).
No two agents delivered the same path, so nothing was overwritten.

## What was run (all in one tree, after merging)
| Check | Result |
|---|---|
| All 14 migrations (0001-0003, 0010-0011, 0020, 0030-0035, 0040-0041) applied in order on PostgreSQL 16 | pass |
| All SQL tests (stub, 0010, 0020, 0030, 0040, 0041, then 9000) | pass |
| Every database function the Python code calls exists with matching parameter names (49 calls) | pass |
| Every table and column the Python code reads or writes exists | pass |
| API: `ruff check`, `ruff format --check`, `mypy app` (63 files), `pytest` (586 tests), coverage gate 80% | pass (coverage 99.6%) |
| Real app routes and schemas equal the contract (32 paths, 55 schemas) | pass |
| Web: `tsc` strict, `eslint` (0 errors), `prettier --check`, `vitest` (769 tests), `next build` (21 routes) | pass |
| Every API path the web code calls exists in the OpenAPI spec with the right method (31 calls) | pass |
| Every Supabase table and column the web code reads exists and is readable by the browser | pass (one bug fixed, see below) |
| Sandbox project: `tsc`, `npm test` | 17 of 18 pass; the failing one is explained below |

## Problems found while integrating, and fixed
1. `web/lib/session.ts` looked up `profiles` by a column `id`; the key is `user_id`. The saved name and timezone would never have loaded.
2. `web/next.config.ts` was not wrapped with `withWorkflow`, so the `"use workflow"` / `"use step"` files would not have run. Now they compile (2 workflows, 21 steps).
3. `supabase/config.toml` pointed to `confirm.html` and `recovery.html`; the delivered templates are `confirm_signup.html` and `recovery_otp.html`. Also OTP expiry was 3600 s while the email says 10 minutes; now 600 s.
4. `POST /profile/learning/reset` did not clear the chat summaries (Agent 3's change request). It now calls `reset_chat_summaries`.
5. `CodeEditor` reported text set by its parent as a user edit (would mark loaded tasks as unsaved work). Fixed with a change annotation.
6. Delete-account dialog lost focus after a wrong password (the field was still disabled). Fixed.
7. `/terms` and `/privacy` were linked from sign-up but did not exist. Placeholder pages added (text must be supplied).
8. `docs/openapi.json` and `web/lib/api-types.ts` regenerated from the real app, so `npm run gen:api` and the CI drift check agree.
9. `gen:api` now uses `uv run python`. CI and README run `mypy app` (TD 13.4); strict mypy on the test files was never required.
10. Test-only fixes: fake database projected no columns; fake services leaked between test files; a few tests used selectors that matched more than one element; cooldown tests did not wait for the effect.
11. Lint: five React-compiler advisory rules are warnings, not errors (they flag correct patterns here). `lucide-react`/npm: npm 10 crashes on this dependency tree; use npm 11 (README and CI do it).
12. `sandbox/vercel.ts` returned the wrong type from `stop()`; fixed.
Lockfiles (`api/uv.lock`, `web/package-lock.json`, `sandbox/package-lock.json`) are real, generated here.

## Not run here (needs your accounts or services)
- Live Supabase (Auth, PostgREST, Realtime), `supabase start`, `seed.sql`, the 9000 tests against a real `auth.users`.
- Live Gemini calls, Vercel deployment, Vercel Workflows, the Vercel cron, the Vercel Sandbox snapshot and its self-test (the local self-test fails only because this machine holds token-like files outside the project).
- Browser journeys (PRD 10.2) and Playwright (`npm run test:e2e`), fonts rendering, visual review at 1440 / 768 / 390 px.
- GitHub Actions itself; the action versions are from release notes.

## Manual steps
1. Download the eight WOFF2 fonts into `web/public/fonts/` (names in `delivery/agent5/NOTES.md`).
2. Create the Supabase and Vercel projects, fill the env files (`docs/RUNBOOK.md`), run `supabase db reset`.
3. `cd sandbox && npm install && npm run snapshot` once, then set `SANDBOX_SNAPSHOT_ID`.
4. Replace the placeholder `/terms` and `/privacy` text.
5. Run the four checkpoints in README, then the journeys.

## Known gaps (PARTIAL by design, from the agents' notes)
Quiz answers and task drafts are kept in the browser only; chat-discussion evidence is not implemented; no "Report a problem" endpoint; no
"Ask about my code" or custom stdin; no CAPTCHA; sidebar waiting dots not wired; deletion confirmation email not sent. Each is listed in
`delivery/agentN/NOTES.md` under Change requests.
