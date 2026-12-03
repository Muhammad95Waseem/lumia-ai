import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  signIn: vi.fn(),
  api: vi.fn(),
  endLocalSession: vi.fn(),
  hardNavigate: vi.fn(),
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { signInWithPassword: m.signIn } }),
}));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  api: m.api,
}));
vi.mock("@/lib/logout", () => ({ endLocalSession: m.endLocalSession }));
vi.mock("@/lib/navigate", () => ({ hardNavigate: m.hardNavigate }));

import { DeleteAccountDialog } from "@/components/shell/DeleteAccountDialog";
import { ApiError } from "@/lib/api";

const EMAIL = "aisha@example.com";

function setup(onClose = vi.fn()) {
  render(<DeleteAccountDialog open email={EMAIL} onClose={onClose} />);
  return onClose;
}
function password(): HTMLInputElement {
  return document.getElementById("delete-password") as HTMLInputElement;
}
function confirmBox(): HTMLInputElement {
  return document.getElementById("delete-confirm") as HTMLInputElement;
}
function deleteButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Delete account" }) as HTMLButtonElement;
}
function fill(pw = "Correct#Horse1", word = "DELETE"): void {
  fireEvent.change(password(), { target: { value: pw } });
  fireEvent.change(confirmBox(), { target: { value: word } });
}
async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.click(deleteButton());
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.signIn.mockResolvedValue({ data: {}, error: null });
  m.api.mockResolvedValue(undefined);
  m.endLocalSession.mockResolvedValue({ revoked: true });
});

describe("DeleteAccountDialog", () => {
  it("starts with focus on Cancel", () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("states what is deleted", () => {
    setup();
    const text = screen.getByRole("dialog").textContent ?? "";
    expect(text).toContain("cannot be undone");
    expect(text).toContain("within 30 days");
    expect(text).toContain("Your courses and course progress");
  });

  it("keeps Delete disabled until a password and the exact word DELETE are entered", () => {
    setup();
    expect(deleteButton().disabled).toBe(true);
    fill("pw", "delete");
    expect(deleteButton().disabled).toBe(true);
    fill("pw", "DELETE ");
    expect(deleteButton().disabled).toBe(true);
    fill("", "DELETE");
    expect(deleteButton().disabled).toBe(true);
    fill("pw", "DELETE");
    expect(deleteButton().disabled).toBe(false);
  });

  it("re-authenticates, deletes, ends the local session and goes to sign up", async () => {
    setup();
    fill();
    await submit();
    await waitFor(() => expect(m.hardNavigate).toHaveBeenCalledWith("/signup?deleted=1"));
    expect(m.signIn).toHaveBeenCalledWith({ email: EMAIL, password: "Correct#Horse1" });
    expect(m.api).toHaveBeenCalledWith("/v1/account", {
      method: "DELETE",
      body: { confirmation: "DELETE" },
    });
    expect(m.endLocalSession).toHaveBeenCalledTimes(1);
    expect(m.signIn.mock.invocationCallOrder[0]).toBeLessThan(
      m.api.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("shows an inline error and deletes nothing when the password is wrong", async () => {
    m.signIn.mockResolvedValue({
      data: {},
      error: { status: 400, code: "invalid_credentials", message: "x" },
    });
    setup();
    fill();
    await submit();
    await screen.findByText("Incorrect password.");
    expect(m.api).not.toHaveBeenCalled();
    expect(m.hardNavigate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(password());
  });

  it("reports rate limiting during re-authentication without deleting", async () => {
    m.signIn.mockResolvedValue({
      data: {},
      error: { status: 429, code: "over_request_rate_limit", message: "x" },
    });
    setup();
    fill();
    await submit();
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
    expect(m.api).not.toHaveBeenCalled();
  });

  it("says the account was not deleted when the server fails", async () => {
    m.api.mockRejectedValue(new ApiError(500, "internal_error", "boom"));
    setup();
    fill();
    await submit();
    await screen.findByText(/It has not been deleted/);
    expect(m.endLocalSession).not.toHaveBeenCalled();
    expect(m.hardNavigate).not.toHaveBeenCalled();
  });

  it("does not claim success or failure when the connection is lost", async () => {
    m.api.mockRejectedValue(new ApiError(0, "network_error", "offline"));
    setup();
    fill();
    await submit();
    await screen.findByText(/could not confirm the deletion/);
    expect(screen.queryByText(/It has not been deleted/)).toBeNull();
    expect(m.hardNavigate).not.toHaveBeenCalled();
  });

  it("reports an API rate limit as such", async () => {
    m.api.mockRejectedValue(new ApiError(429, "rate_limited", "slow down"));
    setup();
    fill();
    await submit();
    await screen.findByText("Too many attempts. Wait a few minutes and try again.");
  });

  it("ignores Escape while a request is running", async () => {
    let finish: (v?: unknown) => void = () => undefined;
    m.api.mockReturnValue(new Promise((r) => (finish = r)));
    const onClose = setup();
    fill();
    await submit();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
  });

  it("sends one request when Enter is pressed twice quickly", async () => {
    let finish: (v?: unknown) => void = () => undefined;
    m.api.mockReturnValue(new Promise((r) => (finish = r)));
    setup();
    fill();
    await act(async () => {
      fireEvent.keyDown(confirmBox(), { key: "Enter" });
      fireEvent.keyDown(confirmBox(), { key: "Enter" });
    });
    expect(m.signIn).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("Cancel closes without calling anything", () => {
    const onClose = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(m.signIn).not.toHaveBeenCalled();
  });
});
