// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ModeToggles } from "@/components/chat/ModeToggles";
import { useChat } from "@/lib/stores/chat";

const HINT = "Course can’t be combined with Code or Quiz.";
const toggle = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const pressed = (name: string) => toggle(name).getAttribute("aria-pressed");
const disabled = (name: string) => toggle(name).getAttribute("aria-disabled");

describe("mode toggles (CHAT-10)", () => {
  beforeEach(() => {
    useChat.getState().reset();
    render(<ModeToggles />);
  });
  afterEach(cleanup);

  it("starts with every mode off and exposes the state with aria-pressed", () => {
    expect(["Course", "Quiz", "Code"].map(pressed)).toEqual(["false", "false", "false"]);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("Code and Quiz work together and disable Course, with the explanation", () => {
    fireEvent.click(toggle("Code"));
    fireEvent.click(toggle("Quiz"));
    expect(pressed("Code")).toBe("true");
    expect(pressed("Quiz")).toBe("true");
    expect(disabled("Course")).toBe("true");
    expect(screen.getAllByText(HINT).length).toBeGreaterThan(0); // visible line and the tooltip
  });

  it("a click on the disabled Course changes nothing", () => {
    fireEvent.click(toggle("Code"));
    fireEvent.click(toggle("Course"));
    expect(pressed("Course")).toBe("false");
    expect(pressed("Code")).toBe("true");
  });

  it("Course disables Code and Quiz, and turning it off brings them back", () => {
    fireEvent.click(toggle("Course"));
    expect(disabled("Code")).toBe("true");
    expect(disabled("Quiz")).toBe("true");
    fireEvent.click(toggle("Quiz"));
    expect(pressed("Quiz")).toBe("false");
    fireEvent.click(toggle("Course"));
    expect(disabled("Code")).toBe("false");
    expect(pressed("Course")).toBe("false");
  });

  it("New Chat resets the toggles, and a reopened chat starts all off", () => {
    fireEvent.click(toggle("Quiz"));
    act(() => useChat.getState().newChat());
    expect(pressed("Quiz")).toBe("false");

    fireEvent.click(toggle("Code"));
    act(() => useChat.getState().setActiveSession("conversation-a"));
    expect(pressed("Code")).toBe("false");
  });
});
