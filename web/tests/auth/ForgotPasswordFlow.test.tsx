import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ resetPasswordForEmail: vi.fn(), verifyOtp: vi.fn() }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/forgot-password",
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

import { ForgotPasswordFlow } from "@/components/auth/ForgotPasswordFlow";
import { clearRecovery, hasRecovery } from "@/lib/recovery";

const EMAIL = "ada@example.com";
const field = (name: string): HTMLInputElement => screen.getByLabelText(name) as HTMLInputElement;
const button = (name: string | RegExp): HTMLButtonElement =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

async function reachCodeStage(): Promise<void> {
  auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  fireEvent.change(field("Email"), { target: { value: EMAIL } });
  fireEvent.click(button("Send OTP"));
  await screen.findByLabelText("One-time code");
}

async function enterCode(code: string): Promise<void> {
  fireEvent.change(field("One-time code"), { target: { value: code } });
  fireEvent.click(button("Confirm"));
}

beforeEach(() => {
  vi.clearAllMocks();
  clearRecovery();
});

describe("ForgotPasswordFlow: stage 1", () => {
  it("asks only for the email", () => {
    render(<ForgotPasswordFlow />);
    expect(field("Email")).toBeTruthy();
    expect(button("Send OTP")).toBeTruthy();
    expect(screen.queryByLabelText("One-time code")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to login" }).getAttribute("href")).toBe("/login");
  });

  it("validates the email without calling the service", () => {
    render(<ForgotPasswordFlow />);
    fireEvent.change(field("Email"), { target: { value: "nope" } });
    fireEvent.click(button("Send OTP"));
    expect(screen.getByRole("alert").textContent).toContain("valid email");
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("explains why the person was sent back from the reset page", () => {
    render(<ForgotPasswordFlow notice="verify" />);
    expect(screen.getByRole("status").textContent).toContain("Please verify your email first.");
  });

  it("moves to the code stage with the generic message, locked email and a resend cooldown", async () => {
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(EMAIL);
    expect(screen.getByRole("status").textContent).toContain("If an account exists for this email");
    expect(field("Email").readOnly).toBe(true);
    expect(document.activeElement).toBe(field("One-time code"));
    // The cooldown is read in an effect after the stage change, so wait for it to render.
    await waitFor(() => expect(button(/Resend OTP/).disabled).toBe(true));
    expect(button(/Resend OTP/).textContent).toMatch(/in \d+ s/);
  });

  it("stays on the email stage when the service rejects the request (never claims a code was sent)", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: { status: 429, code: "over_email_send_rate_limit", message: "x" },
    });
    render(<ForgotPasswordFlow />);
    fireEvent.change(field("Email"), { target: { value: EMAIL } });
    fireEvent.click(button("Send OTP"));
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(screen.queryByLabelText("One-time code")).toBeNull();
    expect(screen.queryByText(/If an account exists/)).toBeNull();
  });

  it("reports an unauthorised recipient and stays", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: { status: 400, message: "Email address not authorized" },
    });
    render(<ForgotPasswordFlow />);
    fireEvent.change(field("Email"), { target: { value: EMAIL } });
    fireEvent.click(button("Send OTP"));
    await screen.findByText(/not authorized to receive messages/);
    expect(screen.queryByLabelText("One-time code")).toBeNull();
  });

  it("reports a delivery failure and stays", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: { status: 500, message: "Error sending recovery email" },
    });
    render(<ForgotPasswordFlow />);
    fireEvent.change(field("Email"), { target: { value: EMAIL } });
    fireEvent.click(button("Send OTP"));
    await screen.findByText(/We could not send the email/);
    expect(screen.queryByLabelText("One-time code")).toBeNull();
  });
});

describe("ForgotPasswordFlow: code stage", () => {
  it("accepts digits only, at most six", async () => {
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    fireEvent.change(field("One-time code"), { target: { value: "12a3-45 678" } });
    expect(field("One-time code").value).toBe("123456");
    expect(field("One-time code").getAttribute("autocomplete")).toBe("one-time-code");
    expect(field("One-time code").getAttribute("inputmode")).toBe("numeric");
  });

  it("rejects an incomplete code locally", async () => {
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await enterCode("123");
    expect(screen.getByRole("alert").textContent).toContain("6-digit");
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("verifies a recovery code, sets the marker and goes to the reset page", async () => {
    auth.verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await enterCode("123456");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/reset-password"));
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: EMAIL,
      token: "123456",
      type: "recovery",
    });
    expect(hasRecovery()).toBe(true);
  });

  it("shows the PRD message for a wrong code and clears the field", async () => {
    auth.verifyOtp.mockResolvedValue({
      data: null,
      error: { status: 400, code: "otp_invalid", message: "Token has expired or is invalid" },
    });
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await enterCode("111111");
    await screen.findByText("Incorrect or expired code.");
    await waitFor(() => expect(field("One-time code").value).toBe(""));
    expect(router.replace).not.toHaveBeenCalled();
    expect(hasRecovery()).toBe(false);
  });

  it("locks the code after five wrong attempts and requires a resend (AUTH-F5)", async () => {
    auth.verifyOtp.mockResolvedValue({
      data: null,
      error: { status: 400, code: "otp_invalid", message: "bad" },
    });
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    for (let i = 1; i <= 5; i++) {
      // The field is locked while a check runs and is cleared and unlocked afterwards.
      await waitFor(() => expect(field("One-time code").disabled).toBe(false));
      await enterCode("111111");
      await waitFor(() => expect(auth.verifyOtp).toHaveBeenCalledTimes(i));
    }
    await screen.findByText("Too many incorrect codes. Send a new code.");
    expect(field("One-time code").disabled).toBe(true);
    expect(button("Confirm").disabled).toBe(true);
  });

  it("does not use up an attempt when the request itself fails", async () => {
    auth.verifyOtp.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await enterCode("123456");
    await screen.findByText(/Could not reach Lumia AI/);
    expect(window.sessionStorage.getItem(`lumia:otp-attempts:${EMAIL}`)).toBeNull();
  });

  it("distinguishes an expired code", async () => {
    auth.verifyOtp.mockResolvedValue({
      data: null,
      error: { status: 403, code: "otp_expired", message: "expired" },
    });
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await enterCode("123456");
    await screen.findByText(/expired or was already used/);
  });

  it("never stores the code, only the email, so a refresh restores the stage (AUTH-F8)", async () => {
    const { unmount } = render(<ForgotPasswordFlow />);
    await reachCodeStage();
    fireEvent.change(field("One-time code"), { target: { value: "654321" } });
    const stored = Object.keys(window.sessionStorage).map((k) => window.sessionStorage.getItem(k));
    expect(stored.join("|")).not.toContain("654321");
    unmount();
    render(<ForgotPasswordFlow />);
    await screen.findByLabelText("One-time code");
    expect(field("Email").value).toBe(EMAIL);
  });

  it("Back to login forgets the pending email", async () => {
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    fireEvent.click(screen.getByRole("link", { name: "Back to login" }));
    expect(window.sessionStorage.getItem("lumia:recovery-email")).toBeNull();
  });
});

describe("ForgotPasswordFlow: resend", () => {
  function restoreWithoutCooldown(): void {
    window.sessionStorage.setItem("lumia:recovery-email", EMAIL);
  }

  it("resends when the cooldown is over, clears attempts and starts a new cooldown", async () => {
    restoreWithoutCooldown();
    window.sessionStorage.setItem(`lumia:otp-attempts:${EMAIL}`, "3");
    auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    render(<ForgotPasswordFlow />);
    await screen.findByLabelText("One-time code");
    const resend = button("Resend OTP");
    expect(resend.disabled).toBe(false);
    fireEvent.click(resend);
    await screen.findByText(/We sent a new code/);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(EMAIL);
    expect(window.sessionStorage.getItem(`lumia:otp-attempts:${EMAIL}`)).toBeNull();
    await waitFor(() => expect(button(/Resend OTP in/).disabled).toBe(true));
  });

  it("does not call the service while the cooldown runs", async () => {
    render(<ForgotPasswordFlow />);
    await reachCodeStage();
    await waitFor(() => expect(button(/Resend OTP/).disabled).toBe(true));
    auth.resetPasswordForEmail.mockClear();
    fireEvent.click(button(/Resend OTP/));
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("stops after five resends in an hour (UX guard)", async () => {
    restoreWithoutCooldown();
    const now = Date.now();
    window.sessionStorage.setItem(
      `lumia:resends:recovery:${EMAIL}`,
      JSON.stringify([now - 5000, now - 4000, now - 3000, now - 2000, now - 1000]),
    );
    render(<ForgotPasswordFlow />);
    await screen.findByLabelText("One-time code");
    fireEvent.click(button("Resend OTP"));
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("does not report a resend that the service rejected", async () => {
    restoreWithoutCooldown();
    auth.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: { status: 429, message: "rate limit" },
    });
    render(<ForgotPasswordFlow />);
    await screen.findByLabelText("One-time code");
    fireEvent.click(button("Resend OTP"));
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(screen.queryByText(/We sent a new code/)).toBeNull();
    expect(button("Resend OTP").disabled).toBe(false);
  });
});
