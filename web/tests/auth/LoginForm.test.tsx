import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/login" }));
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

import { LoginForm } from "@/components/auth/LoginForm";

function fill(email: string, password: string): void {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
}
const submit = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Login" }));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("LoginForm", () => {
  it("validates before any request and focuses the first invalid field", () => {
    render(<LoginForm />);
    submit();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBe(2);
    expect(document.activeElement).toBe(screen.getByLabelText("Email"));
  });

  it("focuses the password field when only it is missing", () => {
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    submit();
    expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  });

  it("shows one generic message for a wrong password, keeps the email, clears the password", async () => {
    auth.signInWithPassword.mockResolvedValue({
      error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
    });
    render(<LoginForm />);
    fill("ada@example.com", "Wrong1!pass");
    submit();
    await screen.findByText("Incorrect email or password.");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("ada@example.com");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Password").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  });

  it("shows the same message for an unknown email as for a wrong password", async () => {
    auth.signInWithPassword.mockResolvedValue({
      error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
    });
    render(<LoginForm />);
    fill("nobody@example.com", "Whatever1!");
    submit();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Incorrect email or password.",
    );
  });

  it("normalises the email before signing in", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    render(<LoginForm />);
    fill("  Ada@Example.COM ", "Right1!pass");
    submit();
    await waitFor(() => expect(auth.signInWithPassword).toHaveBeenCalled());
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "ada@example.com",
      password: "Right1!pass",
    });
  });

  it("goes to Chat after success", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    render(<LoginForm />);
    fill("ada@example.com", "Right1!pass");
    submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/chat"));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("returns to an allow-listed next path", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    render(<LoginForm next="/courses/12?tab=notes" />);
    fill("ada@example.com", "Right1!pass");
    submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/courses/12?tab=notes"));
  });

  it.each(["//evil.example", "https://evil.example", "/admin", "javascript:alert(1)"])(
    "ignores the unsafe next value %j",
    async (next) => {
      auth.signInWithPassword.mockResolvedValue({ error: null });
      render(<LoginForm next={next} />);
      fill("ada@example.com", "Right1!pass");
      submit();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/chat"));
    },
  );

  it("offers to resend verification for an unverified account, without logging in", async () => {
    auth.signInWithPassword.mockResolvedValue({
      error: { status: 400, code: "email_not_confirmed", message: "Email not confirmed" },
    });
    render(<LoginForm />);
    fill("ada@example.com", "Right1!pass");
    submit();
    await screen.findByText("Please verify your email to continue.");
    expect(screen.getByRole("button", { name: /Resend verification email/ })).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("reports rate limiting as such", async () => {
    auth.signInWithPassword.mockResolvedValue({
      error: { status: 429, code: "over_request_rate_limit", message: "x" },
    });
    render(<LoginForm />);
    fill("ada@example.com", "Right1!pass");
    submit();
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(screen.queryByText("Incorrect email or password.")).toBeNull();
  });

  it("reports a network failure as such", async () => {
    auth.signInWithPassword.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm />);
    fill("ada@example.com", "Right1!pass");
    submit();
    await screen.findByText(/Could not reach Lumia AI/);
  });

  it("prevents a double submit", async () => {
    let finish: (v: unknown) => void = () => undefined;
    auth.signInWithPassword.mockReturnValue(new Promise((r) => (finish = r)));
    render(<LoginForm />);
    fill("ada@example.com", "Right1!pass");
    submit();
    submit();
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    finish({ error: null });
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });

  it("masks the password by default and can show it", () => {
    render(<LoginForm />);
    const input = screen.getByLabelText("Password") as HTMLInputElement;
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: /Show/ }));
    expect(input.type).toBe("text");
  });

  it("shows notices from the address", () => {
    const { rerender } = render(<LoginForm notice="verified" />);
    expect(screen.getByRole("status").textContent).toContain("Your email is confirmed");
    rerender(<LoginForm notice="reset" />);
    expect(screen.getByRole("status").textContent).toContain("Password updated. Please log in.");
    rerender(<LoginForm notice="expired" />);
    expect(screen.getByRole("status").textContent).toContain("session expired");
    rerender(<LoginForm notice="link" />);
    expect(screen.getByRole("alert").textContent).toContain("expired or was already used");
  });

  it("links to sign-up and forgot password", () => {
    render(<LoginForm />);
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
    expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/signup");
  });
});
