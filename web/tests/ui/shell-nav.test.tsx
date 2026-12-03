import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/chat" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/shell/AccountMenu", () => ({
  AccountMenu: () => <div data-testid="account" />,
}));

import { BottomNav } from "@/components/shell/BottomNav";
import { isActive, NAV_ITEMS } from "@/components/shell/nav";
import { Sidebar } from "@/components/shell/Sidebar";
import { useUi } from "@/lib/stores/ui";

const USER = { email: "a@b.co", firstName: "A", lastName: "B", fullName: "A B", timezone: "UTC" };
const ORDER = ["Chatbox", "Sandbox", "Quiz", "Dashboard", "Analysis", "Course"];
const HREFS = ["/chat", "/sandbox", "/quiz", "/dashboard", "/analysis", "/courses"];

beforeEach(() => {
  nav.pathname = "/chat";
  useUi.setState({ sidebarOpen: false });
});

describe("isActive", () => {
  it("matches the route and its children only", () => {
    expect(isActive("/courses", "/courses")).toBe(true);
    expect(isActive("/courses/abc", "/courses")).toBe(true);
    expect(isActive("/coursesx", "/courses")).toBe(false);
    expect(isActive("/chat", "/courses")).toBe(false);
  });
  it("lists six destinations in the fixed order", () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual(ORDER);
    expect(NAV_ITEMS.map((i) => i.href)).toEqual(HREFS);
  });
});

describe.each([
  ["Sidebar", () => <Sidebar user={USER} />],
  ["BottomNav", () => <BottomNav />],
])("%s", (_name, ui) => {
  it("has a Primary navigation with six links in order", () => {
    render(ui());
    const links = within(screen.getByRole("navigation", { name: "Primary" })).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(ORDER);
    expect(links.map((l) => l.getAttribute("href"))).toEqual(HREFS);
  });

  it("marks only the current page", () => {
    nav.pathname = "/quiz";
    render(ui());
    const current = screen
      .getAllByRole("link")
      .filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.map((l) => l.textContent)).toEqual(["Quiz"]);
  });

  it("highlights Course for a nested course route", () => {
    nav.pathname = "/courses/abc";
    render(ui());
    const current = screen
      .getAllByRole("link")
      .filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.map((l) => l.textContent)).toEqual(["Course"]);
  });

  it("marks nothing on a route outside the six", () => {
    nav.pathname = "/somewhere";
    render(ui());
    expect(screen.getAllByRole("link").some((l) => l.getAttribute("aria-current") === "page")).toBe(
      false,
    );
  });
});

describe("Sidebar expand toggle", () => {
  it("expands and collapses the tablet rail", () => {
    render(<Sidebar user={USER} />);
    const toggle = screen.getByRole("button", { name: "Expand navigation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    const open = screen.getByRole("button", { name: "Collapse navigation" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("aside")?.hasAttribute("data-expanded")).toBe(true);
    fireEvent.click(open);
    expect(document.querySelector("aside")?.hasAttribute("data-expanded")).toBe(false);
  });
});
