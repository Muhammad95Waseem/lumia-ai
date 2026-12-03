# Agent 5 (Frontend Foundation): delivery notes

Scope: `web/` foundation for Lumia AI (Next.js 16, React 19, Supabase auth, Zustand, plain CSS Modules), plus the two Supabase email templates. Decisions SD1 to SD12 from the GO reply were followed.

**Nothing was executed.** The build environment had no network, so `npm install` was refused. No typecheck, lint, test or build has run. Every "PASS" below means "implemented as specified and checked by reading", not "executed".
First command to run on a connected machine:

```
cd web && npm install && npm run typecheck && npm run lint && npm test && npm run build
```

## Manifest

Paths are relative to the repository root. Files in a directory are listed by name.

**supabase/templates/** `confirm_signup.html`, `recovery_otp.html`

**web/ (root)** `package.json`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc`, `.prettierignore`, `next.config.ts`, `vercel.json`, `.env.example`, `vitest.config.ts`, `vitest.setup.ts`, `playwright.config.ts`, `middleware.ts`

**web/styles/** `tokens.css`, `fonts.css`, `base.css`
**web/public/** `theme-init.js` (and an empty `fonts/` folder, see Manual steps)

**web/app/** `layout.tsx`, `page.tsx`, `globals.css`, `loading.tsx`, `error.tsx`, `global-error.tsx`, `not-found.tsx`, `system.module.css`
**web/app/(auth)/** `layout.tsx`, `loading.tsx`, `error.tsx`, `login/page.tsx`, `signup/page.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`, `confirm-email/page.tsx`
**web/app/auth/confirm/** `route.ts`
**web/app/(app)/** `layout.tsx`, `layout.module.css`, `loading.tsx`, `error.tsx`, `not-found.tsx`

**web/lib/** `api.ts`, `sse.ts`, `routes.ts`, `env.ts`, `format.ts`, `validation.ts`, `messages.ts`, `session.ts`, `recovery.ts`, `logout.ts`, `navigate.ts`, `db-types.ts` (placeholder)
**web/lib/supabase/** `browser.ts`, `server.ts`
**web/lib/stores/** `registry.ts`, `ui.ts`

**web/components/ui/** (27 components, one `.tsx` each, plus a `.module.css` where styled; `Input.module.css` is shared by TextInput, Textarea and Select) `Avatar`, `Badge`, `Button`, `Card`, `Checkbox`, `Chip`, `ConfirmDialog`, `EmptyState`, `ErrorState`, `Field`, `IconButton`, `LimitNotice`, `Modal`, `PageHeader`, `ProgressBar`, `ProgressRing`, `Segmented`, `Select`, `Skeleton`, `Spinner`, `Switch`, `Table`, `Tabs`, `TextInput`, `Textarea`, `Toaster`, `Tooltip`; helpers `cx.ts`, `icons.tsx` (33 contract icons); `README.md` (one example per component)
**web/components/markdown/** `MarkdownView.tsx`, `CodeBlock.tsx`, `sanitizeSchema.ts`, `MarkdownView.module.css`, `CodeBlock.module.css`
**web/components/auth/** `AuthShell`, `CheckEmail`, `ConfirmEmail`, `ForgotPasswordFlow`, `FormBanner`, `LoginForm`, `PasswordInput`, `ResendVerification`, `ResetPasswordForm`, `SignupForm` (each `.tsx`), `focus.ts`, `storage.ts`, `useCooldown.ts`, `Auth.module.css`, `AuthShell.module.css`
**web/components/shell/** `AccountMenu`, `BottomNav`, `DeleteAccountDialog`, `LumiaLogo`, `MobileHeader`, `ProfileModal`, `SessionExpiredModal`, `Sidebar`, `SkipLink`, `ThemeToggle`, `TimezoneSync` (each `.tsx`), `nav.ts`, and the matching `.module.css` files

**web/tests/ui/** one test per UI-kit component (27), plus `icons`, `MarkdownView`, `AccountMenu`, `shell-nav` (Sidebar and BottomNav)
**web/tests/auth/** `validation`, `routes`, `messages`, `format`, `api`, `sse`, `stores`, `recovery`, `logout`, `confirm-route` (`.ts`); `LoginForm`, `SignupForm`, `ForgotPasswordFlow`, `ResetPasswordForm`, `ConfirmEmail`, `DeleteAccountDialog`, `SessionExpiredModal`, `TimezoneSync` (`.tsx`)
**web/e2e/** `auth.spec.ts`, `security.spec.ts`, `responsive.spec.ts`

No lockfile is shipped (SD10).

## Acceptance checklist

Status key: PASS = implemented and checked by reading; PARTIAL = part missing or not measurable here; NOT DONE = not delivered. Nothing has been executed (see top).

| Area | Status | Note |
|---|---|---|
| Project setup, strict TS, ESLint, Prettier, Vitest, Playwright, vercel.json, `.env.example` | PASS | Script names match CI: `lint`, `typecheck`, `test`, `format:check`, `build`, `test:e2e`. |
| Middleware: session refresh, protected-route redirect with `next`, no-store, per-request CSP nonce | PASS | Next 16 prefers `proxy.ts`; `middleware.ts` kept because the contract names it (see Change requests). |
| Design tokens, light and dark, manual theme toggle, no flash (static `theme-init.js` with nonce) | PASS | |
| Fonts self-hosted | NOT DONE | The `.woff2` files are not in `public/fonts` (no network). CSS falls back to system fonts. See Manual steps. |
| UI kit: every Contract §7.2 component, 33 icons, README, test per component | PASS | Optional props added: `Button.fullWidth`, `ProgressBar.tone`, `Modal.initialFocusRef`, `Modal.dismissible`. |
| MarkdownView: sanitised, hostile-input tests, Copy button on code | PASS | Client component with `memo`. KaTeX CSS and fonts add weight. |
| Libraries with Contract §7.1 signatures (`api`, `streamSse`, `ApiError`, `formatLocal`, stores, validation) | PASS | `streamSse` emits a synthetic `internal_error` if the stream closes with no `done`/`error`. |
| Auth: sign up, verify, login, forgot, reset, resend; PRD §5 rules | PASS | Unicode names, password policy and live checklist, 6-digit OTP, 60 s cooldown, generic login error, no enumeration, return-to allow-list, `TERMS_VERSION` sent. |
| Scanner-safe email confirmation (AUTH-S12) | PASS | GET never verifies; token travels in the URL fragment; button POSTs; POST checks Origin. |
| Rate limits (five wrong OTPs, five resends per hour) | PARTIAL | Client-side UX guards only. The real limit must be enforced by Supabase (A1). |
| CAPTCHA (AUTH-S5) | NOT DONE | Needs a third-party script, which the CSP and the no-extra-library rule forbid. |
| App shell: desktop 88 px sidebar, tablet 72 px rail with expand, mobile bottom bar | PASS | Labels Chatbox, Sandbox, Quiz, Dashboard, Analysis, Course. |
| Account menu, Profile modal, Logout, Delete account (reauth, type DELETE, honest failure messages) | PASS | See Change requests for the PRD 6.2 wording conflict. |
| Session-expired modal (non-dismissible, returns to the same route) | PASS | |
| Timezone sync | PASS | |
| Logout works offline | PARTIAL | Local session is cleared (NAV-L3). Server-side revocation is not retried later. |
| NAV-9 unread/progress dots | PARTIAL | Not wired to data. |
| Reset-page cleanup (A3) | PARTIAL | Best effort; a closed tab mid-flow leaves the recovery session until it expires. |
| Email templates | PASS | Present for `supabase start`; needs Agent 1's config entries (Needs from other agents). |
| Tests under `tests/ui`, `tests/auth`, `e2e` | PASS (written) / UNVERIFIED (run) | |
| `npm install`, typecheck, lint, unit tests, build, e2e | UNVERIFIED | Not run. Commands at the top. |
| Bundle-size budget | PARTIAL | Cannot be measured without a build. |
| `format:check` | UNVERIFIED | Runs `prettier --check .`; files were hand-written and may need `npm run format` once. |

## ASSUMPTION / UNVERIFIED

- Dependency versions in `package.json` were chosen from web searches, not an install. `lucide-react` 1.17.0 conflicted between sources; the icon names `ChartColumn`, `TriangleAlert` and `ListChecks` are unverified and are the first thing to check if `typecheck` fails.
- `jsdom` and `@testing-library/dom` were added to devDependencies; the TD version table does not list them.
- `workflow` is in dependencies as listed by the TD table; this foundation does not use it.
- `lib/api-types.ts` is not in this workspace. `DeleteAccountDialog` and `TimezoneSync` import `components["schemas"]["DeleteAccountRequest" | "ProfileUpdate"]`, so `typecheck` fails until Agent 1's generated file exists (`npm run gen:api`).
- `requireUser` assumes `profiles` has `first_name`, `last_name`, `timezone`; it falls back to auth metadata.
- The confirm flow assumes the Supabase signup email links to `{{ .SiteURL }}/auth/confirm?...`.
- Playwright specs assume no Supabase cookie means signed out and that `npm run build` used the `.env.example` values.
- CSP deviation from TD §9.10: `style-src-attr 'unsafe-inline'` added (KaTeX and inline width styles need it).
- `server-only` was not used on server modules.
- The Tooltip on a disabled button is not keyboard-reachable. The Course/Code/Quiz toggle that uses it needs a focusable wrapper (noted in the UI README).
- Contract §7.2 lists 33 icons, not 34 as other text says; 33 are delivered.
- `.openapi.json` (written by `gen:api`) needs a `.gitignore` entry; that file is Agent 1's.

## Change requests

1. **PRD 6.2 says the account menu has exactly Logout and Delete Account.** The menu also has Profile and Theme. Needed to show profile data and give a manual theme choice. Decision wanted from the PRD owner; removing them is a two-line change in `AccountMenu.tsx`.
2. **Next 16 `proxy.ts` vs the contract's `middleware.ts`.** Kept `middleware.ts`. Rename if the team moves to the new convention.
3. **CSP `style-src-attr 'unsafe-inline'`** (above). Update TD §9.10 or ask for a different approach.
4. **Contract icon count** (33 vs 34). Fix the text.
5. **SD10 vs CI.** CI runs `npm ci`, which needs a lockfile. Someone must run `npm install` once and commit `package-lock.json`.

## Needs from other agents

- **Agent 1 (database/Supabase):** `config.toml` entries for the two templates: `[auth.email.template.confirmation]` with `content_path = "./templates/confirm_signup.html"`, and `[auth.email.template.recovery]` with `./templates/recovery_otp.html`; OTP expiry 600 s; correct `site_url`; `/auth/confirm` and `/reset-password` in the redirect allow-list. The profile trigger must read `first_name`, `last_name` and `terms_version` from sign-up metadata. `.gitignore` entry for `web/.openapi.json`.
- **Agent 1 / API owner:** generated `web/lib/api-types.ts` with `ProfileUpdate` and `DeleteAccountRequest`; `DELETE /v1/account` accepting `{confirmation:"DELETE"}` and `PATCH /v1/profile {timezone}`; the real `lib/db-types.ts` (`npm run gen:db`).
- **Whoever owns static pages:** `/terms` and `/privacy` (the sign-up checkbox links to them).
- **Feature agents:** quiz and draft `sessionStorage` keys are cleared by logout wholesale; use the `registerReset` pattern for any new Zustand store. Wire NAV-9 dots if wanted.

## New configuration

- Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL` (see `.env.example`). No server secrets.
- `vercel.json` sets static security headers (X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy). The CSP comes from middleware.
- npm scripts: `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:e2e`, `format`, `format:check`, `gen:api`, `gen:db`.
- Node `>=22.12 <23`.
- Browser storage keys: `lumia-theme` (localStorage); sessionStorage for resend cooldown, recovery marker and one timezone attempt per zone.

## Manual steps

1. `cd web && npm install`, commit the resulting `package-lock.json`, then `npm run format`.
2. Run `npm run typecheck && npm run lint && npm test`. Fix any version or icon-name mismatch (see ASSUMPTION).
3. **Fonts:** add eight WOFF2 Latin subsets to `web/public/fonts/` with these exact names: `Outfit-300`, `Outfit-500`, `Outfit-600`, `Inter-400`, `Inter-500`, `Inter-600`, `JetBrainsMono-400`, `JetBrainsMono-500`. Add the three SIL OFL licence texts beside them.
4. `npm run build` with the `.env.example` values, then `npx playwright install chromium` and `npm run test:e2e`. Record the bundle sizes against the budget.
5. In the Supabase dashboard (hosted project): Site URL and redirect allow-list as above, email OTP length 6 and expiry 600 s, email confirmations on, password minimum 8, rate limits for sign-in, OTP and email, and the two templates pasted from `supabase/templates/`.
6. Apply Agent 1's `config.toml` changes before the first `supabase start` so the templates are used locally.
