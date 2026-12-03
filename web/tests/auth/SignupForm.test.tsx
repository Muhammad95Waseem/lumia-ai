import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signUp: vi.fn(), resend: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));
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

import { SignupForm } from "@/components/auth/SignupForm";

const GOOD = "Str0ng!Passw0rd";

function label(text: string): HTMLInputElement {
  return screen.getByLabelText(text) as HTMLInputElement;
}
function type(text: string, value: string): void {
  fireEvent.change(label(text), { target: { value } });
}
function fillAll(overrides: Partial<Record<string, string>> = {}): void {
  type("First name", overrides.first ?? "Ada");
  type("Last name", overrides.last ?? "Lovelace");
  type("Email", overrides.email ?? "Ada@Example.com");
  type("Create password", overrides.password ?? GOOD);
  type("Confirm password", overrides.confirm ?? GOOD);
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the Terms/ }));
}
const register = (): HTMLButtonElement =>
  screen.getByRole("button", { name: "Register" }) as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SignupForm", () => {
  it("keeps Register disabled until every field is valid and terms are accepted", () => {
    render(<SignupForm />);
    expect(register().disabled).toBe(true);
    fillAll();
    expect(register().disabled).toBe(false);
  });

  it("stays disabled without the terms checkbox", () => {
    render(<SignupForm />);
    fillAll();
    fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the Terms/ }));
    expect(register().disabled).toBe(true);
  });

  it("shows the live password checklist, updating as the person types", () => {
    render(<SignupForm />);
    const list = screen.getByRole("list", { name: "Password requirements" });
    expect(list.textContent).toContain("(not met)");
    type("Create password", GOOD);
    expect(list.textContent).not.toContain("(not met)");
    expect(list.textContent).toContain("(met)");
  });

  it("describes the password field by the checklist", () => {
    render(<SignupForm />);
    const input = label("Create password");
    const list = screen.getByRole("list", { name: "Password requirements" });
    expect((input.getAttribute("aria-describedby") ?? "").split(" ")).toContain(list.id);
  });

  it("validates names on blur with the PRD message", () => {
    render(<SignupForm />);
    type("First name", "R2D2");
    fireEvent.blur(label("First name"));
    expect(screen.getByRole("alert").textContent).toContain(
      "Names can contain letters, spaces, hyphens and apostrophes.",
    );
  });

  it("accepts Unicode names", () => {
    render(<SignupForm />);
    fillAll({ first: "Zoë", last: "عائشہ" });
    expect(register().disabled).toBe(false);
  });

  it("shows a mismatch error on the confirmation field", () => {
    render(<SignupForm />);
    type("Create password", GOOD);
    type("Confirm password", "Different1!");
    fireEvent.blur(label("Confirm password"));
    expect(screen.getByText("The passwords do not match.")).toBeTruthy();
  });

  it("does not trim or alter the password it sends", async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: null });
    render(<SignupForm />);
    fillAll({ password: ` ${GOOD} `, confirm: ` ${GOOD} ` });
    fireEvent.click(register());
    await waitFor(() => expect(auth.signUp).toHaveBeenCalled());
    expect((auth.signUp.mock.calls[0] as [{ password: string }])[0].password).toBe(` ${GOOD} `);
  });

  it("sends normalised email and the metadata the profile trigger needs (A6)", async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: null });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await waitFor(() => expect(auth.signUp).toHaveBeenCalledTimes(1));
    const arg = auth.signUp.mock.calls[0]?.[0] as {
      email: string;
      options: { data: Record<string, string>; emailRedirectTo: string };
    };
    expect(arg.email).toBe("ada@example.com");
    expect(arg.options.data).toEqual({
      first_name: "Ada",
      last_name: "Lovelace",
      terms_version: "2026-11-10",
    });
    expect(arg.options.emailRedirectTo).toMatch(/\/auth\/confirm$/);
  });

  it("shows Check your email after success, with the address and a resend control", async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: null });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByRole("heading", { name: "Check your email" });
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    const resend = screen.getByRole("button", {
      name: /Resend verification email/,
    }) as HTMLButtonElement;
    // The 60 s cooldown started with the first email; the hook reads it in an effect, so wait for it.
    await waitFor(() => expect(resend.disabled).toBe(true));
    expect(resend.textContent).toMatch(/in \d+ s/);
  });

  it("does not reveal that an address is already registered (AUTH-S4)", async () => {
    auth.signUp.mockResolvedValue({
      data: {},
      error: { status: 422, code: "user_already_exists", message: "User already registered" },
    });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByRole("heading", { name: "Check your email" });
    expect(document.body.textContent).not.toMatch(/already/i);
  });

  it("reports rate limiting and stays on the form", async () => {
    auth.signUp.mockResolvedValue({
      data: {},
      error: { status: 429, code: "over_email_send_rate_limit", message: "x" },
    });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
    expect((label("Email") as HTMLInputElement).value).toBe("Ada@Example.com");
  });

  it("reports an unauthorised recipient", async () => {
    auth.signUp.mockResolvedValue({
      data: {},
      error: { status: 400, message: "Email address not authorized" },
    });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByText(/not authorized to receive messages/);
  });

  it("never says the email was sent when sending failed", async () => {
    auth.signUp.mockResolvedValue({
      data: {},
      error: {
        status: 500,
        code: "unexpected_failure",
        message: "Error sending confirmation email",
      },
    });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByText(/We could not send the email/);
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
  });

  it("reports a network failure", async () => {
    auth.signUp.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByText(/Could not reach Lumia AI/);
  });

  it("lets the person go back and use a different email", async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: null });
    render(<SignupForm />);
    fillAll();
    fireEvent.click(register());
    await screen.findByRole("heading", { name: "Check your email" });
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(screen.getByRole("heading", { name: "Create your account" })).toBeTruthy();
  });

  it("states that chat and code go to the AI provider and links the legal pages", () => {
    render(<SignupForm />);
    expect(document.body.textContent).toContain("Gemini");
    expect(screen.getByRole("link", { name: "Terms of Service" }).getAttribute("target")).toBe(
      "_blank",
    );
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("rel")).toContain(
      "noopener",
    );
  });

  it("shows the deletion notice after an account was deleted", () => {
    render(<SignupForm deleted />);
    expect(screen.getByRole("status").textContent).toBe("Your account has been deleted.");
  });
});
