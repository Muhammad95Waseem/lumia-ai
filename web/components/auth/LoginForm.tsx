"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { ResendVerification } from "@/components/auth/ResendVerification";
import { focusFirstInvalid } from "@/components/auth/focus";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { TextInput } from "@/components/ui/TextInput";
import { authErrorMessage, MSG } from "@/lib/messages";
import { safeReturnTo } from "@/lib/routes";
import { createClient } from "@/lib/supabase/browser";
import { normalizeEmail, validateEmail } from "@/lib/validation";
import styles from "./Auth.module.css";

export type LoginNotice = "verified" | "expired" | "reset" | "link";

const NOTICES: Record<LoginNotice, { kind: "success" | "info" | "error"; text: string }> = {
  verified: { kind: "success", text: MSG.verified },
  expired: { kind: "info", text: "Your session expired. Log in again to continue." },
  reset: { kind: "success", text: MSG.passwordChanged },
  link: { kind: "error", text: MSG.linkExpired },
};

export function LoginForm({
  next,
  notice,
}: {
  next?: string | undefined;
  notice?: LoginNotice | undefined;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [failed, setFailed] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (inflight.current) return;
    const e1 = validateEmail(email);
    const e2 = password ? null : "Enter your password.";
    const next1: { email?: string; password?: string } = {};
    if (e1) next1.email = e1;
    if (e2) next1.password = e2;
    setErrors(next1);
    setFailed(false);
    setBanner(null);
    setUnverified(null);
    if (e1 || e2) {
      focusFirstInvalid(["login-email", "login-password"], {
        "login-email": e1,
        "login-password": e2,
      });
      return;
    }

    inflight.current = true;
    setBusy(true);
    const clean = normalizeEmail(email);
    try {
      const { error } = await createClient().auth.signInWithPassword({ email: clean, password });
      if (!error) {
        router.replace(safeReturnTo(next));
        router.refresh();
        return;
      }
      if (error.code === "email_not_confirmed") {
        // Only returned after a correct password, so it does not enable enumeration (AUTH-L4).
        setUnverified(clean);
        setPassword("");
        return;
      }
      if (error.status === 429 || error.status === 0 || error.code?.includes("rate_limit")) {
        setBanner(authErrorMessage(error, MSG.generic));
        return;
      }
      // Any other failure is the same generic message (AUTH-L3, AUTH-S4).
      setFailed(true);
      setBanner(MSG.loginFailed);
      setPassword("");
      document.getElementById("login-password")?.focus();
    } catch {
      setBanner(MSG.network);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }

  const n = notice ? NOTICES[notice] : null;

  return (
    <form className={styles.form} onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1 className={styles.title}>Log in</h1>
      {n ? <FormBanner kind={n.kind}>{n.text}</FormBanner> : null}
      {banner ? <FormBanner kind="error">{banner}</FormBanner> : null}
      {unverified ? (
        <div className={styles.stack}>
          <FormBanner kind="info">{MSG.unverified}</FormBanner>
          <ResendVerification email={unverified} />
        </div>
      ) : null}
      <Field label="Email" error={errors.email}>
        <TextInput
          id="login-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          invalid={failed}
        />
      </Field>
      <Field label="Password" error={errors.password}>
        <PasswordInput
          id="login-password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          invalid={failed}
        />
      </Field>
      <p className={styles.links}>
        <Link href="/forgot-password">Forgot password?</Link>
      </p>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" size="lg" loading={busy} fullWidth>
          Login
        </Button>
        <p className={styles.links}>
          <span>
            Don’t have an account? <Link href="/signup">Sign up</Link>
          </span>
        </p>
      </div>
    </form>
  );
}
