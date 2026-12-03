import { afterEach, describe, expect, it, vi } from "vitest";
import { registerReset, resetAllStores } from "@/lib/stores/registry";
import { THEME_KEY, toast, useUi } from "@/lib/stores/ui";

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  useUi.setState({ toasts: [], sidebarOpen: false, theme: "system" });
});

describe("store registry", () => {
  it("runs every registered reset", () => {
    const a = vi.fn();
    const b = vi.fn();
    registerReset(a);
    registerReset(b);
    resetAllStores();
    expect(a).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();
  });

  it("a failing reset does not stop the others", () => {
    const after = vi.fn();
    registerReset(() => {
      throw new Error("boom");
    });
    registerReset(after);
    expect(() => resetAllStores()).not.toThrow();
    expect(after).toHaveBeenCalled();
  });

  it("registering the same function twice runs it once", () => {
    const fn = vi.fn();
    registerReset(fn);
    registerReset(fn);
    resetAllStores();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("ui store", () => {
  it("clears per-user state on logout but keeps the device theme", () => {
    useUi.getState().setTheme("dark");
    toast("info", "hello");
    useUi.getState().setSidebarOpen(true);
    resetAllStores();
    const s = useUi.getState();
    expect(s.toasts).toEqual([]);
    expect(s.sidebarOpen).toBe(false);
    expect(s.theme).toBe("dark");
  });

  it("keeps at most three toasts", () => {
    for (let i = 0; i < 5; i++) toast("info", `m${i}`);
    expect(useUi.getState().toasts.map((t) => t.message)).toEqual(["m2", "m3", "m4"]);
  });

  it("dismisses a toast by id", () => {
    const id = useUi.getState().pushToast("success", "ok");
    useUi.getState().dismissToast(id);
    expect(useUi.getState().toasts).toEqual([]);
  });

  it("applies and stores a manual theme", () => {
    useUi.getState().setTheme("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("dark");
    useUi.getState().setTheme("system");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it("reads the stored theme on sync", () => {
    window.localStorage.setItem(THEME_KEY, "light");
    useUi.getState().syncTheme();
    expect(useUi.getState().theme).toBe("light");
    window.localStorage.setItem(THEME_KEY, "garbage");
    useUi.getState().syncTheme();
    expect(useUi.getState().theme).toBe("system");
  });

  it("still applies the theme when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => useUi.getState().setTheme("dark")).not.toThrow();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(useUi.getState().theme).toBe("dark");
  });

  it("follows the system when reading storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => useUi.getState().syncTheme()).not.toThrow();
    expect(useUi.getState().theme).toBe("system");
  });
});
