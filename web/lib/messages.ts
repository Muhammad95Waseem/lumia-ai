/** User-facing auth and account copy (PRD §5 wording). No internal details, no account enumeration. */

export const MSG = {
  loginFailed: "Incorrect email or password.",
  rateLimited: "Too many attempts. Wait a few minutes and try again.",
  emailNotAuthorized: "This email address is not authorized to receive messages from Lumia AI.",
  linkExpired: "That link has expired or was already used. Send a new one.",
  codeInvalid: "Incorrect or expired code.",
  codeExpired: "That code has expired or was already used. Send a new code.",
  codeAttemptsExceeded: "Too many incorrect codes. Send a new code.",
  deliveryDelay: "Delivery can take a few minutes. Check your spam folder too.",
  network: "Could not reach Lumia AI. Check your connection and try again.",
  generic: "Something went wrong. Try again.",
  forgotSent: "If an account exists for this email, we’ve sent a code.",
  sendFailed:
    "We could not send the email. Delivery can take a few minutes, so check your spam folder, then try again.",
  weakPassword:
    "That password is too weak or has appeared in a data breach. Choose a different one.",
  verifyFirst: "Please verify your email first.",
  unverified: "Please verify your email to continue.",
  linkSent: "We sent a new link. Delivery can take a few minutes, so check your spam folder too.",
  codeSent: "We sent a new code. Only the most recent code works.",
  signupSent: "Check your email to confirm your account.",
  verified: "Your email is confirmed. Log in to continue.",
  passwordChanged: "Password updated. Please log in.",
  sessionExpired: "Your session has ended. Log in again.",
  recoveryExpired: "This reset session has expired. Start again.",
  resetLostResponse: "If you are unsure the change worked, try logging in with your new password.",
  samePassword: "Choose a password you have not used before.",
  deleteConfirm: "Type DELETE to confirm.",
  deleteFailed: "We could not delete your account. It has not been deleted. Try again.",
  deleteUnconfirmed:
    "We could not confirm the deletion because the connection was lost. Log in again to check, then try again if your account still exists.",
  deleted: "Your account has been deleted.",
  reauthFailed: "Incorrect password.",
  profileSaved: "Profile saved.",
} as const;

type AuthLikeError =
  | { status?: number | undefined; code?: string | undefined; message?: string | undefined }
  | null
  | undefined;

/** Maps a Supabase auth error to AUTH-S10 copy without leaking provider text. */
export function authErrorMessage(err: AuthLikeError, fallback: string = MSG.generic): string {
  if (!err) return fallback;
  const code = (err.code ?? "").toLowerCase();
  const text = (err.message ?? "").toLowerCase();
  if (err.status === 429 || code.includes("rate_limit") || text.includes("rate limit")) {
    return MSG.rateLimited;
  }
  if (text.includes("not authorized") || code === "email_address_not_authorized") {
    return MSG.emailNotAuthorized;
  }
  if (
    code === "otp_expired" ||
    text.includes("expired") ||
    text.includes("invalid or has expired")
  ) {
    return MSG.codeExpired;
  }
  if (code === "same_password") return MSG.samePassword;
  if (code === "weak_password") return MSG.weakPassword;
  if (err.status === 0 || text.includes("failed to fetch") || text.includes("network")) {
    return MSG.network;
  }
  return fallback;
}
