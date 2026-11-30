import type { ComponentProps, ReactNode, Ref } from "react";
import { Card } from "./feedback";
import s from "./knowledge.module.css";
import { Text } from "./text";

export function KnowledgePanel({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={[s.panel, className].filter(Boolean).join(" ")} />;
}

export function KnowledgeLayout({ list, children }: { list: ReactNode; children: ReactNode }) {
  return <div className={s.layout}>{list}{children}</div>;
}

export function KnowledgeList({ ref, children }: { ref?: Ref<HTMLElement>; children: ReactNode }) {
  return <Card ref={ref} padded={false} className={s.list}>{children}</Card>;
}

export function KnowledgeContent({ children }: { children: ReactNode }) {
  return <Card className={s.content} padded>{children}</Card>;
}

export function KnowledgeEditor({ title, actions, feedback, issues, children }: {
  title?: ReactNode;
  actions?: ReactNode;
  feedback?: ReactNode;
  issues?: ReactNode;
  children: ReactNode;
}) {
  return <div className={s.editor}>
    <header className={s.editorHeader}>{title !== undefined && <Text mono size="md" weight="strong">{title}</Text>}</header>
    {actions}
    {feedback}
    <div className={s.desk}><div className={s.sheet}>{children}</div></div>
    {issues && <div className={s.issues}>{issues}</div>}
  </div>;
}
