/** Moves focus to the first field that has an error (AUTH-S10). `ids` is in visual order. */
export function focusFirstInvalid(
  ids: readonly string[],
  errors: Record<string, string | null | undefined>,
): void {
  for (const id of ids) {
    if (errors[id]) {
      document.getElementById(id)?.focus();
      return;
    }
  }
}
