import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { basicSetup, EditorView, minimalSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { lineNumbers } from "@codemirror/view";
import { setDiagnostics } from "@codemirror/lint";
import type { Diagnostic } from "@codemirror/lint";
import { markdown } from "@codemirror/lang-markdown";
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { usePageScroll } from "../components/usePageScroll";
import { highlight } from "./code-highlight";
import { Card } from "./feedback";
import s from "./editor.module.css";

export type EditorIssue = { line?: number; column?: number; length?: number; message: string };
const noIssues: EditorIssue[] = [];

const codeTheme = EditorView.theme({
  "&": { backgroundColor: "var(--surface)", color: "var(--text)" },
  ".cm-gutters": { backgroundColor: "var(--control-bg)", color: "var(--text-2)" },
  ".cm-content": { caretColor: "var(--text)", fontFamily: "var(--mono)" },
  ".cm-scroller": { maxHeight: "55vh" },
  ".cm-content, .cm-gutter": { minHeight: "calc(8lh + 8px)" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--text) 6%, transparent)" },
  ".cm-activeLineGutter": { color: "var(--text)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 30%, transparent)" },
});

const paddedLineNumbers = lineNumbers({ formatNumber: (line, state) => String(line).padStart(String(state.doc.lines).length, "0") });

const paperTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--paper-ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font)", fontSize: "16px", lineHeight: "28px", overflow: "auto",
  },
  ".cm-content": { padding: "20px 40px 48px", caretColor: "var(--paper-ink)" },
  ".cm-line": { padding: "0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftWidth: "3px", borderLeftColor: "var(--paper-ink)", marginLeft: "-1px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 25%, transparent)" },
});

export function EditorSurface({ className, hidden, children }: { className?: string; hidden?: boolean; children?: ReactNode }) {
  return <div aria-hidden={hidden || undefined} className={[s.editorSurface, className].filter(Boolean).join(" ")}>{children}</div>;
}

export function EditorWorkspace({ children }: { children: ReactNode }) {
  return <div className={s.workspace}>{children}</div>;
}

export function EditorCanvasPanel({ children }: { children: ReactNode }) {
  return <div className={s.canvasPanel}>{children}</div>;
}

export function EditorInspector({ title, actions, scrollKey = "editor.inspector", children }: { title: string; actions?: ReactNode; scrollKey?: string; children: ReactNode }) {
  const { page } = usePageScroll(scrollKey);
  return <Card title={title} actions={actions} className={s.inspector} bodyRef={page}>{children}</Card>;
}

export function Editor({ content, disabled, change, isMarkdown, errors = noIssues, warnings = noIssues, paper = false, size = "default", className }: {
  content: string; disabled: boolean; change(value: string): void; isMarkdown: boolean; errors?: EditorIssue[]; warnings?: EditorIssue[];
  paper?: boolean; size?: "default" | "prompt" | "markdown"; className?: string;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const binding = useRef({ content, disabled, change });
  const readOnly = useRef(new Compartment());
  const syncing = useRef(false);
  useEffect(() => { binding.current = { content, disabled, change }; });
  useEffect(() => {
    if (!parent.current) return;
    const config: Compartment = readOnly.current;
    const editor = new EditorView({
      parent: parent.current,
      doc: binding.current.content,
      extensions: [
        ...(paper ? [minimalSetup, paperTheme, EditorView.lineWrapping] : [basicSetup, codeTheme, paddedLineNumbers]),
        highlight, isMarkdown ? markdown() : StreamLanguage.define(shell),
        config.of([EditorState.readOnly.of(binding.current.disabled), EditorView.editable.of(!binding.current.disabled)]),
        EditorView.updateListener.of((event) => {
          if (event.docChanged && !syncing.current && !binding.current.disabled) binding.current.change(event.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    return () => { view.current = null; editor.destroy(); };
  }, [isMarkdown, paper]);
  useEffect(() => {
    const editor: EditorView | null = view.current;
    if (!editor) return;
    syncing.current = true;
    const current: string = editor.state.doc.toString();
    editor.dispatch({
      changes: current === content ? undefined : { from: 0, to: current.length, insert: content },
      effects: readOnly.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]),
    });
    syncing.current = false;
  }, [content, disabled]);
  useEffect(() => {
    const editor: EditorView | null = view.current;
    if (!editor) return;
    const doc = editor.state.doc;
    const place = (issue: EditorIssue, severity: Diagnostic["severity"]): Diagnostic[] => {
      if (!issue.line || issue.line > doc.lines) return [];
      const line = doc.line(issue.line);
      const from: number = Math.min(line.from + (issue.column ?? 1) - 1, line.to);
      const to: number = issue.length ? Math.min(from + issue.length, line.to) : line.to;
      return [{ from, to: Math.max(from, to), severity, message: issue.message }];
    };
    editor.dispatch(setDiagnostics(editor.state, [...errors.flatMap((issue) => place(issue, "error")), ...warnings.flatMap((issue) => place(issue, "warning"))]));
  }, [content, errors, warnings]);
  const layout: string = paper ? [s.editorSurface, s.editorPaper, size !== "default" && s[size]].filter(Boolean).join(" ") : s.code ?? "";
  return <div ref={parent} className={[layout, className].filter(Boolean).join(" ")} />;
}
