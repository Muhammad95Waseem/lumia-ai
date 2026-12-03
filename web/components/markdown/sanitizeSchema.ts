import { defaultSchema, type Options } from "rehype-sanitize";

/**
 * The default schema (TD 6.10) plus the class names remark-math puts on its output, so that
 * rehype-katex (which runs after sanitising) can find the math nodes. Nothing else is widened:
 * no raw HTML, no style attributes, default URL protocols (http, https, mailto, tel, ...).
 */
export const markdownSanitizeSchema: Options = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      ["className", "language-math", "math-inline", "math-display"],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", "math", "math-inline", "math-display"],
    ],
    div: [...(defaultSchema.attributes?.div ?? []), ["className", "math", "math-display"]],
  },
};
