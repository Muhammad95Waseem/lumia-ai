"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import { ResendVerification } from "@/components/auth/ResendVerification";
import { Button } from "@/components/ui/Button";
import { MSG } from "@/lib/messages";
import styles from "./Auth.module.css";

// Survives React Strict Mode's second mount, after the fragment has been stripped from the URL.
let pendingToken: string | null = null;

type State = "ready" | "verifying" | "failed" | "missing";

function takeTokenFromHash(): string | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = params.get("token_hash");
  if (token && params.get("type") === "signup") pendingToken = token;
  // AUTH-S8: the token leaves the address bar and history immediately.
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
  return pendingToken;
}

/**
 * The email link opens /auth/confirm, which does not verify anything (a link scanner may open it).
 * It forwards here with the token in the fragment, and the token is used only when the person
 * presses the button (AUTH-S12, AUTH-SU-AC11).
 */
export function ConfirmEmail() {
  const router = useRouter();
  const [state, setState] = useState<State>("ready");
  const [message, setMessage] = useState<string>(MSG.linkExpired);

  useEffect(() => {
    if (!takeTokenFromHash()) setState("missing");
  }, []);

  async function confirm(): Promise<void> {
    if (!pendingToken || state === "verifying") return;
    setState("verifying");
    try {
      const res = await fetch("/auth/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token_hash: pendingToken, type: "signup" }),
        cache: "no-store",
      });
      if (res.ok) {
        pendingToken = null;
        router.replace("/login?verified=1");
        return;
      }
      pendingToken = null;
      setMessage(res.status === 429 ? MSG.rateLimited : MSG.linkExpired);
      setState("failed");
    } catch {
      setMessage(MSG.network);
      setState("ready"); // the token is still unused, so the person can retry
    }
  }

  if (state === "failed" || state === "missing") {
    return (
      <div className={styles.form}>
        <h1 className={styles.title}>Link expired</h1>
        <FormBanner kind="error">{message}</FormBanner>
        <ResendVerification email={null} />
      </div>
    );
  }

  return (
    <div className={styles.form}>
      <h1 className={styles.title}>Confirm your email</h1>
      <p className={styles.lead}>Press the button to finish creating your account.</p>
      {message !== MSG.linkExpired ? <FormBanner kind="error">{message}</FormBanner> : null}
      <Button
        variant="primary"
        size="lg"
        loading={state === "verifying"}
        onClick={() => void confirm()}
        fullWidth
      >
        Confirm email
      </Button>
    </div>
  );
}
