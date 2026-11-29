import { useEffect, useRef } from "react";
import { lineNumbers } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { EditorView } from "codemirror";
import { codeLanguage, highlight } from "./codeHighlight";
import s from "./CodeSnapshot.module.css";

const theme = EditorView.theme({
  ".cm-scroller": { maxHeight: "30rem", overflow: "auto", fontFamily: "var(--mono)" },
  ".cm-content": { padding: "10px 0" },
  ".cm-line": { padding: "0 12px" },
});

export function CodeSnapshot({ content, language, label, numbered = false }: {
  content: string; language?: string; label: string; numbered?: boolean;
}) {
  const parent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!parent.current) return;
    const editor = new EditorView({
      parent: parent.current,
      doc: content,
      extensions: [
        codeLanguage(language) ?? [], numbered ? lineNumbers() : [], highlight, theme,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true", "aria-label": label }),
      ],
    });
    return () => editor.destroy();
  }, [content, language, label, numbered]);

  return <div ref={parent} className={s.snapshot} />;
}
