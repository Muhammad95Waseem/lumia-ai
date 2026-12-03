// State of the active standalone task or quiz as seen by one tab. The server session is the single source of truth
// (EPH-5): the tab re-reads it on focus and goes read-only when the session id changed or disappeared.
export type ActiveState<T extends { id: string }> =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; error: unknown }
  | { status: "ready"; data: T; replaced: boolean; latest: T | null };

export type ActiveEvent<T> =
  | { type: "loaded"; data: T | null }
  | { type: "refreshed"; data: T | null }
  | { type: "failed"; error: unknown }
  | { type: "accept" };

export function activeReducer<T extends { id: string }>(
  state: ActiveState<T>,
  event: ActiveEvent<T>,
): ActiveState<T> {
  switch (event.type) {
    case "loaded":
      return event.data
        ? { status: "ready", data: event.data, replaced: false, latest: event.data }
        : { status: "empty" };
    case "failed":
      return state.status === "ready" ? state : { status: "error", error: event.error };
    case "refreshed": {
      if (state.status !== "ready")
        return event.data
          ? { status: "ready", data: event.data, replaced: false, latest: event.data }
          : state;
      if (event.data && event.data.id === state.data.id)
        return state.replaced ? { ...state, replaced: false, latest: state.data } : state;
      return { ...state, replaced: true, latest: event.data };
    }
    case "accept":
      if (state.status !== "ready") return state;
      return state.latest
        ? { status: "ready", data: state.latest, replaced: false, latest: state.latest }
        : { status: "empty" };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

export function isExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  return !Number.isNaN(t) && t <= nowMs;
}
