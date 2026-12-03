"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import { ss } from "@/components/auth/storage";
import {
  cooldownKey,
  recordResend,
  resendAllowed,
  startCooldownFor,
  useCooldown,
} from "@/components/auth/useCooldown";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { TextInput } from "@/components/ui/TextInput";
import { markRecovery } from "@/lib/recovery";
import { authErrorMessage, MSG } from "@/lib/messages";
import { createClient } from "@/lib/supabase/browser";
import {
  normalizeEmail,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  validateEmail,
  validateOtp,
} from "@/lib/validation";
import styles from "./Auth.module.css";

const EMAIL_KEY = "lumia:recovery-email"; // the email only, never the code (AUTH-F8)
const attemptsKey = (email: string): string => `lumia:otp-attempts:${email}`;

type Stage = "email" | "sending" | "otp" | "verifying";
type Banner = { kind: "error" | "success" | "info"; text: string } | null;

export function ForgotPasswordFlow({ notice }: { notice?: "verify" | undefined }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [banner, setBanner] = useState<Banner>(
    notice === "verify" ? { kind: "info", text: MSG.verifyFirst } : null,
  );
  const [exhausted, setExhausted] = useState(false);
  const [resending, setResending] = useState(false);
  const inflight = useRef(false);

  const { remaining, start } = useCooldown(
    email && stage !== "email" ? cooldownKey("recovery", email) : null,
  );

  // AUTH-F8: a refresh in the code stage restores it.
  useEffect(() => {
    const saved = ss.get(EMAIL_KEY);
    if (saved) {
      setEmail(saved);
      setStage("otp");
      setExhausted(Number(ss.get(attemptsKey(saved)) ?? "0") >= OTP_MAX_ATTEMPTS);
    }
  }, []);

  useEffect(() => {
    if (stage === "otp") document.getElementById("forgot-code")?.focus();
  }, [stage]);

  function backToLogin(): void {
    ss.remove(EMAIL_KEY);
    router.push("/login");
  }

  /** Returns true only when the identity service accepted the request. */
  async function requestCode(address: string): Promise<boolean> {
    try {
      const { error } = await createClient().auth.resetPasswordForEmail(address);
      if (error) {
        setBanner({ kind: "error", text: authErrorMessage(error, MSG.sendFailed) });
        return false;
      }
      return true;
    } catch {
      setBanner({ kind: "error", text: MSG.network });
      return false;
    }
  }

  async function onSend(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (inflight.current) return;
    const address = normalizeEmail(email);
    const problem = validateEmail(address);
    setFieldError(problem ?? undefined);
    if (problem) {
      document.getElementById("forgot-email")?.focus();
      return;
    }
    inflight.current = true;
    setStage("sending");
    setBanner(null);
    const ok = await requestCode(address);
    inflight.current = false;
    if (!ok) {
      setStage("email"); // stay here, never "code sent" (AUTH-S10)
      return;
    }
    // Always the generic message and always stage 3, whether or not the account exists (AUTH-F1).
    ss.set(EMAIL_KEY, address);
    ss.remove(attemptsKey(address));
    startCooldownFor(cooldownKey("recovery", address));
    setEmail(address);
    setCode("");
    setExhausted(false);
    setBanner({ kind: "info", text: MSG.forgotSent });
    setStage("otp");
  }

  async function onResend(): Promise<void> {
    if (resending || remaining > 0) return;
    const address = normalizeEmail(email);
    if (!resendAllowed("recovery", address)) {
      setBanner({ kind: "error", text: MSG.rateLimited });
      return;
    }
    setResending(true);
    const ok = await requestCode(address);
    setResending(false);
    if (ok) {
      recordResend("recovery", address);
      ss.remove(attemptsKey(address));
      start();
      setCode("");
      setExhausted(false);
      setBanner({ kind: "success", text: MSG.codeSent });
      document.getElementById("forgot-code")?.focus();
    }
  }

  async function onVerify(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (inflight.current || exhausted) return;
    const token = code.replace(/\s+/g, "");
    const problem = validateOtp(token);
    setFieldError(problem ?? undefined);
    if (problem) {
      document.getElementById("forgot-code")?.focus();
      return;
    }
    inflight.current = true;
    setStage("verifying");
    setBanner(null);
    const address = normalizeEmail(email);
    try {
      const { error } = await createClient().auth.verifyOtp({
        email: address,
        token,
        type: "recovery",
      });
      if (!error) {
        markRecovery();
        ss.remove(EMAIL_KEY);
        ss.remove(attemptsKey(address));
        router.replace("/reset-password");
        return;
      }
      const isNetwork = error.status === 0 || /fetch|network/i.test(error.message);
      const isRate = error.status === 429;
      if (isNetwork || isRate) {
        // A failed request is not a wrong guess: it does not use up an attempt.
        setBanner({ kind: "error", text: authErrorMessage(error, MSG.network) });
      } else {
        const used = Number(ss.get(attemptsKey(address)) ?? "0") + 1;
        ss.set(attemptsKey(address), String(used));
        const expired = error.code === "otp_expired";
        if (used >= OTP_MAX_ATTEMPTS) {
          setExhausted(true);
          setBanner({ kind: "error", text: MSG.codeAttemptsExceeded });
        } else {
          setBanner({ kind: "error", text: expired ? MSG.codeExpired : MSG.codeInvalid });
        }
      }
      setCode("");
    } catch {
      setBanner({ kind: "error", text: MSG.network });
    } finally {
      inflight.current = false;
      setStage((s) => (s === "verifying" ? "otp" : s));
    }
  }

  const inOtp = stage === "otp" || stage === "verifying";
  const working = stage === "sending" || stage === "verifying";

  return (
    <form
      className={styles.form}
      onSubmit={(e) => void (inOtp ? onVerify(e) : onSend(e))}
      noValidate
      aria-busy={working || undefined}
    >
      <h1 className={styles.title}>Forgot password</h1>
      <p className={styles.lead}>
        {inOtp
          ? `Enter the ${OTP_LENGTH}-digit code we sent. Only the most recent code works.`
          : "Enter your email and we will send you a code."}
      </p>
      {banner ? <FormBanner kind={banner.kind}>{banner.text}</FormBanner> : null}

      <Field label="Email" error={inOtp ? undefined : fieldError}>
        <TextInput
          id="forgot-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          readOnly={inOtp}
          disabled={stage === "sending"}
          invalid={!inOtp && Boolean(fieldError)}
        />
      </Field>

      {inOtp ? (
        <Field label="One-time code" error={fieldError}>
          <TextInput
            id="forgot-code"
            className={styles.otp}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={OTP_LENGTH + 4}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, OTP_LENGTH))}
            disabled={stage === "verifying" || exhausted}
            invalid={Boolean(fieldError)}
          />
        </Field>
      ) : null}

      <div className={styles.actions}>
        {inOtp ? (
          <>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={stage === "verifying"}
              disabled={exhausted}
              fullWidth
            >
              Confirm
            </Button>
            <Button
              variant="secondary"
              loading={resending}
              disabled={remaining > 0}
              onClick={() => void onResend()}
            >
              {remaining > 0 ? `Resend OTP in ${remaining} s` : "Resend OTP"}
            </Button>
          </>
        ) : (
          <Button type="submit" variant="primary" size="lg" loading={stage === "sending"} fullWidth>
            Send OTP
          </Button>
        )}
        <p className={styles.links}>
          <Link href="/login" onClick={() => ss.remove(EMAIL_KEY)}>
            Back to login
          </Link>
        </p>
      </div>
    </form>
  );
}
