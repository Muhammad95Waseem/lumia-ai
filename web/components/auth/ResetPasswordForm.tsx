"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { focusFirstInvalid } from "@/components/auth/focus";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Spinner } from "@/components/ui/Spinner";
import { authErrorMessage, MSG } from "@/lib/messages";
import { clearRecovery, hasRecovery, sessionUsedOtp } from "@/lib/recovery";
import { createClient } from "@/lib/supabase/browser";
import { resetAllStores } from "@/lib/stores/registry";
import { isPasswordValid, validatePasswordMatch } from "@/lib/validation";
import styles from "./Auth.module.css";

type Guard = "checking" | "ok";

export function ResetPasswordForm() {
  const router = useRouter();
  const [guard, setGuard] = useState<Guard>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [touched, setTouched] = useState({ password: false, confirm: false });
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ text: string; expired: boolean } | null>(null);
  const inflight = useRef(false);
  const done = useRef(false);
  const alive = useRef(false);

  // AUTH-R1: render only with a recovery marker and a session made by the one-time code.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let ok = false;
      if (hasRecovery()) {
        const { data } = await createClient().auth.getSession();
        const token = data.session?.access_token;
        ok = Boolean(token) && sessionUsedOtp(token as string) !== false;
      }
      if (cancelled) return;
      if (ok) setGuard("ok");
      else {
        clearRecovery();
        router.replace("/forgot-password?notice=verify");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // AUTH-R8 (best effort, A3): leaving without submitting ends the recovery session. The deferred
  // check keeps React Strict Mode's mount, unmount, mount from signing the user out.
  useEffect(() => {
    alive.current = true;
    const leave = (): void => {
      if (done.current) return;
      clearRecovery();
      void createClient().auth.signOut({ scope: "local" });
    };
    window.addEventListener("pagehide", leave);
    return () => {
      alive.current = false;
      window.removeEventListener("pagehide", leave);
      setTimeout(() => {
        if (!alive.current) leave();
      }, 0);
    };
  }, []);

  const pwError = isPasswordValid(password) ? null : "Meet every password requirement below.";
  const matchError = validatePasswordMatch(password, confirm);
  const valid = !pwError && !matchError;

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (inflight.current) return;
    setTouched({ password: true, confirm: true });
    if (!valid) {
      focusFirstInvalid(["reset-password", "reset-confirm"], {
        "reset-password": pwError,
        "reset-confirm": matchError,
      });
      return;
    }
    inflight.current = true;
    setBusy(true);
    setBanner(null);
    const supabase = createClient();
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        const expired =
          error.status === 401 ||
          error.status === 403 ||
          error.code === "session_not_found" ||
          error.code === "reauthentication_needed";
        setBanner({
          text: expired
            ? MSG.recoveryExpired
            : authErrorMessage(
                error,
                error.status === 0 ? `${MSG.network} ${MSG.resetLostResponse}` : MSG.generic,
              ),
          expired,
        });
        return;
      }
      // Success is shown only after the identity service confirmed (AUTH-R4). Then end every
      // session, on every device (AUTH-R5).
      done.current = true;
      await supabase.auth.signOut({ scope: "global" });
      clearRecovery();
      resetAllStores();
      router.replace("/login?reset=1");
    } catch {
      setBanner({ text: `${MSG.network} ${MSG.resetLostResponse}`, expired: false });
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }

  if (guard === "checking") {
    return (
      <div className={styles.stack} aria-busy="true">
        <h1 className={styles.title}>Reset password</h1>
        <Spinner label="Checking your reset session" />
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1 className={styles.title}>Reset password</h1>
      <p className={styles.lead}>Choose a new password for your account.</p>
      {banner ? (
        <div className={styles.stack}>
          <FormBanner kind="error">{banner.text}</FormBanner>
          {banner.expired ? <Link href="/forgot-password">Start again</Link> : null}
        </div>
      ) : null}
      <Field label="New password" error={touched.password && pwError ? pwError : undefined}>
        <PasswordInput
          id="reset-password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
          showChecklist
        />
      </Field>
      <Field
        label="Confirm password"
        error={touched.confirm && matchError ? matchError : undefined}
      >
        <PasswordInput
          id="reset-confirm"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
        />
      </Field>
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={busy}
          disabled={!valid}
          fullWidth
        >
          Confirm
        </Button>
        <p className={styles.links}>
          <Link href="/login">Cancel</Link>
        </p>
      </div>
    </form>
  );
}
