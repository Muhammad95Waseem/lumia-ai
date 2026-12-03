# Agent 6 — Frontend: Chat, Sandbox, Quiz — delivery notes

**Delivered:** the Chatbox, the Coding Sandbox and the Quiz as Next.js pages and components, the three shared components that Agent 7 wraps (`CodeEditor`, `SandboxWorkspace`, `QuizPlayer`, props exactly as Contract 7.4), their stores and libraries, and the tests. One ZIP, `agent6_frontend_chat_sandbox_quiz.zip`; its paths are repository paths (everything under `web/`, plus this file).

Everything in the START_HERE scope is built: Chat (`/chat`, `/chat/[sessionId]`, history panel), Sandbox (`/sandbox`, `CodeEditor`, `SandboxWorkspace`) and Quiz (`/quiz`, `QuizPlayer`). The three shared components have the props of Contract 7.4 exactly.

**What was verified here:** all files type-check under the TD 6.6 flags (TypeScript 6.0.3, against hand-written stand-ins for Agent 5's modules and for React, Next, CodeMirror, Vitest and Testing Library); 186 tests in the 21 non-React test files pass with a small local runner (see “How to verify after assembly” under ASSUMPTION / UNVERIFIED); a mutation check showed the tests fail when the code is broken.

**What was NOT verified (no network, no Agent 5 files, no browser):** `npm run typecheck` with the pinned TypeScript 5.9.3 and the real files, `npm run lint`, `npx vitest run` with real Vitest and jsdom (the 7 React component test files were written and type-checked but never executed), `next build`, and every screen at 1440, 768 and 390 px in both themes. The commands are under Manual steps.

## Manifest
Every path delivered (150 files, including this one):
```
delivery/agent6/NOTES.md
web/app/(app)/chat/[sessionId]/error.tsx
web/app/(app)/chat/[sessionId]/loading.tsx
web/app/(app)/chat/[sessionId]/page.tsx
web/app/(app)/chat/error.tsx
web/app/(app)/chat/layout.module.css
web/app/(app)/chat/layout.tsx
web/app/(app)/chat/loading.tsx
web/app/(app)/chat/page.tsx
web/app/(app)/quiz/error.tsx
web/app/(app)/quiz/loading.tsx
web/app/(app)/quiz/page.tsx
web/app/(app)/sandbox/error.tsx
web/app/(app)/sandbox/loading.tsx
web/app/(app)/sandbox/page.tsx
web/components/chat/AssistantMessage.tsx
web/components/chat/ChatStage.module.css
web/components/chat/ChatStage.tsx
web/components/chat/ErrorPanel.module.css
web/components/chat/ErrorPanel.tsx
web/components/chat/FailedModePanel.module.css
web/components/chat/FailedModePanel.tsx
web/components/chat/HistoryItem.module.css
web/components/chat/HistoryItem.tsx
web/components/chat/HistoryPanel.module.css
web/components/chat/HistoryPanel.tsx
web/components/chat/LiveTurn.tsx
web/components/chat/Menu.module.css
web/components/chat/Menu.tsx
web/components/chat/MessageList.module.css
web/components/chat/MessageList.tsx
web/components/chat/Messages.module.css
web/components/chat/ModeToggles.module.css
web/components/chat/ModeToggles.tsx
web/components/chat/PromptInput.module.css
web/components/chat/PromptInput.tsx
web/components/chat/RememberDialog.module.css
web/components/chat/RememberDialog.tsx
web/components/chat/RenameDialog.tsx
web/components/chat/ResultCards.module.css
web/components/chat/ResultCards.tsx
web/components/chat/Spark.tsx
web/components/chat/UserMessage.tsx
web/components/chat/WelcomeScreen.module.css
web/components/chat/WelcomeScreen.tsx
web/components/quiz/Navigator.module.css
web/components/quiz/Navigator.tsx
web/components/quiz/ProgressCard.module.css
web/components/quiz/ProgressCard.tsx
web/components/quiz/QuestionView.module.css
web/components/quiz/QuestionView.tsx
web/components/quiz/QuizLoader.module.css
web/components/quiz/QuizLoader.tsx
web/components/quiz/QuizPlayer.module.css
web/components/quiz/QuizPlayer.tsx
web/components/quiz/QuizResultsView.module.css
web/components/quiz/QuizResultsView.tsx
web/components/quiz/QuizStandalone.module.css
web/components/quiz/QuizStandalone.tsx
web/components/quiz/ReviewDialogs.module.css
web/components/quiz/ReviewDialogs.tsx
web/components/sandbox/CodeEditor.module.css
web/components/sandbox/CodeEditor.tsx
web/components/sandbox/EditorPanel.module.css
web/components/sandbox/EditorPanel.tsx
web/components/sandbox/HintPanel.module.css
web/components/sandbox/HintPanel.tsx
web/components/sandbox/ReplacedBanner.module.css
web/components/sandbox/ReplacedBanner.tsx
web/components/sandbox/ResultsPanel.module.css
web/components/sandbox/ResultsPanel.tsx
web/components/sandbox/ReviewPanel.module.css
web/components/sandbox/ReviewPanel.tsx
web/components/sandbox/SandboxLoader.module.css
web/components/sandbox/SandboxLoader.tsx
web/components/sandbox/SandboxWorkspace.module.css
web/components/sandbox/SandboxWorkspace.tsx
web/components/sandbox/SolutionSection.tsx
web/components/sandbox/TaskPanel.module.css
web/components/sandbox/TaskPanel.tsx
web/components/sandbox/editorTheme.ts
web/lib/chat/cards.ts
web/lib/chat/controllers.ts
web/lib/chat/errors.ts
web/lib/chat/events.ts
web/lib/chat/generate.ts
web/lib/chat/guards.ts
web/lib/chat/history.ts
web/lib/chat/jobs.ts
web/lib/chat/merge.ts
web/lib/chat/messages.ts
web/lib/chat/modes.ts
web/lib/chat/prefill.ts
web/lib/chat/quota.ts
web/lib/chat/recover.ts
web/lib/chat/regenerate.ts
web/lib/chat/remember.ts
web/lib/chat/replace.ts
web/lib/chat/rows.ts
web/lib/chat/send.ts
web/lib/chat/timing.ts
web/lib/chat/turn.ts
web/lib/chat/types.ts
web/lib/chat/useCourseJob.ts
web/lib/chat/useLimits.ts
web/lib/chat/usePollJob.ts
web/lib/practice/active.ts
web/lib/practice/fence.ts
web/lib/practice/keyboard.ts
web/lib/practice/quizState.ts
web/lib/practice/results.ts
web/lib/practice/sandboxApi.ts
web/lib/practice/sandboxState.ts
web/lib/practice/storage.ts
web/lib/practice/types.ts
web/lib/practice/useActiveSession.ts
web/lib/practice/verdicts.ts
web/lib/stores/chat.ts
web/lib/stores/quiz.ts
web/lib/stores/sandbox.ts
web/tests/chat/ErrorPanel.test.tsx
web/tests/chat/ModeToggles.test.tsx
web/tests/chat/PromptInput.test.tsx
web/tests/chat/ResultCards.test.tsx
web/tests/chat/errors.test.ts
web/tests/chat/events.test.ts
web/tests/chat/helpers.ts
web/tests/chat/history.test.ts
web/tests/chat/jobs.test.ts
web/tests/chat/merge.test.ts
web/tests/chat/modes.test.ts
web/tests/chat/prefill.test.ts
web/tests/chat/quota.test.ts
web/tests/chat/recover.test.ts
web/tests/chat/remember.test.ts
web/tests/chat/replace.test.ts
web/tests/chat/retry.test.ts
web/tests/chat/stream.test.ts
web/tests/practice/CodeEditor.test.tsx
web/tests/practice/QuizPlayer.test.tsx
web/tests/practice/SandboxWorkspace.test.tsx
web/tests/practice/active.test.ts
web/tests/practice/editorStore.test.ts
web/tests/practice/helpers.ts
web/tests/practice/keyboard.test.ts
web/tests/practice/quizState.test.ts
web/tests/practice/results.test.ts
web/tests/practice/sandboxState.test.ts
web/tests/practice/storage.test.ts
web/tests/practice/verdicts.test.ts
```
The local stand-ins used to type-check and to run the tests (React, Next, CodeMirror, Vitest and Testing Library declarations) are **not** delivered.

## Acceptance checklist
Status words are PASS / PARTIAL / NOT DONE. **PASS (server-side)** means the requirement has no front-end behaviour in this package: the interface shows what the server returns. Evidence tags: **[run]** the test was executed here and passes; **[written]** a component test exists but has not been executed; **[design]** implemented, no automated test.

### START_HERE section 5 (acceptance items)
| # | Item | Status | Proof |
|---|---|---|---|
| 1 | CHAT-1…32, SBX-1…25, QZ-1…16 | see the tables below | |
| 2 | `CodeEditor`, `SandboxWorkspace`, `QuizPlayer` render with the Contract 7.4 props | PARTIAL | `tests/practice/CodeEditor.test.tsx`, `SandboxWorkspace.test.tsx`, `QuizPlayer.test.tsx` [written]; props type-checked against the contract text |
| 3 | Code + Quiz: both cards; one fails → the other shows and the failed one offers Retry | PASS | `tests/chat/ResultCards.test.tsx` [written]; `retry.test.ts`, `merge.test.ts` [run] |
| 4 | Limit hit shows `LimitNotice`; a Gemini failure keeps the prompt and offers Retry | PASS | `ErrorPanel.test.tsx` [written]; `stream.test.ts` "a failure keeps the prompt…" [run] |
| 5 | Screens match UX at 1440, 768, 390 px, both themes | PARTIAL | not rendered; CSS follows UX 12 tokens and the breakpoints of UX 6 |
| 6 | `typecheck`, `lint`, `vitest` pass | PARTIAL | typecheck clean against stand-ins; lint and real Vitest not run |

### Chat (PRD 6.3)
| ID | Status | Proof (front-end part) |
|---|---|---|
| CHAT-1 | PASS | `PromptInput.tsx`, `stores/chat.ts` (no truncation); `PromptInput.test.tsx` [written] |
| CHAT-2 | PASS | optimistic message + indicator + streaming: `send.ts`, `LiveTurn.tsx`; `stream.test.ts` [run]. Persisting before generation is server-side |
| CHAT-3 | PASS | `stopTurn` in `send.ts`; `stream.test.ts` [run], `ResultCards.test.tsx` "marks a stopped reply" [written] |
| CHAT-4 | PASS | one `client_message_id` per turn, Send disabled while live, rows matched by (id, role): `send.ts`, `merge.ts`; `retry.test.ts`, `merge.test.ts` [run] |
| CHAT-5 | PASS | `retryTurn`, prompt restored to the input: `retry.test.ts`, `stream.test.ts` [run] |
| CHAT-6 | PASS (server-side) | follow-ups continue the same conversation id (`ChatStage.tsx`); context is server-side |
| CHAT-7 | PARTIAL | generation survives leaving the chat and the badge appears (`stream.test.ts` [run]); the badge is in memory only and is lost on refresh |
| CHAT-8 | PASS (server-side) | AI behaviour; answers render through `MarkdownView` (`AssistantMessage.tsx`) |
| CHAT-9 | PARTIAL | offer button from `done.usage.offer` (`LiveTurn.tsx`, [written]); it does not survive a reload |
| CHAT-10 | PASS | `ModeToggles.tsx`, `PromptInput.tsx` chips and line, reset on New Chat and reopen; `modes.test.ts` [run], `ModeToggles.test.tsx` [written]. Tooltip + inline hint (the hint is always inline, which also serves touch) |
| CHAT-11 | PASS | `lib/chat/modes.ts`; property test over all click orders [run]. The clarifying question has two quick replies (assumption) |
| CHAT-12 | PARTIAL | cards with available / expired / replaced, auto-open of the task first, no auto-open for a course (`generate.ts`, `ResultCards.tsx`; `retry.test.ts` [run], `ResultCards.test.tsx` [written]). Staged progress is one line from the SSE `status` event; the sidebar waiting dot (NAV-9) is not wired |
| CHAT-13 | PARTIAL | "Ask about my code" is not possible (`SendMessageRequest` has no code field) |
| CHAT-14 | PASS (server-side) | quiz generation is server-side; the card shows the question count from the summary |
| CHAT-15 | PARTIAL | course card with stage and 3 s polling (`jobs.ts`, `ResultCards.tsx`; `jobs.test.ts` [run]); the badge on Course in the sidebar is not wired |
| CHAT-16 | PARTIAL | partial failure and per-mode Retry work (`FailedModePanel.tsx`, `regenerate.ts`; `retry.test.ts` [run]); "independent progress lines" are not possible with one SSE stream |
| CHAT-17 | PARTIAL | remaining quota within 20% and blocking at the limit (`quota.ts`; `quota.test.ts` [run]); charging is server-side |
| CHAT-18 | PASS | created on the first message, empty drafts never persisted, reads through RLS (`send.ts`, `app/(app)/chat/**`); `stream.test.ts` [run] |
| CHAT-19 | PASS | rename (1–120), delete with a confirmation that names the chat, search over titles and messages (`HistoryPanel.tsx`, `RenameDialog.tsx`, `history.ts`; `history.test.ts` [run]). Title generation is server-side. No UI test for the dialogs [design] |
| CHAT-20 | PASS | grouping, 30 per page, newest-first pages of 50 with "Load earlier messages": `history.ts`, `messages.ts`; `history.test.ts`, `merge.test.ts` [run]. Scroll position after loading earlier messages UNVERIFIED |
| CHAT-21 | PASS | `merge.ts` orders by `seq`; `merge.test.ts` [run] |
| CHAT-22 | PARTIAL | a closed stream is never shown as success; the stored answer or Retry is shown, and a generation running at load is waited for (`recover.ts`, `send.ts`, `ChatStage.tsx`; `recover.test.ts`, `stream.test.ts` [run]). Resuming the stream is not possible (no endpoint) |
| CHAT-23 | PARTIAL | "Your message may not have been saved. Retry" appears when a closed stream left no stored message; there is no general "Not saved" marker |
| CHAT-24…28 | PASS (server-side) | context, summaries, adaptation: server-side |
| CHAT-29 | PASS | view and reset: `RememberDialog.tsx`, `remember.ts`; `remember.test.ts` [run] |
| CHAT-30 | PASS (server-side) | the AI writes it; the Sandbox shows and dismisses `reflection_prompt` (SBX-24) |
| CHAT-31 | PASS | standard welcome screen (`WelcomeScreen.tsx`); the neutral default is server-side |
| CHAT-32 | PASS (server-side) | server-side |

### Sandbox (PRD 6.4)
| ID | Status | Proof |
|---|---|---|
| SBX-1…3 | PASS (server-side) | generation and validation are server-side; the language chip and starter code are shown (`EditorPanel.tsx`) |
| SBX-4 | PASS | three visible cases, hidden failures by category with no data, the notice: `ResultsPanel.tsx`, `verdicts.ts`; `verdicts.test.ts` [run], `SandboxWorkspace.test.tsx` [written] |
| SBX-5 | PASS (server-side) | consistency is server-side |
| SBX-6 | PASS | `canSubmit`, disabled Submit: `sandboxState.test.ts` [run], `SandboxWorkspace.test.tsx` [written] |
| SBX-7 | PASS | `submittedSource` snapshot: `sandboxState.test.ts` [run] |
| SBX-8 | PASS | review stream with its own progress, failure and **Retry review** that never re-runs code: `ReviewPanel.tsx`, `SandboxWorkspace.tsx`; `sandboxState.test.ts` [run], `SandboxWorkspace.test.tsx` [written] |
| SBX-9 | PASS | every verdict worded, busy and unavailable distinct: `verdicts.ts`, `ResultsPanel.tsx`; [run] + [written] |
| SBX-10 | PASS (server-side) | comparison is server-side |
| SBX-11 | PASS | counts, per-case status, runtime, trimmed messages: `verdicts.test.ts` [run] |
| SBX-12 | PASS | `key={task.id}` remount: `SandboxWorkspace.test.tsx` [written] |
| SBX-13 | PASS | the warning is shown before the generation is sent (the server replaces at once, see “Conflicts between documents” under ASSUMPTION / UNVERIFIED): `replace.ts`, `ChatStage.tsx`; `replace.test.ts`, `editorStore.test.ts` [run] |
| SBX-14 | PASS | `SandboxLoader.tsx` empty state with a button to the Chatbox [design] |
| SBX-15 | PASS | expired message from `expires_at`: `active.test.ts` [run]; TTL is server-side |
| SBX-16, 17, 19, 20 | PASS (server-side) | execution infrastructure (the 100 KB source cap is also enforced in the UI, `sandboxState.ts`) |
| SBX-18 | PASS | `sandbox_busy`, "unavailable" and `LimitNotice` states: `ResultsPanel.tsx`; `SandboxWorkspace.test.tsx` [written] |
| SBX-21 | PASS | four-level ladder: `HintPanel.tsx`; `sandboxState.test.ts` [run], `SandboxWorkspace.test.tsx` [written]. Hint texts from before a reload are not shown again |
| SBX-22 | PASS | `SolutionSection.tsx` with the confirmation before a first submission: [run] + [written] |
| SBX-23 | PASS (server-side) | recorded server-side |
| SBX-24 | PASS | reflection prompt, dismissible: `sandboxState.test.ts` [run] |
| SBX-25 | PASS | "Feedback refers to your submission #N": `sandboxState.test.ts` [run], `SandboxWorkspace.test.tsx` [written] |

### Quiz (PRD 6.5)
| ID | Status | Proof |
|---|---|---|
| QZ-1…3 | PASS (server-side) | generation and validation are server-side |
| QZ-4 | PASS | the client types hold no keys; explanations exist only in the result: `QuizResultsView.tsx`; `QuizPlayer.test.tsx` [written] |
| QZ-5 | PASS | navigator, Review & Submit, count, confirmation: `quizState.test.ts` [run], `QuizPlayer.test.tsx` [written] |
| QZ-6 | PARTIAL | check + border, keyboard, changeable (`QuestionView.tsx`; `keyboard.test.ts` [run]); selections survive navigation and a refresh in the same tab only (sessionStorage, SD6) |
| QZ-7 | PASS (server-side) | shuffling is server-side; the order received is shown |
| QZ-8 | PASS | Back/Next inside the card; the course-level Continue belongs to Agent 7 |
| QZ-9 | PASS | one `Idempotency-Key` per quiz, a double click sends one request, the attempt is final: `quizState.test.ts`, `editorStore.test.ts` [run], `QuizPlayer.test.tsx` [written] |
| QZ-10 | PASS | the body lists every question with null for unanswered; the percentage comes from the server: [run] |
| QZ-11 | PASS (server-side) | timing is server-side (`started_at` is sent back) |
| QZ-12 | PARTIAL | summary, per-topic bars, review with answers and explanations; the per-option misconception note is not in `QuizResultItem` |
| QZ-13 | PARTIAL | "Generate a quiz on weak areas" and "Review in Chat" (pre-filled, never sent); the other two recommendations need links the wire types do not give |
| QZ-14 | PASS | confirmation before a generation replaces an unfinished quiz: `replace.test.ts` [run] |
| QZ-15 | PASS (server-side) | server-side |
| QZ-16, QZ-17 | PARTIAL | restored in the same tab from sessionStorage and opens at the first unanswered question (`quizState.test.ts` [run]); not restored on another device |

### Not built (listed so nothing is hidden)
| Item | Status | Why |
|---|---|---|
| "Report a problem" / thumbs on AI content (AI-6) | NOT DONE | no endpoint in the given API |
| "Ask about my code" (CHAT-13) | NOT DONE | `SendMessageRequest` has no code field |
| Custom stdin for Run (SBX) | NOT DONE | `RunRequest` has no stdin field |
| Sidebar waiting dot (NAV-9) and Course badge (CHAT-15) | NOT DONE | the shell offers no API to set them |
| "Practice this topic", "Continue related course" (QZ-13) | NOT DONE | the wire types give no link targets |
| Chat-discussion exposure evidence (SD2) | NOT DONE | no event type exists |

## ASSUMPTION / UNVERIFIED
### How to verify after assembly
```
npm run typecheck && npm run lint
npx vitest run tests/chat tests/practice
```
The `.test.tsx` files start with `// @vitest-environment jsdom` and use `@testing-library/react` (`render`, `screen`, `fireEvent`, `waitFor`, `act`, `within`). They need `vi.mock` hoisting and the automatic JSX runtime, and they do not use jest-dom matchers or `user-event`. The tests under `tests/` must be inside Agent 5's Vitest `include` pattern.
The 186 passing tests here are the 21 non-React files, run with a local stand-in for Vitest (`describe`, `it`, `expect`, `vi.fn`) and an in-memory `sessionStorage`. The 7 component files (`ModeToggles`, `PromptInput`, `ResultCards`, `ErrorPanel`, `QuizPlayer`, `SandboxWorkspace`, `CodeEditor`) were type-checked only.

### Conflicts between documents, and the decision taken
- START_HERE 2.1 says a prompt with modes on calls `POST …/generate`. SD3 says it calls `POST …/messages` and the cards come in `done.resources`. **SD3 was followed** (it is binding and also makes `clarify` and `offer` possible); `generate` is used only for per-mode Retry and the offer button.
- Contract before TD: `api(path, init)` has no token argument; Markdown is `components/markdown/MarkdownView`, not `components/Markdown.tsx`.
- PRD wireframe labels before UX labels: W-12 "Generate a quiz on weak areas" and "Review in Chat"; history grouped Today / Yesterday / Previous 7 days / Older.
- SBX-13 and QZ-14 describe a Replace/Cancel after generation; the server replaces at once (Contract 5.5), so the confirmation is shown **before** the request is sent. Cancel means nothing is generated.
- TD 6.2 asks for no data fetching in effects. Four client hooks read data that needs the user's token (`useActiveSession`, `useLimits`, `useCourseJob`, the profile in `RememberDialog`); each carries a comment and a cleanup.

### Assumptions and unverified points
**Wire shapes**
- ASSUMPTION: `GenerateResponse.errors` entries are an open object; `mode`, `code`, `message` are read defensively. UNVERIFIED against Agent 3.
- ASSUMPTION: a Retry through `generate` uses a retry-specific `client_message_id` (kept while a request is open, dropped after a server answer); it may add a second user message to the thread. UNVERIFIED.
- ASSUMPTION: card title, language and question count come from `chat_resources.summary` when present; `message_id` is the only key relied on (SD3). The course job comes from `courses.job_id` and `generation_state`.
- ASSUMPTION: after a reload a failed mode is inferred (modes asked for minus cards present) only when at least one card exists.
- ASSUMPTION: `TaskView.statement_md` carries Requirements, Input and output and Example; the language chip is informational.
- UNVERIFIED: PostgREST accepts the quoted keyset filter in `.or()` (`history.ts`); the cursor is validated first.
- UNVERIFIED: `lib/db-types.ts` has `chat_sessions`, `chat_messages`, `chat_resources`, `chat_generations`, `courses` (`job_id`, `generation_state`) and `learning_profiles` with the columns used; rows are parsed at runtime.
- UNVERIFIED: what `GET /v1/quiz/active` and `/v1/task/active` return after a submission; the pages show the submit response and do not depend on it.

**Names taken from the contract**
- ASSUMPTION: UI kit files are `components/ui/<Name>.tsx`; `requireUser` is in `lib/session`; `formatLocal` in `lib/format`; `toast` in `lib/stores/ui`; `Segmented.onChange` receives a string; the kit has no Accent button.
- ASSUMPTION: Agent 5's icons take `className?: string`, which rejects the `string | undefined` of CSS Modules under `exactOptionalPropertyTypes`, so icons are wrapped in a styled `<span>`.
- ASSUMPTION: the shell gives `app/(app)/chat/layout.tsx` a parent with a definite height.

**Behaviour choices**
- Weak topic = 2 or more misses, or half or more of at least 2 questions missed (QZ-13 gives no number).
- History search shows the 30 most recent matches and does not paginate. Renaming accepts 1–120 characters.
- Clarifying question: two quick replies. Example prompts: the W-08 set, fill the input only.
- A course card shows its link when ready or unknown, the stage while queued or generating.
- Screen readers hear status changes ("Lumia is answering", "Reply complete"), not every token.
- Sandbox: Ctrl/Cmd+Enter runs and +Shift submits; Tab indents and Esc then Tab leaves the editor; course drafts are sent 1.5 s after the last keystroke and on unmount; font size 12–20 px through `--editor-font-size`; the solution opens without the confirmation after at least one submission.
- Quiz: the question heading is an h2; Enter means Next in the option group; the follow-up actions render above the results because the player props are fixed.
- Replaced elsewhere: the page loader sets `replaced` in the sandbox store (read-only editor) or makes the quiz `inert`, and shows a banner; a 404 makes the loader re-read the active session.

**Not verified**
- UNVERIFIED: the layout at 1440, 768 and 390 px in both themes; the dark progress card with the kit's `ProgressRing`; drawer focus handling below 1024 px (no focus trap); scroll position after "Load earlier messages"; the mobile order of toggles and input.
- UNVERIFIED: `CodeEditor` was written from the CodeMirror 6 API and checked only against hand-written declarations; `CodeEditor.test.tsx` polyfills `Range.getClientRects` for jsdom.

## Change requests
- Standalone quiz answers and task drafts are kept in `sessionStorage` only (SD6): lost on a new device. A server draft or `answers` on `QuizView` would fix QZ-6, QZ-16, QZ-17.
- No endpoint for "Report a problem" / thumbs; no code field on `SendMessageRequest` ("Ask about my code"); no stdin field on `RunRequest`: all omitted.
- No persisted "unseen" marker for the history badge; no shell API for the sidebar waiting dot (NAV-9) or the Course badge (CHAT-15).
- `QuizResultItem` has no misconception note (QZ-12); no links for "Practice this topic" and "Continue related course" (QZ-13).
- Chat-discussion exposure evidence has no event type (SD2): not implemented.
- Previous hint texts are not returned by `TaskView` after a reload.

## Needs from other agents
- **Agent 5 `package.json`:** `codemirror` 6.0.2, `@codemirror/lang-python` 6.2.1, `@codemirror/lang-cpp` 6.0.3, `@codemirror/lang-java` 6.0.2 (TD §3), plus `@codemirror/state`, `@codemirror/view`, `@codemirror/language`, `@codemirror/commands`, `@lezer/highlight` as explicit dependencies (imported directly), `lucide-react`, and for the tests `@testing-library/react` and `jsdom`.
- **Agent 5 modules:** `api`, `ApiError`, `newIdempotencyKey`, `streamSse`, `ROUTES`, `registerReset`/`resetAllStores`, `formatLocal`, `requireUser`, `toast`, the browser and server Supabase clients, the UI kit of Contract 7.2 and `MarkdownView`, a `Database` type that includes the chat tables.
- **Agent 3:** the SD3 keys in `done.usage` (`errors`, `clarify`, `offer`) and `summary.message_id` on each card.
- **Agent 7:** import `CodeEditor` (through `SandboxWorkspace`) and `QuizPlayer` as in Contract 7.4; link to `/chat?mode=<mode>&topic=<text>` through `buildChatPrefillHref` in `lib/chat/prefill.ts`.

## New configuration
None: no environment variables, migrations, settings or lockfiles (SD10). Dependencies that Agent 5 must list in `package.json` are under "Needs from other agents".

## Manual steps
1. Run `npm install` once and commit the lockfile (no agent ships one, SD10).
2. Make sure `package.json` has the dependencies listed under "Needs from other agents" (the CodeMirror packages, `lucide-react`, and for the tests `@testing-library/react` and `jsdom`), and that Agent 5's Vitest `include` covers `tests/chat/**` and `tests/practice/**`.
3. Run `npm run typecheck`, `npm run lint` and `npx vitest run tests/chat tests/practice`, and fix what real TypeScript 5.9.3 or real Vitest report that the stand-ins could not.
4. Look at `/chat`, `/sandbox` and `/quiz` in a browser at 1440, 768 and 390 px in both themes, with a task and a quiz generated from the Chatbox; check the editor, the dark progress card and the history drawer in particular.
5. Ask Agent 3 to confirm the SD3 keys (`done.usage.errors`, `clarify`, `offer`, `summary.message_id`) and the shape of `GenerateResponse.errors` entries.
