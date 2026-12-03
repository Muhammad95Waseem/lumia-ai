/** Text of an ApiError (duck-typed so this file stays pure), or a fallback for network and unknown errors. */
export function messageOf(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (typeof error === "object" && error !== null && "status" in error && "message" in error) {
    const { message } = error as { message: unknown };
    if (typeof message === "string" && message !== "") return message;
  }
  return fallback;
}
