type Style = "date" | "time" | "datetime" | "relative";

function safeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

type Parts = { y: string; mo: string; d: string; h: string; mi: string; wd: string };

function parts(date: Date, tz: string): Parts {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "long",
  });
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(date)) out[p.type] = p.value;
  return {
    y: out.year ?? "",
    mo: out.month ?? "",
    d: out.day ?? "",
    h: out.hour ?? "",
    mi: out.minute ?? "",
    wd: out.weekday ?? "",
  };
}

/** Whole-day number of a local calendar date, for day differences that ignore time of day. */
function dayNumber(p: Parts): number {
  return Math.floor(Date.UTC(Number(p.y), Number(p.mo) - 1, Number(p.d)) / 86_400_000);
}

/**
 * Dates are DD/MM/YYYY and times are 24-hour HH:mm in the user's timezone (UX-13, BR-11).
 * "relative" gives Today, Tomorrow, Yesterday, a weekday within the next 6 days, else the date.
 * An invalid ISO string returns "" and an invalid timezone falls back to UTC.
 */
export function formatLocal(iso: string, tz: string, style: Style): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const zone = safeZone(tz);
  const p = parts(date, zone);
  const dateStr = `${p.d}/${p.mo}/${p.y}`;
  const timeStr = `${p.h}:${p.mi}`;
  switch (style) {
    case "date":
      return dateStr;
    case "time":
      return timeStr;
    case "datetime":
      return `${dateStr} ${timeStr}`;
    case "relative": {
      const diff = dayNumber(p) - dayNumber(parts(new Date(), zone));
      if (diff === 0) return "Today";
      if (diff === 1) return "Tomorrow";
      if (diff === -1) return "Yesterday";
      if (diff > 1 && diff <= 6) return p.wd;
      return dateStr;
    }
  }
}
