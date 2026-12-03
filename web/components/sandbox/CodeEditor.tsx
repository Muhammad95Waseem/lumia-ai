"use client";

import { useEffect, useRef, useState } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Annotation, Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import { indentLess, insertTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import type { Language } from "@/lib/practice/types";
import { editorTheme } from "./editorTheme";
import styles from "./CodeEditor.module.css";

/** Marks a change that came from the parent, so the editor does not report it back as an edit. */
const fromParent = Annotation.define<boolean>();

type Props = {
  language: Language;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  height?: string | number;
};

function languageExtension(language: Language): Extension {
  switch (language) {
    case "python":
      return python();
    case "cpp":
      return cpp();
    case "java":
      return java();
    default: {
      const unreachable: never = language;
      return unreachable;
    }
  }
}

function modeExtension(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

// CodeMirror 6. Consumers load this file with next/dynamic so the initial bundle stays small (TD 6.2).
// The document is owned by the parent (the sandbox store); the editor only mirrors it.
export function CodeEditor({
  language,
  value,
  onChange,
  readOnly = false,
  height = "100%",
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [compartments] = useState(() => ({ language: new Compartment(), mode: new Compartment() }));
  const onChangeRef = useRef(onChange);
  const initial = useRef({ value, language, readOnly });
  const tabEscape = useRef(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return undefined;
    const start = initial.current;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: start.value,
        extensions: [
          // Ctrl/Cmd+Enter and +Shift+Enter belong to Run and Submit. Handling them here stops the default
          // "insert blank line" and lets the event reach the workspace.
          Prec.highest(
            keymap.of([
              { key: "Mod-Enter", run: () => true },
              { key: "Mod-Shift-Enter", run: () => true },
              {
                key: "Escape",
                run: () => {
                  tabEscape.current = true; // Esc, then Tab leaves the editor (no keyboard trap, UX-10)
                  return false;
                },
              },
              {
                key: "Tab",
                run: (v) => {
                  if (tabEscape.current) {
                    tabEscape.current = false;
                    return false;
                  }
                  return insertTab(v);
                },
                shift: indentLess,
              },
            ]),
          ),
          basicSetup,
          indentUnit.of("    "),
          editorTheme,
          compartments.language.of(languageExtension(start.language)),
          compartments.mode.of(modeExtension(start.readOnly)),
          EditorView.contentAttributes.of({
            "aria-label": "Code editor",
            autocapitalize: "off",
            autocorrect: "off",
            spellcheck: "false",
          }),
          EditorView.domEventHandlers({
            blur: () => {
              tabEscape.current = false;
              return false;
            },
            keydown: (e) => {
              if (e.key !== "Escape" && e.key !== "Tab") tabEscape.current = false;
              return false;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((t) => t.annotation(fromParent))) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [compartments]);

  // The parent changed the text (a restored draft, a reset): mirror it without echoing it back.
  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
      annotations: fromParent.of(true),
    });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({
      effects: compartments.language.reconfigure(languageExtension(language)),
    });
  }, [language, compartments]);

  useEffect(() => {
    view.current?.dispatch({ effects: compartments.mode.reconfigure(modeExtension(readOnly)) });
  }, [readOnly, compartments]);

  return <div ref={host} className={styles.editor} style={{ height }} data-language={language} />;
}
