// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { QuizPlayer } from "@/components/quiz/QuizPlayer";
import type { Answers, QuizResult } from "@/lib/practice/types";
import { quiz, quizResult } from "./helpers";

vi.mock("@/components/markdown/MarkdownView", () => ({
  MarkdownView: (p: { text: string }) => <span>{p.text}</span>,
}));

const radios = () => screen.getAllByRole("radio");
const heading = () => screen.getByRole("heading", { level: 2, name: /^Question \d+/ });
const nav = (n: number) => screen.getByRole("button", { name: new RegExp(`^Question ${n},`) });

// Props exactly as Contract 7.4: quiz, submit, onFinished?, resumeAnswers?, onAnswersChange?
function setup(
  extra: { resume?: Answers; submit?: (a: Answers) => Promise<QuizResult>; count?: number } = {},
) {
  const submit = vi.fn(extra.submit ?? (async () => quizResult()));
  const onFinished = vi.fn();
  const onAnswersChange = vi.fn();
  render(
    <QuizPlayer
      quiz={quiz(extra.count ?? 3)}
      submit={submit}
      onFinished={onFinished}
      onAnswersChange={onAnswersChange}
      {...(extra.resume ? { resumeAnswers: extra.resume } : {})}
    />,
  );
  return { submit, onFinished, onAnswersChange };
}

describe("QuizPlayer (Contract 7.4, QZ-5, QZ-6)", () => {
  afterEach(cleanup);

  it("renders the first question with four options, a counter, a navigator and the progress card", () => {
    setup();
    expect(heading().textContent).toBe("Question 1");
    expect(screen.getByText("What is question 1?")).toBeTruthy();
    expect(radios()).toHaveLength(4);
    expect(screen.getByText("1 / 3")).toBeTruthy();
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    expect(nav(1).getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("0/3")).toBeTruthy();
  });

  it("selects one option, marks it, lets the user change it and reports the answers", () => {
    const { onAnswersChange } = setup();
    fireEvent.click(radios()[1]!);
    expect(radios()[1]!.getAttribute("aria-checked")).toBe("true");
    expect(onAnswersChange).toHaveBeenLastCalledWith({ q1: "b1", q2: null, q3: null });
    fireEvent.click(radios()[2]!);
    expect(radios()[1]!.getAttribute("aria-checked")).toBe("false");
    expect(radios()[2]!.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  it("the keyboard: arrows move focus, a letter selects, Enter goes to Next", () => {
    setup();
    const group = screen.getByRole("radiogroup");
    radios()[0]!.focus();
    fireEvent.keyDown(group, { key: "ArrowDown" });
    expect(document.activeElement).toBe(radios()[1]);
    expect(radios()[1]!.getAttribute("aria-checked")).toBe("false"); // moving does not select
    fireEvent.keyDown(group, { key: "c" });
    expect(radios()[2]!.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(group, { key: "Enter" });
    expect(heading().textContent).toBe("Question 2");
  });

  it("Back, Next and the navigator move between questions; Back is off on the first", () => {
    setup();
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(heading().textContent).toBe("Question 2");
    fireEvent.click(nav(3));
    expect(heading().textContent).toBe("Question 3");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(heading().textContent).toBe("Question 2");
  });

  it("marks answered, current and open questions in the navigator", () => {
    setup();
    fireEvent.click(radios()[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(nav(1).getAttribute("aria-label")).toBe("Question 1, answered");
    expect(nav(2).getAttribute("aria-label")).toBe("Question 2, current");
    expect(nav(3).getAttribute("aria-label")).toBe("Question 3, not answered");
  });

  it("restores resumed answers and opens at the first unanswered question", () => {
    setup({ resume: { q1: "a1", q2: "b2" } });
    expect(heading().textContent).toBe("Question 3");
    expect(screen.getByText("2/3")).toBeTruthy();
    fireEvent.click(nav(1));
    expect(radios()[0]!.getAttribute("aria-checked")).toBe("true");
  });

  it("on the last question Next becomes Review & Submit, which lists the unanswered questions", () => {
    setup();
    fireEvent.click(radios()[0]!);
    fireEvent.click(nav(3));
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review & Submit" }));
    expect(screen.getByText(/2 of 3 questions are unanswered/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Question 2" }));
    expect(heading().textContent).toBe("Question 2");
  });
});

describe("submitting (QZ-9, QZ-10)", () => {
  afterEach(cleanup);

  it("with unanswered questions asks first, naming how many, then submits every question once", async () => {
    const { submit } = setup();
    fireEvent.click(radios()[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByText(/2 questions are unanswered/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit anyway" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith({ q1: "b1", q2: null, q3: null });
  });

  it("with everything answered submits straight away", async () => {
    const { submit } = setup({ resume: { q1: "a1", q2: "b2", q3: "c3" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  });

  it("a double click sends one request", async () => {
    let release: (r: QuizResult) => void = () => undefined;
    const pending = new Promise<QuizResult>((resolve) => (release = resolve));
    const { submit } = setup({ resume: { q1: "a1", q2: "b2", q3: "c3" }, submit: () => pending });
    const button = screen.getByRole("button", { name: "Submit Quiz" });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => release(quizResult()));
  });

  it("locks the answers while the request is open", async () => {
    let release: (r: QuizResult) => void = () => undefined;
    const pending = new Promise<QuizResult>((resolve) => (release = resolve));
    setup({ resume: { q1: "a1", q2: "b2", q3: "c3" }, submit: () => pending });
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    expect((radios()[0] as HTMLButtonElement).disabled).toBe(true);
    await act(async () => release(quizResult()));
  });

  it("shows the result and the review, with explanations, only after submission (QZ-4, QZ-12)", async () => {
    const { onFinished } = setup({ resume: { q1: "b1", q2: "a2", q3: "c3" } });
    expect(screen.queryByText("Adjacent elements are compared.")).toBeNull();
    expect(screen.queryByText("Explanation")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    await screen.findByText(/Results for “Sorting basics”/);
    expect(onFinished).toHaveBeenCalledWith(quizResult());
    expect(screen.getByText("33%")).toBeTruthy();
    expect(screen.getByText("1 of 3 correct")).toBeTruthy();
    expect(screen.getByText("1 correct · 1 incorrect · 1 unanswered")).toBeTruthy();
    expect(screen.getByText("Adjacent elements are compared.")).toBeTruthy();
    const review = screen.getByRole("list", { name: "Question review" });
    expect(
      within(review).getAllByText(/Correct|Incorrect|Unanswered/).length,
    ).toBeGreaterThanOrEqual(3);
    expect(within(review).getAllByText(/Your answer:/).length).toBeGreaterThan(0); // one per question row
    expect(screen.getByText("Loops · 1/2")).toBeTruthy();
  });

  it("a failed submit keeps the answers, says so and can be retried", async () => {
    let calls = 0;
    const { submit } = setup({
      resume: { q1: "a1", q2: "b2", q3: "c3" },
      submit: async () => {
        calls += 1;
        if (calls === 1) throw new ApiError(503, "internal_error", "down");
        return quizResult();
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your quiz wasn’t submitted");
    expect(radios()[0]!.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await screen.findByText(/Results for/);
    expect(submit).toHaveBeenCalledTimes(2);
  });
});
