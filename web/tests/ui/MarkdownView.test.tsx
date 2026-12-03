import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownView } from "@/components/markdown/MarkdownView";

function view(text: string): HTMLElement {
  return render(<MarkdownView text={text} />).container;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MarkdownView: hostile input", () => {
  it("drops script elements", () => {
    const c = view("hello <script>window.__x = 1</script> world");
    expect(c.querySelector("script")).toBeNull();
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it("drops inline event handlers and raw html images", () => {
    const c = view('<img src="x" onerror="window.__y=1"> <div onclick="evil()">hi</div>');
    expect(c.innerHTML).not.toContain("onerror");
    expect(c.innerHTML).not.toContain("onclick");
    expect(c.querySelector("img")).toBeNull();
  });

  it("drops iframes, objects and forms", () => {
    const c = view(
      '<iframe src="https://evil.example"></iframe><object data="x"></object><form action="/x"></form>',
    );
    expect(c.querySelector("iframe, object, embed, form")).toBeNull();
  });

  it("neutralises javascript: links in markdown and html", () => {
    const c = view(
      '[a](javascript:alert(1)) <a href="javascript:alert(2)">b</a> [c](JaVaScRiPt:alert(3))',
    );
    for (const a of Array.from(c.querySelectorAll("a"))) {
      expect(a.getAttribute("href") ?? "").not.toMatch(/^\s*javascript:/i);
    }
  });

  it("neutralises data: and vbscript: links", () => {
    const c = view("[a](data:text/html;base64,PHNjcmlwdD4=) [b](vbscript:msgbox(1))");
    for (const a of Array.from(c.querySelectorAll("a"))) {
      expect(a.getAttribute("href") ?? "").not.toMatch(/^(data|vbscript):/i);
    }
  });

  it("does not create links from KaTeX \\href, \\url or \\includegraphics", () => {
    const c = view(
      "$\\href{javascript:alert(1)}{x}$ $\\url{https://evil.example}$ $\\includegraphics{x.png}$",
    );
    expect(c.querySelector("a")).toBeNull();
    expect(c.querySelector("img")).toBeNull();
    expect(c.querySelector("[href]")).toBeNull();
  });

  it("does not load remote images, it offers a link with the description", () => {
    const c = view("![a cat](https://evil.example/pixel.png)");
    expect(c.querySelector("img")).toBeNull();
    const a = c.querySelector("a") as HTMLAnchorElement;
    expect(a.textContent).toBe("Image: a cat (not loaded)");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("does not link non-http image sources", () => {
    const c = view("![x](javascript:alert(1))");
    expect(c.querySelector("img")).toBeNull();
    expect(c.querySelector("a")).toBeNull();
    expect(c.textContent).toContain("Image: x (not loaded)");
  });

  it("opens external links safely", () => {
    const c = view("[docs](https://example.com/page)");
    const a = c.querySelector("a") as HTMLAnchorElement;
    expect(a.getAttribute("href")).toBe("https://example.com/page");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("strips style attributes and unknown elements from html", () => {
    const c = view(
      '<p style="position:fixed;inset:0">x</p><marquee>y</marquee><style>*{display:none}</style>',
    );
    expect(c.querySelector("style")).toBeNull();
    expect(c.querySelector("marquee")).toBeNull();
    expect(c.innerHTML).not.toContain("position:fixed");
  });

  it("keeps hostile text inside code blocks as inert text", () => {
    const c = view("```html\n<script>alert(1)</script>\n```");
    expect(c.querySelector("script")).toBeNull();
    expect(c.querySelector("pre code")?.textContent).toBe("<script>alert(1)</script>");
  });

  it("does not use dangerouslySetInnerHTML anywhere in the markdown components", () => {
    for (const f of ["MarkdownView.tsx", "CodeBlock.tsx", "sanitizeSchema.ts"]) {
      const src = readFileSync(join(process.cwd(), "components/markdown", f), "utf8");
      expect(src, f).not.toContain("dangerouslySetInnerHTML");
      expect(src, f).not.toContain("rehype-raw");
    }
  });
});

describe("MarkdownView: rendering", () => {
  it("renders math with KaTeX", () => {
    const c = view("Inline $x^2$ and block:\n\n$$\n\\frac{a}{b}\n$$");
    expect(c.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(c.querySelector(".katex-display")).toBeTruthy();
  });

  it("does not throw on invalid math", () => {
    const c = view("$\\notacommand{$");
    expect(c.textContent?.length).toBeGreaterThan(0);
  });

  it("renders GFM tables in a scrollable wrapper, task lists and strikethrough", () => {
    const c = view("| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n\n~~gone~~");
    expect(c.querySelector("table")).toBeTruthy();
    expect(c.querySelector("[tabindex='0']")?.querySelector("table")).toBeTruthy();
    expect(c.querySelector("input[type='checkbox']")).toBeTruthy();
    expect(c.querySelector("del")).toBeTruthy();
  });

  it("demotes headings so the page keeps its single h1", () => {
    const c = view("# Title\n\n## Sub\n\n### Deep");
    expect(c.querySelector("h1")).toBeNull();
    expect(c.querySelectorAll("h3").length).toBe(2);
    expect(c.querySelectorAll("h4").length).toBe(1);
  });

  it("marks the region busy while streaming", () => {
    const { container, rerender } = render(<MarkdownView text="hi" streaming />);
    expect((container.firstElementChild as HTMLElement).getAttribute("aria-busy")).toBe("true");
    rerender(<MarkdownView text="hi" />);
    expect((container.firstElementChild as HTMLElement).getAttribute("aria-busy")).toBeNull();
  });

  it("renders an unfinished code fence while streaming", () => {
    const c = view("```python\nprint(1)");
    expect(c.querySelector("pre code")?.textContent).toBe("print(1)");
  });
});

describe("MarkdownView: code blocks", () => {
  it("shows the language and copies the code", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    view("```python\nprint('hi')\n```");
    expect(screen.getByText("python")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy python code" }));
    });
    expect(writeText).toHaveBeenCalledWith("print('hi')");
    expect(screen.getByRole("button", { name: "Copy python code" }).textContent).toContain(
      "Copied",
    );
  });

  it("reports a failed copy instead of claiming success", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    view("```\nx\n```");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    });
    expect(screen.getByRole("button", { name: "Copy code" }).textContent).toContain("Copy");
    expect(screen.getByRole("button", { name: "Copy code" }).textContent).not.toContain("Copied");
  });

  it("makes long code keyboard scrollable", () => {
    const c = view("```\nx\n```");
    expect(c.querySelector("pre")?.getAttribute("tabindex")).toBe("0");
  });
});
