"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { IconCopy, IconWarning } from "@/components/ui/icons";
import { LimitNotice } from "@/components/ui/LimitNotice";
import { isRetryable, type AppErrorInfo } from "@/lib/chat/errors";
import styles from "./ErrorPanel.module.css";

// UX 7: a danger-tint panel with what happened, a Retry where it makes sense and a copyable support code (UX-5).
export function ErrorPanel({
  info,
  onRetry,
  retrying = false,
  lead,
}: {
  info: AppErrorInfo;
  onRetry?: () => void;
  retrying?: boolean;
  lead?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (info.code === "limit_reached" && info.source instanceof ApiError)
    return <LimitNotice error={info.source} />;

  const copy = () => {
    if (!info.requestId) return;
    navigator.clipboard
      .writeText(info.requestId)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  return (
    <div className={styles.panel} role="alert">
      <span className={styles.icon}>
        <IconWarning size={20} />
      </span>
      <div className={styles.body}>
        <p className={styles.text}>
          {lead ? `${lead} ` : ""}
          {info.message}
        </p>
        {info.requestId ? (
          <button
            type="button"
            className={styles.code}
            onClick={copy}
            aria-label="Copy support code"
          >
            <IconCopy size={14} />
            <span>{copied ? "Copied" : info.requestId}</span>
          </button>
        ) : null}
      </div>
      {onRetry && isRetryable(info.code) ? (
        <Button variant="secondary" size="sm" onClick={onRetry} loading={retrying}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}
