// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptInput } from "@/components/chat/PromptInput";
import { MAX_PROMPT_LENGTH } from "@/lib/chat/prefill";
import { useChat } from "@/lib/stores/chat";

function setup(props: { live?: boolean; blocked?: boolean } = {}) {
  const onSend = vi.fn();
  const onStop = vi.fn();
  const inputRef = createRef<HTMLTextAreaElement>();
  render(
    <PromptInput
      live={props.live ?? false}
      quota={{ blocked: props.blocked ?? false, text: null }}
      inputRef={inputRef}
      onSend={onSend}
      onStop={onStop}
    />,
  );
  return {
    onSend,
    onStop,
    input: screen.getByRole("textbox", { name: "Ask Lumia" }) as HTMLTextAreaElement,
  };
}
const type = (input: HTMLTextAreaElement, text: string) =>
  fireEvent.change(input, { target: { value: text } });
const send = () => screen.getByRole("button", { name: "Send" });

describe("prompt input (CHAT-1)", () => {
  beforeEach(() => useChat.getState().reset());
  afterEach(cleanup);

  it("Enter sends, Shift+Enter does not", () => {
    const { input, onSend } = setup();
    type(input, "hello");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("does not send an empty or whitespace message and says why when tapped", () => {
    const { input, onSend } = setup();
    expect(send().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(send());
    expect(screen.getByText("Type a question first.")).toBeTruthy();
    type(input, "   ");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    type(input, "x");
    expect(send().getAttribute("aria-disabled")).toBe("false");
  });

  it("shows the counter from 90% of the limit", () => {
    const { input } = setup();
    type(input, "a".repeat(Math.ceil(MAX_PROMPT_LENGTH * 0.9) - 1));
    expect(screen.queryByText(/\/ 4,000/)).toBeNull();
    type(input, "a".repeat(Math.ceil(MAX_PROMPT_LENGTH * 0.9)));
    expect(screen.getByText("3,600 / 4,000")).toBeTruthy();
  });

  it("rejects a message over the limit with guidance and never truncates it", () => {
    const { input, onSend } = setup();
    const long = "a".repeat(MAX_PROMPT_LENGTH + 1);
    type(input, long);
    expect(input.value).toBe(long);
    expect(screen.getByText(/up to 4,000 characters/)).toBeTruthy();
    expect(send().getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send while a reply is being received, and offers Stop instead", () => {
    const { input, onSend, onStop } = setup({ live: true });
    type(input, "next question");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("blocks sending at the limit", () => {
    const { input, onSend } = setup({ blocked: true });
    type(input, "hello");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("shows chips and the 'Will generate' line for the active modes, and a chip removes its mode", () => {
    setup();
    act(() => {
      useChat.getState().toggleMode("code");
      useChat.getState().toggleMode("quiz");
    });
    expect(screen.getByText("Will generate: coding task + quiz")).toBeTruthy();
    expect(screen.getAllByText(/Code|Quiz/).length).toBeGreaterThan(1);
    act(() => useChat.getState().toggleMode("code"));
    expect(screen.getByText("Will generate: quiz")).toBeTruthy();
  });

  it("is filled from outside without sending (prefill)", () => {
    const { input, onSend } = setup();
    act(() => useChat.getState().setDraft("Quiz me on SQL joins"));
    expect(input.value).toBe("Quiz me on SQL joins");
    expect(onSend).not.toHaveBeenCalled();
  });
});
