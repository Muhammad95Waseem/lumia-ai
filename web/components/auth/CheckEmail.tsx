"use client";

import { ResendVerification } from "@/components/auth/ResendVerification";
import { Button } from "@/components/ui/Button";
import { MSG } from "@/lib/messages";
import styles from "./Auth.module.css";

/** Shown after Register, and identical whether or not the address already has an account
 * (AUTH-S4, SU step 5). */
export function CheckEmail({
  email,
  onUseDifferent,
}: {
  email: string;
  onUseDifferent: () => void;
}) {
  return (
    <div className={styles.form}>
      <h1 className={styles.title} tabIndex={-1} id="check-email-title">
        Check your email
      </h1>
      <p className={styles.lead}>
        We sent a confirmation link to <span className={styles.email}>{email}</span>. The link
        expires and works once. {MSG.deliveryDelay}
      </p>
      <ResendVerification email={email} />
      <div className={styles.actions}>
        <Button variant="ghost" onClick={onUseDifferent}>
          Use a different email
        </Button>
      </div>
    </div>
  );
}
