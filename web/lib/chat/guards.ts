export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only same-origin absolute paths may become links (no "//host", no schemes).
export function isSafePath(v: string): boolean {
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\");
}
