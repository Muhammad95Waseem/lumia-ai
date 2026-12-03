// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveTurn } from "@/components/chat/LiveTurn";
import { CardRow } from "@/components/chat/ResultCards";
import { useChat } from "@/lib/stores/chat";
import { infoFromCode } from "@/lib/chat/errors";
import { card, donePayload } from "./helpers";

vi.mock("next/link", () => ({
  default: (p: { href: string; className?: string; children?: ReactNode }) => (
    <a href={p.href} className={p.className}>
      {p.children}
    </a>
  ),
}));
vi.mock("@/components/markdown/MarkdownView", () => ({
  MarkdownView: (p: { text: string }) => <p>{p.text}</p>,
}));

const view = { showUser: false, showReply: true, settled: false };
const noop = () => undefined;

function seed(done: ReturnType<typeof donePayload>, content = "Teach me bubble sort"): void {
  act(() => {
    useChat.getState().startTurn("s1", {
      sessionId: "s1",
      clientMessageId: "c1",
      content,
      modes: ["code", "quiz"],
    });
    useChat.getState().dispatchTurn("s1", { type: "done", payload: done });
  });
}

function renderTurn(
  handlers: {
    onRetryMode?: (m: string[], t: string) => void;
    onOffer?: (m: string[], t: string) => void;
    onRetry?: () => void;
  } = {},
) {
  return render(
    <LiveTurn
      turnKey="s1"
      view={view}
      sessionId="s1"
      courseJobs={{}}
      onRetry={handlers.onRetry ?? noop}
      onRetryMode={handlers.onRetryMode ?? noop}
      onOffer={handlers.onOffer ?? noop}
      onFocusInput={noop}
    />,
  );
}

describe("result cards (CHAT-12)", () => {
  afterEach(cleanup);

  it("links each card to its page", () => {
    render(<CardRow cards={[card("task", "t"), card("quiz", "q")]} courseJobs={{}} />);
    expect(screen.getByRole("link", { name: /Open in Sandbox/ }).getAttribute("href")).toBe(
      "/sandbox",
    );
    expect(screen.getByRole("link", { name: /Open Quiz/ }).getAttribute("href")).toBe("/quiz");
  });

  it("an expired or replaced card has no link and says so", () => {
    render(
      <CardRow
        cards={[card("task", "t", { state: "expired" }), card("quiz", "q", { state: "replaced" })]}
        courseJobs={{}}
      />,
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getAllByText("No longer available")).toHaveLength(2);
  });

  it("shows nothing for an empty list", () => {
    const { container } = render(<CardRow cards={[]} courseJobs={{}} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("Code and Quiz together (acceptance 3, CHAT-16)", () => {
  beforeEach(() => useChat.getState().reset());
  afterEach(cleanup);

  it("shows both cards when both are generated", () => {
    seed(donePayload({ cards: [card("task"), card("quiz")] }));
    renderTurn();
    expect(screen.getByRole("link", { name: /Open in Sandbox/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Quiz/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
  });

  it("when Code fails the quiz still shows and Code offers Retry with the original prompt", () => {
    seed(
      donePayload({
        cards: [card("quiz")],
        errors: [{ mode: "code", code: "ai_busy", message: "AI is busy." }],
      }),
    );
    const onRetryMode = vi.fn();
    renderTurn({ onRetryMode });
    expect(screen.getByRole("link", { name: /Open Quiz/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open in Sandbox/ })).toBeNull();
    expect(screen.getByText(/The coding task couldn’t be generated/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Retry code/ }));
    expect(onRetryMode).toHaveBeenCalledWith(["code"], "Teach me bubble sort");
  });

  it("the failure panel disappears once the retry succeeded", () => {
    seed(
      donePayload({
        cards: [card("quiz")],
        errors: [{ mode: "code", code: "ai_busy", message: "busy" }],
      }),
    );
    renderTurn();
    expect(screen.getByRole("button", { name: /Retry code/ })).toBeTruthy();
    act(() => useChat.getState().genDone("s1", ["code"], { cards: [card("task")], errors: [] }));
    expect(screen.queryByRole("button", { name: /Retry code/ })).toBeNull();
  });

  it("disables Retry while the retry is running", () => {
    seed(
      donePayload({
        cards: [card("quiz")],
        errors: [{ mode: "code", code: "ai_busy", message: "busy" }],
      }),
    );
    renderTurn();
    act(() => void useChat.getState().genStart("s1", ["code"]));
    expect(screen.getByRole("button", { name: /Retry code/ }).hasAttribute("disabled")).toBe(true);
  });

  it("offers to generate what the user asked for in text, and the clarifying quick replies", () => {
    seed(
      donePayload({ offer: { modes: ["quiz"], topic: "sql joins" }, clarify: { modes: ["code"] } }),
    );
    const onOffer = vi.fn();
    renderTurn({ onOffer });
    fireEvent.click(screen.getByRole("button", { name: "Generate this quiz?" }));
    expect(onOffer).toHaveBeenCalledWith(["quiz"], "sql joins");
    fireEvent.click(screen.getByRole("button", { name: "Turn modes off and chat" }));
    expect(useChat.getState().modes).toEqual([]);
  });
});

describe("a failed reply (acceptance 4)", () => {
  beforeEach(() => useChat.getState().reset());
  afterEach(cleanup);

  it("keeps the partial text, says what happened and offers Retry", () => {
    act(() => {
      useChat
        .getState()
        .startTurn("s1", { sessionId: "s1", clientMessageId: "c1", content: "q", modes: [] });
      useChat.getState().dispatchTurn("s1", { type: "tokens", text: "Partial answer" });
      useChat
        .getState()
        .dispatchTurn("s1", { type: "error", error: infoFromCode("ai_unavailable") });
    });
    const onRetry = vi.fn();
    renderTurn({ onRetry });
    expect(screen.getByText("Partial answer")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("The AI service isn’t responding");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("marks a stopped reply", () => {
    act(() => {
      useChat
        .getState()
        .startTurn("s1", { sessionId: "s1", clientMessageId: "c1", content: "q", modes: [] });
      useChat.getState().dispatchTurn("s1", { type: "tokens", text: "Half" });
      useChat.getState().dispatchTurn("s1", { type: "stop" });
    });
    renderTurn();
    expect(screen.getByText("Half")).toBeTruthy();
    expect(screen.getByText("Stopped")).toBeTruthy();
  });
});
