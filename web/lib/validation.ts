/** Auth input rules (PRD §5). One place, used by every auth form and tested once. */

export const OTP_LENGTH = 6;
export const OTP_MAX_ATTEMPTS = 5; // AUTH-F5, client-side UX guard only (A1)
export const RESEND_COOLDOWN_SECONDS = 60;
export const RESEND_MAX_PER_HOUR = 5; // client-side UX guard only (A1)
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const NAME_MIN = 1;
export const NAME_MAX = 50;
export const TERMS_VERSION = "2026-11-10"; // A6, sent as sign-up metadata

export type PasswordCheck = { id: string; label: string; ok: boolean };

export function passwordChecks(pw: string): PasswordCheck[] {
  return [
    {
      id: "length",
      label: `${PASSWORD_MIN} to ${PASSWORD_MAX} characters`,
      ok: pw.length >= PASSWORD_MIN && pw.length <= PASSWORD_MAX,
    },
    { id: "upper", label: "An uppercase letter", ok: /\p{Lu}/u.test(pw) },
    { id: "lower", label: "A lowercase letter", ok: /\p{Ll}/u.test(pw) },
    { id: "digit", label: "A number", ok: /\d/.test(pw) },
    { id: "special", label: "A special character", ok: /[^\p{L}\p{N}\s]|_/u.test(pw) },
  ];
}

export function isPasswordValid(pw: string): boolean {
  return passwordChecks(pw).every((c) => c.ok);
}

export const NAME_CHARS_MESSAGE = "Names can contain letters, spaces, hyphens and apostrophes.";
// AUTH-SU1: Unicode letters (and combining marks) in any script, single internal spaces, hyphens
// and apostrophes. Digits and other symbols are rejected.
const NAME_RE = /^[\p{L}\p{M}]+(?:[ '’-][\p{L}\p{M}]+)*$/u;

/** First and last name, 1 to 50 characters after trimming (AUTH-SU1). */
export function validateName(value: string, label = "name"): string | null {
  const v = value.trim();
  const count = [...v].length;
  if (count < NAME_MIN) return `Enter your ${label}.`;
  if (count > NAME_MAX) return `Use ${NAME_MAX} characters or fewer.`;
  if (!NAME_RE.test(v)) return NAME_CHARS_MESSAGE;
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(value: string): string | null {
  const v = value.trim();
  if (!v) return "Enter your email address.";
  if (v.length > 254 || !EMAIL_RE.test(v)) return "Enter a valid email address.";
  return null;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validateOtp(value: string): string | null {
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(value.trim())
    ? null
    : `Enter the ${OTP_LENGTH}-digit code.`;
}

export function validatePasswordMatch(pw: string, confirm: string): string | null {
  return pw === confirm ? null : "The passwords do not match.";
}
