import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "codemirror";
import { tags as t } from "@lezer/highlight";

// UX 5.11: the editor stays dark in both themes. Colours are tokens; the font size comes from --editor-font-size.
const surface = EditorView.theme(
  {
    "&": {
      color: "var(--ink-50)",
      backgroundColor: "var(--ink-900)",
      height: "100%",
      fontSize: "var(--editor-font-size, 14px)",
    },
    ".cm-scroller": {
      fontFamily: "var(--font-mono)",
      lineHeight: "calc(var(--editor-font-size, 14px) * 1.857)",
      overflow: "auto",
    },
    ".cm-content": { caretColor: "var(--sun-400)", padding: "var(--s4) 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--sun-400)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "color-mix(in srgb, var(--sun-400) 22%, transparent)",
      },
    ".cm-activeLine": { backgroundColor: "rgba(255, 255, 255, 0.04)" },
    ".cm-gutters": {
      backgroundColor: "var(--ink-900)",
      color: "var(--ink-500)",
      border: "none",
      minWidth: "56px",
    },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 var(--s4) 0 var(--s2)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink-300)" },
    "&.cm-focused": { outline: "3px solid var(--sun-400)", outlineOffset: "-3px" },
    ".cm-matchingBracket": { backgroundColor: "rgba(255, 255, 255, 0.12)", outline: "none" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.modifier, t.operatorKeyword],
    color: "var(--sun-300)",
  },
  { tag: [t.number, t.bool, t.null, t.integer, t.float], color: "var(--sun-200)" },
  { tag: [t.string, t.character, t.special(t.string)], color: "var(--sun-100)" },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.definition(t.function(t.variableName)),
    ],
    color: "white",
    fontWeight: "600",
  },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--ink-400)", fontStyle: "italic" },
]);

export const editorTheme = [surface, syntaxHighlighting(highlight)];
