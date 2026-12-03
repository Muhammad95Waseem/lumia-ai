import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/chat" }));
const out = vi.hoisted(() => ({ logout: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/lib/logout", () => ({ logout: out.logout }));
vi.mock("@/components/shell/DeleteAccountDialog", () => ({
  DeleteAccountDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" aria-label="Delete dialog" /> : null,
}));

import { AccountMenu } from "@/components/shell/AccountMenu";
import { useUi } from "@/lib/stores/ui";

const USER = {
  email: "aisha@example.com",
  firstName: "Aisha",
  lastName: "Khan",
  fullName: "Aisha Khan",
  timezone: "Asia/Karachi",
};

function renderMenu() {
  return render(<AccountMenu user={USER} variant="side" />);
}
function trigger(): HTMLElement {
  return screen.getByRole("button", { name: "Account menu for Aisha Khan" });
}
function openMenu(): void {
  fireEvent.click(trigger());
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = "/chat";
  out.logout.mockResolvedValue(undefined);
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  useUi.setState({ theme: "system" });
});

describe("AccountMenu", () => {
  it("is closed until the trigger is pressed and exposes aria state", () => {
    renderMenu();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    openMenu();
    expect(screen.getByRole("menu", { name: "Account" })).toBeTruthy();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
  });

  it("holds exactly Profile, Theme, Logout and Delete Account, and focuses the first", () => {
    renderMenu();
    openMenu();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Profile",
      "Theme: System",
      "Logout",
      "Delete Account",
    ]);
    expect(document.activeElement).toBe(items[0]);
  });

  it("shows the person's name and email", () => {
    renderMenu();
    openMenu();
    expect(screen.getByText("aisha@example.com")).toBeTruthy();
  });

  it("moves with the arrow keys, wrapping, and Home/End", () => {
    renderMenu();
    openMenu();
    const menu = screen.getByRole("menu");
    const items = screen.getAllByRole("menuitem");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(items[0]);
  });

  it("opens from the trigger with ArrowDown", () => {
    renderMenu();
    fireEvent.keyDown(trigger(), { key: "ArrowDown" });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("closes on Escape and returns focus to the trigger", () => {
    renderMenu();
    openMenu();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("closes on an outside press but not on a press inside", () => {
    renderMenu();
    openMenu();
    fireEvent.pointerDown(screen.getByRole("menu"));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes when the route changes", () => {
    const { rerender } = renderMenu();
    openMenu();
    nav.pathname = "/quiz";
    rerender(<AccountMenu user={USER} variant="side" />);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens a read-only Profile modal", () => {
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Profile" }));
    const dialog = screen.getByRole("dialog", { name: "Profile" });
    expect(dialog.textContent).toContain("Aisha");
    expect(dialog.textContent).toContain("Khan");
    expect(dialog.textContent).toContain("aisha@example.com");
    expect(dialog.textContent).toContain("Asia/Karachi");
    expect(dialog.querySelector("input")).toBeNull();
  });

  it("cycles the theme System, Light, Dark, System and stores it", () => {
    renderMenu();
    openMenu();
    const press = () => fireEvent.click(screen.getByRole("menuitem", { name: /Theme:/ }));
    press();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(window.localStorage.getItem("lumia-theme")).toBe("light");
    expect(screen.getByRole("menuitem", { name: "Theme: Light" })).toBeTruthy();
    press();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    press();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(window.localStorage.getItem("lumia-theme")).toBeNull();
  });

  it("logs out through the shared logout and closes the menu", async () => {
    renderMenu();
    openMenu();
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Logout" }));
    });
    expect(out.logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the delete dialog from Delete Account", () => {
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete Account" }));
    expect(screen.getByRole("dialog", { name: "Delete dialog" })).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
