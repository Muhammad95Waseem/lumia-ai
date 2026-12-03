"use client";

import "katex/dist/katex.min.css";
import {
  Children,
  isValidElement,
  memo,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CodeBlock } from "@/components/markdown/CodeBlock";
import { markdownSanitizeSchema } from "@/components/markdown/sanitizeSchema";
import { cx } from "@/components/ui/cx";
import styles from "./MarkdownView.module.css";

const EXTERNAL = /^https?:\/\//i;

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

// Model output may contain headings, but the page owns the h1: demote them.
const heading = (cls: string, Tag: "h3" | "h4" | "h5") =>
  function Heading({ children }: { children?: ReactNode }) {
    return <Tag className={cls}>{children}</Tag>;
  };

const components: Components = {
  h1: heading(styles.h3 ?? "", "h3"),
  h2: heading(styles.h3 ?? "", "h3"),
  h3: heading(styles.h4 ?? "", "h4"),
  h4: heading(styles.h5 ?? "", "h5"),
  h5: heading(styles.h5 ?? "", "h5"),
  h6: heading(styles.h5 ?? "", "h5"),
  a({ href, children }) {
    if (href && EXTERNAL.test(href)) {
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
          <span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      );
    }
    return href ? <a href={href}>{children}</a> : <span>{children}</span>;
  },
  // Remote images are never loaded automatically: show the description and let the reader choose.
  img({ src, alt }) {
    const label = `Image: ${alt && alt.trim() ? alt : "no description"} (not loaded)`;
    if (typeof src === "string" && EXTERNAL.test(src)) {
      return (
        <a href={src} target="_blank" rel="noopener noreferrer" className={styles.image}>
          {label}
        </a>
      );
    }
    return <span className={styles.image}>{label}</span>;
  },
  pre({ children }) {
    const only = Children.toArray(children)[0];
    if (isValidElement(only)) {
      const el = only as ReactElement<{ className?: string; children?: ReactNode }>;
      const match = /language-([\w+#-]+)/.exec(el.props.className ?? "");
      return (
        <CodeBlock
          code={textOf(el.props.children).replace(/\n$/, "")}
          language={match?.[1] ?? null}
        />
      );
    }
    return <CodeBlock code={textOf(children)} language={null} />;
  },
  table({ children }) {
    return (
      <div className={styles.tableWrap} tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
};

const remarkPlugins: ComponentProps<typeof ReactMarkdown>["remarkPlugins"] = [
  remarkGfm,
  remarkMath,
];
// Order matters: sanitise first, then expand math (TD 6.10). KaTeX safe mode: no \href, no \url.
const rehypePlugins: ComponentProps<typeof ReactMarkdown>["rehypePlugins"] = [
  [rehypeSanitize, markdownSanitizeSchema],
  [rehypeKatex, { throwOnError: false, trust: false, strict: "ignore" }],
];

/**
 * The only component that turns model text into markup. No raw HTML (the raw-HTML plugin is not installed),
 * no raw-HTML injection API, links open with rel="noopener noreferrer", remote images are not loaded.
 */
export const MarkdownView = memo(function MarkdownView({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  return (
    <div
      className={cx(styles.root, streaming && styles.streaming)}
      aria-busy={streaming || undefined}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
        skipHtml
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
