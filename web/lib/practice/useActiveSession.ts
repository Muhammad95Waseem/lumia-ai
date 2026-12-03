"use client";

import { useCallback, useEffect, useReducer } from "react";
import { activeReducer, type ActiveEvent, type ActiveState } from "./active";

// The Sandbox and Quiz pages call the API with the user's token, which a Server Component cannot do (START_HERE 2.2),
// so this one client hook loads the session on mount and re-reads it whenever the tab gets focus back.
export function useActiveSession<T extends { id: string }>(
  load: (signal: AbortSignal) => Promise<T | null>,
) {
  const [state, dispatch] = useReducer(
    (s: ActiveState<T>, e: ActiveEvent<T>) => activeReducer(s, e),
    { status: "loading" } as ActiveState<T>,
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => dispatch({ type: "loaded", data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) dispatch({ type: "failed", error });
      });
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      load(controller.signal)
        .then((data) => dispatch({ type: "refreshed", data }))
        .catch(() => undefined); // a failed background check changes nothing
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  const accept = useCallback(() => dispatch({ type: "accept" }), []);
  const recheck = useCallback(() => {
    load(new AbortController().signal)
      .then((data) => dispatch({ type: "refreshed", data }))
      .catch(() => undefined);
  }, [load]);
  const reload = useCallback(() => {
    load(new AbortController().signal)
      .then((data) => dispatch({ type: "loaded", data }))
      .catch((error: unknown) => dispatch({ type: "failed", error }));
  }, [load]);

  return { state, accept, reload, recheck };
}
