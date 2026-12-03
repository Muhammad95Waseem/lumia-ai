"use client";

import { useEffect, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { IconCode, IconQuiz, IconBook, IconSparkles, IconStop } from "@/components/ui/icons";
import { MODE_ORDER, modeLabel, summaryLine } from "@/lib/chat/modes";
import { MAX_PROMPT_LENGTH } from "@/lib/chat/prefill";
import type { QuotaView } from "@/lib/chat/quota";
import type { Mode } from "@/lib/chat/types";
import { useChat } from "@/lib/stores/chat";
import styles from "./PromptInput.module.css";

const CHIP_ICONS: Record<Mode, typeof IconCode> = {
  code: IconCode,
  quiz: IconQuiz,
  course: IconBook,
};
const COUNTER_AT = Math.ceil(MAX_PROMPT_LENGTH * 0.9);
const MAX_LINES = 8;
const LINE_HEIGHT = 24;

export function PromptInput({
  live,
  quota,
  inputRef,
  onSend,
  onStop,
}: {
  live: boolean;
  quota: QuotaView;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onSend: () => void;
  onStop: () => void;
}) {
  const draft = useChat((s) => s.draft);
  const setDraft = useChat((s) => s.setDraft);
  const modes = useChat((s) => s.modes);
  const toggle = useChat((s) => s.toggleMode);
  const [tapHint, setTapHint] = useState<string | null>(null);

  // The text area grows to 8 lines, then scrolls (UX 6.3). Re-measured when the text changes from outside (prefill).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_LINES * LINE_HEIGHT)}px`;
  }, [draft, inputRef]);

  const trimmed = draft.trim();
  const over = draft.length > MAX_PROMPT_LENGTH;
  const canSend = trimmed.length > 0 && !over && !live && !quota.blocked;
  const summary = summaryLine(modes);

  const submit = () => {
    if (live) return;
    if (trimmed.length === 0) {
      setTapHint("Type a question first.");
      return;
    }
    if (!canSend) return;
    onSend();
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className={styles.wrap}>
      {summary ? (
        <p className={styles.summary}>
          <IconSparkles size={16} />
          <span>{summary}</span>
        </p>
      ) : null}
      <div className={styles.bar}>
        {modes.length > 0 ? (
          <div className={styles.chips}>
            {MODE_ORDER.filter((m) => modes.includes(m)).map((m) => {
              const Icon = CHIP_ICONS[m];
              return (
                <Chip key={m} tone="sun" onRemove={() => toggle(m)}>
                  <Icon size={14} /> {modeLabel(m)}
                </Chip>
              );
            })}
          </div>
        ) : null}
        <label className={styles.visuallyHidden} htmlFor="chat-input">
          Ask Lumia
        </label>
        <textarea
          id="chat-input"
          ref={inputRef}
          className={styles.textarea}
          rows={1}
          placeholder="Ask Lumia"
          value={draft}
          aria-invalid={over}
          aria-describedby="chat-input-status"
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
            setTapHint(null);
            setDraft(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <div className={styles.footer}>
          <p className={styles.disclosure}>
            Messages and code are sent to Google Gemini. Don’t include passwords or sensitive
            personal information. Enter to send, Shift+Enter for a new line.
          </p>
          {live ? (
            <button type="button" className={styles.send} onClick={onStop} aria-label="Stop">
              <IconStop size={18} />
            </button>
          ) : (
            <button
              type="button"
              className={styles.send}
              aria-label="Send"
              aria-disabled={!canSend}
              data-disabled={!canSend}
              onClick={submit}
            >
              <ArrowUp size={20} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <p id="chat-input-status" className={styles.status} aria-live="polite">
        {over
          ? `Messages can be up to ${MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters. Shorten it to send (${draft.length.toLocaleString("en-US")} now).`
          : (tapHint ??
            quota.text ??
            (draft.length >= COUNTER_AT
              ? `${draft.length.toLocaleString("en-US")} / ${MAX_PROMPT_LENGTH.toLocaleString("en-US")}`
              : ""))}
      </p>
    </div>
  );
}
