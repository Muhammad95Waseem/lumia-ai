import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/reset-password",
}));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: ({
      href,
      children,
      ...rest
    }: { href: string; children?: unknown } & Record<string, unknown>) =>
      createElement("a", { href, ...rest }, children as never),
  };
});

import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { clearRecovery, hasRecovery, markRecovery } from "@/lib/recovery";
import { useUi, toast } from "@/lib/stores/ui";

const GOOD = "N3w!Passw0rdXY";

function jwt(amr: { method: string }[] | undefined): string {
  const b64 = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({})}.${b64(amr ? { amr } : {})}.sig`;
}
const withSession = (token: string | null): void => {
  auth.getSession.mockResolvedValue({ data: { session: token ? { access_token: token } : null } });
};

const field = (name: string): HTMLInputElement => screen.getByLabelText(name) as HTMLInputElement;
const confirmButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  clearRecovery();
  auth.signOut.mockResolvedValue({ error: null });
});

describe("ResetPasswordForm: access guard (AUTH-R1)", () => {
  it("sends the person to Forgot password without a recovery marker", async () => {
    withSession(jwt([{ method: "otp" }]));
    render(<ResetPasswordForm />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/forgot-password?notice=verify"),
    );
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("sends the person away when there is a marker but no session", async () => {
    markRecovery();
    withSession(null);
    render(<ResetPasswordForm />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/forgot-password?notice=verify"),
    );
    expect(hasRecovery()).toBe(false);
  });

  it("sends the person away when the session came from a password login, not the code", async () => {
    markRecovery();
    withSession(jwt([{ method: "password" }]));
    render(<ResetPasswordForm />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/forgot-password?notice=verify"),
    );
  });

  it("shows nothing but a status while checking", () => {
    markRecovery();
    auth.getSession.mockReturnValue(new Promise(() => undefined));
    render(<ResetPasswordForm />);
    expect(screen.getByRole("status", { name: "Checking your reset session" })).toBeTruthy();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("renders the form with a recovery marker and an OTP session", async () => {
    markRecovery();
    withSession(jwt([{ method: "otp" }]));
    render(<ResetPasswordForm />);
    await screen.findByLabelText("New password");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("renders the form when the token has no readable amr claim", async () => {
    markRecovery();
    withSession(jwt(undefined));
    render(<ResetPasswordForm />);
    await screen.findByLabelText("New password");
  });
});

describe("ResetPasswordForm: submit", () => {
  async function ready(): Promise<void> {
    markRecovery();
    withSession(jwt([{ method: "otp" }]));
    render(<ResetPasswordForm />);
    await screen.findByLabelText("New password");
  }

  it("keeps Confirm disabled until the password is valid and matches", async () => {
    await ready();
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    expect(confirmButton().disabled).toBe(false);
  });

  it("shows the live checklist", async () => {
    await ready();
    expect(screen.getByRole("list", { name: "Password requirements" })).toBeTruthy();
  });

  it("updates the password, ends every session, and goes to login with a notice", async () => {
    auth.updateUser.mockResolvedValue({ data: {}, error: null });
    await ready();
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?reset=1"));
    expect(auth.updateUser).toHaveBeenCalledWith({ password: GOOD });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(hasRecovery()).toBe(false);
  });

  it("clears stored UI state after a successful reset", async () => {
    auth.updateUser.mockResolvedValue({ data: {}, error: null });
    await ready();
    toast("info", "left over");
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?reset=1"));
    expect(useUi.getState().toasts).toEqual([]);
  });

  it("does not claim success when the update failed, and stays on the page", async () => {
    auth.updateUser.mockResolvedValue({
      data: null,
      error: { status: 422, code: "same_password", message: "x" },
    });
    await ready();
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    await screen.findByText("Choose a password you have not used before.");
    expect(router.replace).not.toHaveBeenCalledWith("/login?reset=1");
    expect(auth.signOut).not.toHaveBeenCalledWith({ scope: "global" });
  });

  it("offers Start again when the recovery session has expired", async () => {
    auth.updateUser.mockResolvedValue({
      data: null,
      error: { status: 401, code: "session_not_found", message: "x" },
    });
    await ready();
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    await screen.findByText("This reset session has expired. Start again.");
    expect(screen.getByRole("link", { name: "Start again" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
  });

  it("tells the person what to do when the response was lost", async () => {
    auth.updateUser.mockRejectedValue(new TypeError("Failed to fetch"));
    await ready();
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    await screen.findByText(/Could not reach Lumia AI/);
    expect(screen.getByRole("alert").textContent).toContain(
      "try logging in with your new password",
    );
  });

  it("prevents a double submit", async () => {
    let finish: (v: unknown) => void = () => undefined;
    auth.updateUser.mockReturnValue(new Promise((r) => (finish = r)));
    await ready();
    fireEvent.change(field("New password"), { target: { value: GOOD } });
    fireEvent.change(field("Confirm password"), { target: { value: GOOD } });
    fireEvent.click(confirmButton());
    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    finish({ data: {}, error: null });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?reset=1"));
  });
});

describe("ResetPasswordForm: leaving (AUTH-R8, best effort)", () => {
  it("ends the recovery session when the page is left without submitting", async () => {
    markRecovery();
    withSession(jwt([{ method: "otp" }]));
    const { unmount } = render(<ResetPasswordForm />);
    await screen.findByLabelText("New password");
    unmount();
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" }));
    expect(hasRecovery()).toBe(false);
  });

  it("ends it on pagehide too", async () => {
    markRecovery();
    withSession(jwt([{ method: "otp" }]));
    render(<ResetPasswordForm />);
    await screen.findByLabelText("New password");
    window.dispatchEvent(new Event("pagehide"));
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
