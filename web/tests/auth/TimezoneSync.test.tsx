import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ api: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: m.api }));
vi.mock("@/lib/stores/ui", () => ({ toast: m.toast }));

import { TimezoneSync } from "@/components/shell/TimezoneSync";

function browserZone(tz: string | undefined): void {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: tz,
  } as Intl.ResolvedDateTimeFormatOptions);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  m.api.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("TimezoneSync", () => {
  it("renders nothing", () => {
    browserZone("Asia/Karachi");
    const { container } = render(<TimezoneSync profileTimezone="Asia/Karachi" />);
    expect(container.innerHTML).toBe("");
  });

  it("patches the profile and tells the person when the zone differs", async () => {
    browserZone("Asia/Karachi");
    render(<TimezoneSync profileTimezone="UTC" />);
    await flush();
    expect(m.api).toHaveBeenCalledWith("/v1/profile", {
      method: "PATCH",
      body: { timezone: "Asia/Karachi" },
    });
    expect(m.toast).toHaveBeenCalledWith("info", "Timezone updated to Asia/Karachi");
  });

  it("does nothing when the zone already matches", async () => {
    browserZone("Asia/Karachi");
    render(<TimezoneSync profileTimezone="Asia/Karachi" />);
    await flush();
    expect(m.api).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", ""],
    ["undefined", undefined],
    ["malformed", "Not A Zone!"],
    ["too long", "A".repeat(70)],
  ])("ignores a %s browser zone", async (_n, tz) => {
    browserZone(tz as string | undefined);
    render(<TimezoneSync profileTimezone="UTC" />);
    await flush();
    expect(m.api).not.toHaveBeenCalled();
  });

  it("tries once per tab and zone, so a remount does not repeat it", async () => {
    browserZone("Asia/Karachi");
    const first = render(<TimezoneSync profileTimezone="UTC" />);
    await flush();
    first.unmount();
    render(<TimezoneSync profileTimezone="UTC" />);
    await flush();
    expect(m.api).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the API fails", async () => {
    browserZone("Asia/Karachi");
    m.api.mockRejectedValue(new Error("down"));
    render(<TimezoneSync profileTimezone="UTC" />);
    await flush();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("does not throw when the browser cannot report a zone", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(() => {
      throw new Error("unsupported");
    });
    expect(() => render(<TimezoneSync profileTimezone="UTC" />)).not.toThrow();
    await flush();
    expect(m.api).not.toHaveBeenCalled();
  });
});
