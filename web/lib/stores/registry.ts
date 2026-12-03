/** Every Zustand store registers a reset once; logout and account deletion call resetAllStores(). */
const resets = new Set<() => void>();

export function registerReset(reset: () => void): void {
  resets.add(reset);
}

export function resetAllStores(): void {
  for (const reset of resets) {
    try {
      reset();
    } catch {
      // One failing store must not leave the others holding the previous user's data.
    }
  }
}
