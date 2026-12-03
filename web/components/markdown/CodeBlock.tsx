"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { IconCheck, IconCopy } from "@/components/ui/icons";
import { toast } from "@/lib/stores/ui";
import styles from "./CodeBlock.module.css";

/** A fenced code block with a Copy button. The code is rendered as text, never as HTML. */
export function CodeBlock({ code, language }: { code: string; language: string | null }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("error", "Could not copy. Select the code and copy it manually.");
    }
  }

  return (
    <div className={styles.block}>
      <div className={styles.bar}>
        <span className={styles.lang}>{language ?? "text"}</span>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
          onClick={() => void copy()}
          aria-label={language ? `Copy ${language} code` : "Copy code"}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className={styles.pre} tabIndex={0}>
        <code className={styles.code}>{code}</code>
      </pre>
      <span className="visually-hidden" role="status" aria-live="polite">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </div>
  );
}
