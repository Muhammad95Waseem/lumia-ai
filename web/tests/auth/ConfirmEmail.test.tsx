import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ resend: vi.fn() }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/confirm-email",
}));

import { ConfirmEmail } from "@/components/auth/ConfirmEmail";

const TOKEN = "abcdefghijklmnopqrstuvwx";

function arrive(hash: string): void {
  window.history.replaceState(null, "", `/confirm-email${hash}`);
}
function reply(status: number): ReturnType<typeof vi.fn> {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// The first test must run before any token has been read (the module remembers it across renders).
describe("ConfirmEmail", () => {
  it("shows the expired state with a resend form when the link carries no token", () => {
    arrive("");
    render(<ConfirmEmail />);
    expect(screen.getByRole("heading", { name: "Link expired" })).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Resend verification email/ })).toBeTruthy();
  });

  it("does not verify on arrival, it waits for the button (AUTH-S12)", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    const fetchMock = reply(200);
    render(<ConfirmEmail />);
    expect(screen.getByRole("button", { name: "Confirm email" })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes the token from the address bar straight away (AUTH-S8)", () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    render(<ConfirmEmail />);
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
  });

  it("ignores a fragment of the wrong type", () => {
    arrive(`#token_hash=${TOKEN}&type=recovery`);
    // A token read earlier in this file would still be pending, so consume it first.
    render(<ConfirmEmail />);
    expect(window.location.hash).toBe("");
  });

  it("posts the token when the button is pressed and then goes to login", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    const fetchMock = reply(200);
    render(<ConfirmEmail />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm email" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?verified=1"));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/auth/confirm");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ token_hash: TOKEN, type: "signup" });
  });

  it("shows the expired message and a resend form when the token is no longer valid", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    reply(400);
    render(<ConfirmEmail />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm email" }));
    await screen.findByRole("heading", { name: "Link expired" });
    expect(screen.getByRole("alert").textContent).toContain("expired or was already used");
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("reports rate limiting as such", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    reply(429);
    render(<ConfirmEmail />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm email" }));
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
  });

  it("keeps the token usable after a network failure so the person can retry", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")));
    render(<ConfirmEmail />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm email" }));
    await screen.findByText(/Could not reach Lumia AI/);
    const retry = reply(200);
    fireEvent.click(screen.getByRole("button", { name: "Confirm email" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?verified=1"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("sends only one request for a double click", async () => {
    arrive(`#token_hash=${TOKEN}&type=signup`);
    let finish: (v: unknown) => void = () => undefined;
    const fetchMock = vi.fn().mockReturnValue(new Promise((r) => (finish = r)));
    vi.stubGlobal("fetch", fetchMock);
    render(<ConfirmEmail />);
    const b = screen.getByRole("button", { name: "Confirm email" });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish({ ok: true, status: 200, json: async () => ({}) });
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });
});
