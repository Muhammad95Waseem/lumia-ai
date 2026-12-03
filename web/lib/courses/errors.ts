function hasStatusAndDetails(
  error: unknown,
): error is { status: number; details: Record<string, unknown> } {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "details" in error &&
    typeof (error as { status: unknown }).status === "number" &&
    typeof (error as { details: unknown }).details === "object" &&
    (error as { details: unknown }).details !== null
  );
}

/** Contract §4.2: 422 validation_error with details.reason == "activity_locked" (409 is accepted as well, see ActivityView). */
export function isActivityLocked(error: unknown): boolean {
  if (!hasStatusAndDetails(error)) return false;
  return (
    (error.status === 422 || error.status === 409) && error.details["reason"] === "activity_locked"
  );
}
