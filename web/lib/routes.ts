export const ROUTES = {
  chat: "/chat",
  sandbox: "/sandbox",
  quiz: "/quiz",
  courses: "/courses",
  dashboard: "/dashboard",
  analysis: "/analysis",
  login: "/login",
} as const;

/** Extra auth routes used by Agent 5 only. */
export const AUTH_ROUTES = {
  signup: "/signup",
  login: "/login",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  confirm: "/auth/confirm",
} as const;

/** Return-to allow-list (A7): the app areas. Anything else falls back to Chat. */
const RETURN_PREFIXES = [
  ROUTES.chat,
  ROUTES.sandbox,
  ROUTES.quiz,
  ROUTES.courses,
  ROUTES.dashboard,
  ROUTES.analysis,
];

/**
 * Accepts only a same-origin path that starts with a single "/" and sits under an allowed area.
 * Rejects "//host", "/\\host", absolute URLs, control characters and unknown paths.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value) return ROUTES.chat;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\"))
    return ROUTES.chat;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return ROUTES.chat;
  const path = value.split(/[?#]/, 1)[0] ?? "";
  const ok = RETURN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
  return ok ? value : ROUTES.chat;
}
