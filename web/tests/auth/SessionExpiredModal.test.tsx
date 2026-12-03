import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  hardNavigate: vi.fn(),
  intentional: false,
  authCb: null as null | ((event: string) => void),
  unsubscribe: vi.fn(),
}));
vi.mock("@/lib/navigate", () => ({ hardNavigate: m.hardNavigate }));
vi.mock("@/lib/logout", () => ({ isIntentionalSignOut: () => m.intentional }));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (cb: (event: string) => void) => {
        m.authCb = cb;
        return { data: { subscription: { unsubscribe: m.unsubscribe } } };
      },
    },
  }),
}));

import { SessionExpiredModal } from "@/components/shell/SessionExpiredModal";
import { SESSION_EXPIRED_EVENT } from "@/lib/api";

beforeEach(() => {
  vi.clearAllMocks();
  m.intentional = false;
  m.authCb = null;
  window.history.replaceState(null, "", "/quiz?topic=arrays");
});

describe("SessionExpiredModal", () => {
  it("renders nothing until the session ends", () => {
    render(<SessionExpiredModal />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on the session-expired event with no way to dismiss it", () => {
    render(<SessionExpiredModal />);
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(screen.getByRole("dialog", { name: "Your session has ended" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("opens when another tab signs out", () => {
    render(<SessionExpiredModal />);
    act(() => m.authCb?.("SIGNED_OUT"));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("ignores other auth events", () => {
    render(<SessionExpiredModal />);
    act(() => m.authCb?.("TOKEN_REFRESHED"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays quiet when this tab started the sign-out", () => {
    m.intentional = true;
    render(<SessionExpiredModal />);
    act(() => m.authCb?.("SIGNED_OUT"));
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Log in returns to the current route", () => {
    render(<SessionExpiredModal />);
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(m.hardNavigate).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/quiz?topic=arrays")}&expired=1`,
    );
  });

  it("removes its listeners on unmount", () => {
    const { unmount } = render(<SessionExpiredModal />);
    unmount();
    expect(m.unsubscribe).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
