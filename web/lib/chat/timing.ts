// Small timing helpers shared by the stream runner, the recovery loop and the job poller.

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => done(), ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

// Polling stops on hidden tabs (TD 6.4): wait here until the tab is visible again.
export function waitUntilVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible")
    return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      document.removeEventListener("visibilitychange", onChange);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const onChange = () => {
      if (document.visibilityState === "visible") finish();
    };
    document.addEventListener("visibilitychange", onChange);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

export function frameSchedule(fn: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fn());
  else setTimeout(fn, 16);
}

// One state update per animation frame instead of one per token (TD 6.11).
export function createFrameBatcher(
  apply: (text: string) => void,
  schedule: (fn: () => void) => void,
) {
  let pending = "";
  let scheduled = false;
  const flush = () => {
    if (pending === "") return;
    const text = pending;
    pending = "";
    apply(text);
  };
  return {
    push(text: string) {
      pending += text;
      if (scheduled) return;
      scheduled = true;
      schedule(() => {
        scheduled = false;
        flush();
      });
    },
    flush,
  };
}
