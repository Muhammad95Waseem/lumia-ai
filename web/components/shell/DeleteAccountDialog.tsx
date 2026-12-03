"use client";

import { useEffect, useRef, useState } from "react";
import { FormBanner } from "@/components/auth/FormBanner";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/TextInput";
import { ApiError, api } from "@/lib/api";
import type { components } from "@/lib/api-types";
import { endLocalSession } from "@/lib/logout";
import { authErrorMessage, MSG } from "@/lib/messages";
import { hardNavigate } from "@/lib/navigate";
import { createClient } from "@/lib/supabase/browser";
import styles from "./DeleteAccountDialog.module.css";

type DeleteBody = components["schemas"]["DeleteAccountRequest"];

const WILL_DELETE = [
  "Your courses and course progress",
  "Your subjects, topics and reminders",
  "Your chats and generated content",
  "Your learning and analysis records",
  "Your profile and sign-in",
];

/**
 * NAV-D1 to D4. Nothing is deleted until the person has re-entered their password and typed
 * DELETE. Focus starts on Cancel. The password is checked with a fresh sign-in in the browser,
 * because the API only accepts a recent login. Failures are reported as they are: the account is
 * never reported deleted unless the server said so.
 */
export function DeleteAccountDialog({
  open,
  email,
  onClose,
}: {
  open: boolean;
  email: string;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [banner, setBanner] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inflight = useRef(false);
  const [refocus, setRefocus] = useState(0);

  // The password field is disabled while the sign-in runs, so focus goes back to it only once it is enabled again.
  useEffect(() => {
    if (refocus > 0 && !busy) document.getElementById("delete-password")?.focus();
  }, [refocus, busy]);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setTyped("");
      setBusy(false);
      setPasswordError(undefined);
      setBanner(null);
    }
  }, [open]);

  const ready = password.length > 0 && typed === "DELETE";

  async function onDelete(): Promise<void> {
    if (!ready || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setBanner(null);
    setPasswordError(undefined);
    try {
      const { error } = await createClient().auth.signInWithPassword({ email, password });
      if (error) {
        if (error.status === 429 || error.status === 0)
          setBanner(authErrorMessage(error, MSG.generic));
        else {
          setPasswordError(MSG.reauthFailed);
          setRefocus((n) => n + 1);
        }
        return;
      }
      const body: DeleteBody = { confirmation: "DELETE" };
      await api<void>("/v1/account", { method: "DELETE", body });
      await endLocalSession();
      hardNavigate("/signup?deleted=1");
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0) {
        setBanner(err.status === 429 ? MSG.rateLimited : MSG.deleteFailed);
      } else {
        setBanner(MSG.deleteUnconfirmed);
      }
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Delete account"
      onClose={() => {
        if (!busy) onClose();
      }}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} disabled={!ready} onClick={() => void onDelete()}>
            Delete account
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <p>
          This permanently deletes your account and cannot be undone. Backups that contain your data
          are purged on the backup retention schedule, within 30 days.
        </p>
        <ul className={styles.list}>
          {WILL_DELETE.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        {banner ? <FormBanner kind="error">{banner}</FormBanner> : null}
        <Field label="Current password" error={passwordError}>
          <PasswordInput
            id="delete-password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </Field>
        <Field label="Type DELETE to confirm">
          <TextInput
            id="delete-confirm"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void onDelete();
              }
            }}
          />
        </Field>
      </div>
    </Modal>
  );
}
