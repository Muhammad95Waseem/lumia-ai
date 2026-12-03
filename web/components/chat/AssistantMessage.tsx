"use client";

import type { ReactNode } from "react";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Chip } from "@/components/ui/Chip";
import { Spark } from "./Spark";
import styles from "./Messages.module.css";

// AI text always goes through MarkdownView (sanitised, AI-3). Cards and extras are passed in as children.
export function AssistantMessage({
  text,
  stopped = false,
  failed = false,
  streaming = false,
  children,
}: {
  text: string;
  stopped?: boolean;
  failed?: boolean;
  streaming?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={styles.aiRow}>
      <span className={styles.avatar} aria-hidden="true">
        <Spark size={20} />
      </span>
      <div className={styles.aiBody}>
        {text ? <MarkdownView text={text} streaming={streaming} /> : null}
        {stopped ? <Chip tone="neutral">Stopped</Chip> : null}
        {failed ? <Chip tone="danger">This reply didn’t finish</Chip> : null}
        {children}
      </div>
    </div>
  );
}
