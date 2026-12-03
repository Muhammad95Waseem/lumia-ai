"use client";

import { useState } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import {
  recordResend,
  resendAllowed,
  cooldownKey,
  useCooldown,
} from "@/components/auth/useCooldown";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { TextInput } from "@/components/ui/TextInput";
import { authErrorMessage, MSG } from "@/lib/messages";
import { createClient } from "@/lib/supabase/browser";
import { normalizeEmail, validateEmail } from "@/lib/validation";
import styles from "./Auth.module.css";

type Banner = { kind: "error" | "success"; text: string } | null;

/** "Resend verification email" with the 60 s cooldown and the 5 per hour guard. With `email: null`
 * it asks for the address first (expired link: the link does not carry it). Sending is never
 * reported as done unless the identity service accepted it (AUTH-S10, UX-2). */
export function ResendVerification({ email: fixedEmail }: { email: string | null }) {
  const [typed, setTyped] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);

  const email = normalizeEmail(fixedEmail ?? typed);
  const { remaining, start } = useCooldown(
    email && !validateEmail(email) ? cooldownKey("signup", email) : null,
  );

  async function resend(): Promise<void> {
    if (busy || remaining > 0) return;
    const problem = validateEmail(email);
    if (problem) {
      setFieldError(problem);
      document.getElementById("resend-email")?.focus();
      return;
    }
    setFieldError(undefined);
    if (!resendAllowed("signup", email)) {
      setBanner({ kind: "error", text: MSG.rateLimited });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const { error } = await createClient().auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
      });
      if (error) {
        setBanner({ kind: "error", text: authErrorMessage(error, MSG.sendFailed) });
      } else {
        recordResend("signup", email);
        start();
        setBanner({ kind: "success", text: MSG.linkSent });
      }
    } catch {
      setBanner({ kind: "error", text: MSG.network });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      {fixedEmail === null ? (
        <Field label="Email" error={fieldError}>
          <TextInput
            id="resend-email"
            type="email"
            autoComplete="email"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            invalid={Boolean(fieldError)}
          />
        </Field>
      ) : null}
      {banner ? <FormBanner kind={banner.kind}>{banner.text}</FormBanner> : null}
      <Button
        variant="secondary"
        loading={busy}
        disabled={remaining > 0}
        onClick={() => void resend()}
      >
        {remaining > 0
          ? `Resend verification email in ${remaining} s`
          : "Resend verification email"}
      </Button>
    </div>
  );
}
