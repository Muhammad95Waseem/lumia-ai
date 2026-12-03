// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CodeEditor } from "@/components/sandbox/CodeEditor";

// jsdom has no layout. CodeMirror measures text with Range rectangles, so these are given empty answers.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
  Range.prototype.getClientRects = empty as unknown as Range["getClientRects"];
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});

describe("CodeEditor (Contract 7.4)", () => {
  afterEach(cleanup);

  it("renders the code it is given for each language", () => {
    for (const language of ["python", "cpp", "java"] as const) {
      const { container, unmount } = render(
        <CodeEditor language={language} value={`// ${language} code`} onChange={() => undefined} />,
      );
      expect(container.querySelector(".cm-content")?.textContent).toContain(`${language} code`);
      expect(container.firstElementChild?.getAttribute("data-language")).toBe(language);
      unmount();
    }
  });

  it("is labelled for assistive technology and editable by default", () => {
    const { container } = render(
      <CodeEditor language="python" value="x = 1" onChange={() => undefined} />,
    );
    const content = container.querySelector(".cm-content");
    expect(content?.getAttribute("aria-label")).toBe("Code editor");
    expect(content?.getAttribute("contenteditable")).toBe("true");
  });

  it("can be made read-only and editable again", () => {
    const { container, rerender } = render(
      <CodeEditor language="python" value="x" onChange={() => undefined} readOnly />,
    );
    expect(container.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("false");
    rerender(
      <CodeEditor language="python" value="x" onChange={() => undefined} readOnly={false} />,
    );
    expect(container.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("true");
  });

  it("shows new text from the parent without echoing it back", () => {
    const changes: string[] = [];
    const { container, rerender } = render(
      <CodeEditor language="python" value="one" onChange={(v) => changes.push(v)} />,
    );
    rerender(<CodeEditor language="python" value="two" onChange={(v) => changes.push(v)} />);
    expect(container.querySelector(".cm-content")?.textContent).toContain("two");
    expect(changes).toEqual([]);
  });

  it("uses the height it is given", () => {
    const { container } = render(
      <CodeEditor language="java" value="" onChange={() => undefined} height={320} />,
    );
    expect((container.firstElementChild as HTMLElement).style.height).toBe("320px");
  });
});
