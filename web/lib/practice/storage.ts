// sessionStorage mirror for work the server cannot keep (SD6): editor text and standalone quiz answers.
// It survives a refresh in the same tab (UX-14) and is wiped on logout through the store resets.
import { asString, isRecord } from "@/lib/chat/guards";
import type { Answers } from "./types";

const PREFIX = "lumia:";

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null; // storage can be blocked
  }
}

function read(key: string): string | null {
  try {
    return store()?.getItem(PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    store()?.setItem(PREFIX + key, value);
  } catch {
    // quota or blocked storage: the in-memory store still holds the value
  }
}

function remove(key: string): void {
  try {
    store()?.removeItem(PREFIX + key);
  } catch {
    // nothing to clean
  }
}

export function loadEditorText(taskId: string): string | null {
  return read(`editor:${taskId}`);
}
export function saveEditorText(taskId: string, text: string): void {
  write(`editor:${taskId}`, text);
}

export function loadQuizAnswers(quizId: string): Answers | null {
  const raw = read(`quiz:${quizId}`);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const out: Answers = {};
    for (const [qid, value] of Object.entries(parsed)) {
      if (value === null) out[qid] = null;
      else {
        const s = asString(value);
        if (s !== null) out[qid] = s;
      }
    }
    return out;
  } catch {
    return null;
  }
}
export function saveQuizAnswers(quizId: string, answers: Answers): void {
  write(`quiz:${quizId}`, JSON.stringify(answers));
}
export function clearQuizAnswers(quizId: string): void {
  remove(`quiz:${quizId}`);
}

export function clearPracticeStorage(): void {
  const s = store();
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch {
    // nothing to clean
  }
}
