"use client";

import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { ShellUser } from "@/components/shell/AccountMenu";
import styles from "./ProfileModal.module.css";

/** Read-only: name and email are not editable in v1, and the timezone changes only through
 * automatic detection (AUTH-P2). */
export function ProfileModal({
  open,
  user,
  onClose,
}: {
  open: boolean;
  user: ShellUser;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="Profile"
      onClose={onClose}
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <dl className={styles.list}>
        <div>
          <dt>First name</dt>
          <dd>{user.firstName || "Not set"}</dd>
        </div>
        <div>
          <dt>Last name</dt>
          <dd>{user.lastName || "Not set"}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Time zone</dt>
          <dd>{user.timezone}</dd>
        </div>
      </dl>
      <p className={styles.note}>Your time zone updates automatically from this browser.</p>
    </Modal>
  );
}
