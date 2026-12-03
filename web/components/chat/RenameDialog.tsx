"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/TextInput";
import { toErrorInfo } from "@/lib/chat/errors";
import type { ChatSession, SessionRow } from "@/lib/chat/types";
import { toast } from "@/lib/stores/ui";

const MAX_TITLE = 120;

export function RenameDialog({ row, onClose }: { row: SessionRow | null; onClose: () => void }) {
  return (
    <Modal open={row !== null} title="Rename chat" onClose={onClose} size="sm">
      {row ? <RenameForm key={row.id} row={row} onClose={onClose} /> : null}
    </Modal>
  );
}

function RenameForm({ row, onClose }: { row: SessionRow; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(row.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = title.trim();
    if (next === "" || next.length > MAX_TITLE) {
      setError(`Titles need 1 to ${MAX_TITLE} characters.`);
      return;
    }
    setSaving(true);
    api<ChatSession>(`/v1/chat/sessions/${row.id}`, { method: "PATCH", body: { title: next } })
      .then(() => {
        toast("success", "Chat renamed");
        router.refresh();
        onClose();
      })
      .catch((err: unknown) => setError(toErrorInfo(err).message))
      .finally(() => setSaving(false));
  };

  return (
    <form onSubmit={submit}>
      <Field label="Title" {...(error ? { error } : {})}>
        <TextInput
          value={title}
          maxLength={MAX_TITLE}
          required
          autoFocus
          invalid={error !== undefined}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: "var(--s2)",
          marginTop: "var(--s4)",
        }}
      >
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" loading={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}
