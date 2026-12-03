// AbortControllers are not state; they live here, outside the store, keyed like the turns.
const controllers = new Map<string, AbortController>();

export function registerController(key: string, controller: AbortController): void {
  controllers.set(key, controller);
}

export function moveController(from: string, to: string): void {
  const c = controllers.get(from);
  if (!c) return;
  controllers.delete(from);
  controllers.set(to, c);
}

export function dropController(key: string): void {
  controllers.delete(key);
}

// Only the Stop button (and logout) cancels server-side work; navigating between chats never calls this (CHAT-7).
export function abortTurn(key: string): void {
  controllers.get(key)?.abort();
  controllers.delete(key);
}

export function abortAllTurns(): void {
  for (const c of controllers.values()) c.abort();
  controllers.clear();
}
