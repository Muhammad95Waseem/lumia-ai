"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckEmail } from "@/components/auth/CheckEmail";
import { FormBanner } from "@/components/auth/FormBanner";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { focusFirstInvalid } from "@/components/auth/focus";
import { cooldownKey, startCooldownFor } from "@/components/auth/useCooldown";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field } from "@/components/ui/Field";
import { TextInput } from "@/components/ui/TextInput";
import { authErrorMessage, MSG } from "@/lib/messages";
import { createClient } from "@/lib/supabase/browser";
import {
  isPasswordValid,
  normalizeEmail,
  TERMS_VERSION,
  validateEmail,
  validateName,
  validatePasswordMatch,
} from "@/lib/validation";
import styles from "./Auth.module.css";

const ORDER = ["first", "last", "email", "password", "confirm", "agree"] as const;
type FieldId = (typeof ORDER)[number];
type Errors = Record<FieldId, string | null>;

function validate(v: {
  first: string;
  last: string;
  email: string;
  password: string;
  confirm: string;
  agree: boolean;
}): Errors {
  return {
    first: validateName(v.first, "first name"),
    last: validateName(v.last, "last name"),
    email: validateEmail(v.email),
    password: isPasswordValid(v.password) ? null : "Meet every password requirement below.",
    confirm: validatePasswordMatch(v.password, v.confirm),
    agree: v.agree ? null : "Agree to the Terms of Service and Privacy Policy to continue.",
  };
}

const id = (f: FieldId): string => `signup-${f}`;

export function SignupForm({ deleted = false }: { deleted?: boolean }) {
  const [values, setValues] = useState({
    first: "",
    last: "",
    email: "",
    password: "",
    confirm: "",
    agree: false,
  });
  const [touched, setTouched] = useState<Partial<Record<FieldId, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const inflight = useRef(false);

  const errors = validate(values);
  const valid = ORDER.every((f) => !errors[f]);
  const show = (f: FieldId): string | undefined =>
    (submitted || touched[f]) && errors[f] ? (errors[f] ?? undefined) : undefined;
  const touch = (f: FieldId) => () => setTouched((t) => ({ ...t, [f]: true }));
  const set = <K extends keyof typeof values>(k: K, v: (typeof values)[K]) =>
    setValues((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    if (sentTo) document.getElementById("check-email-title")?.focus();
  }, [sentTo]);

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (inflight.current) return;
    setSubmitted(true);
    if (!valid) {
      focusFirstInvalid(ORDER.map(id), Object.fromEntries(ORDER.map((f) => [id(f), errors[f]])));
      return;
    }
    inflight.current = true;
    setBusy(true);
    setBanner(null);
    const email = normalizeEmail(values.email);
    try {
      const { error } = await createClient().auth.signUp({
        email,
        password: values.password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/confirm`,
          data: {
            first_name: values.first.trim(),
            last_name: values.last.trim(),
            terms_version: TERMS_VERSION,
          },
        },
      });
      // An already-registered address looks like a new one: no enumeration (AUTH-S4).
      if (error && error.code !== "user_already_exists") {
        setBanner(
          authErrorMessage(
            error,
            error.status && error.status >= 500 ? MSG.sendFailed : MSG.generic,
          ),
        );
        return;
      }
      startCooldownFor(cooldownKey("signup", email));
      setSentTo(email);
    } catch {
      setBanner(MSG.network);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <CheckEmail
        email={sentTo}
        onUseDifferent={() => {
          setSentTo(null);
          setBanner(null);
        }}
      />
    );
  }

  return (
    <form className={styles.form} onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1 className={styles.title}>Create your account</h1>
      {deleted ? <FormBanner kind="success">{MSG.deleted}</FormBanner> : null}
      {banner ? <FormBanner kind="error">{banner}</FormBanner> : null}
      <div className={styles.row}>
        <Field label="First name" error={show("first")}>
          <TextInput
            id={id("first")}
            autoComplete="given-name"
            value={values.first}
            onChange={(e) => set("first", e.target.value)}
            onBlur={touch("first")}
            maxLength={100}
          />
        </Field>
        <Field label="Last name" error={show("last")}>
          <TextInput
            id={id("last")}
            autoComplete="family-name"
            value={values.last}
            onChange={(e) => set("last", e.target.value)}
            onBlur={touch("last")}
            maxLength={100}
          />
        </Field>
      </div>
      <Field label="Email" error={show("email")}>
        <TextInput
          id={id("email")}
          type="email"
          autoComplete="email"
          inputMode="email"
          value={values.email}
          onChange={(e) => set("email", e.target.value)}
          onBlur={touch("email")}
        />
      </Field>
      <Field label="Create password" error={show("password")}>
        <PasswordInput
          id={id("password")}
          autoComplete="new-password"
          value={values.password}
          onChange={(e) => set("password", e.target.value)}
          onBlur={touch("password")}
          showChecklist
        />
      </Field>
      <Field label="Confirm password" error={show("confirm")}>
        <PasswordInput
          id={id("confirm")}
          autoComplete="new-password"
          value={values.confirm}
          onChange={(e) => set("confirm", e.target.value)}
          onBlur={touch("confirm")}
        />
      </Field>
      <div className={styles.stack}>
        <Field label="Terms" error={show("agree")}>
          <Checkbox
            id={id("agree")}
            checked={values.agree}
            onChange={(c) => {
              set("agree", c);
              touch("agree")();
            }}
            label="I agree to the Terms of Service and Privacy Policy"
          />
        </Field>
        <p className={styles.terms}>
          Read the{" "}
          <Link href="/terms" target="_blank" rel="noopener noreferrer">
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link href="/privacy" target="_blank" rel="noopener noreferrer">
            Privacy Policy
          </Link>
          . Your chat messages and submitted code are sent to Google’s Gemini API for AI processing.
        </p>
      </div>
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={busy}
          disabled={!valid}
          fullWidth
        >
          Register
        </Button>
        <p className={styles.links}>
          <span>
            Already have an account? <Link href="/login">Log in</Link>
          </span>
        </p>
      </div>
    </form>
  );
}
