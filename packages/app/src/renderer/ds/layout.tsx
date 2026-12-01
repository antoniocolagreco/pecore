import { Children } from "react";
import type { CSSProperties, ReactNode, Ref } from "react";
import { FieldRowContext } from "./field";
import s from "./layout.module.css";

function cx(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

export function Stack({ gap = "field", disabled, label, children }: {
  gap?: "panel" | "field" | "item"; disabled?: boolean; label?: string; children: ReactNode;
}) {
  const className: string = cx(s.stack, s[gap]);
  if (disabled !== undefined) return <fieldset className={className} disabled={disabled} aria-label={label}>{children}</fieldset>;
  return <div className={className} role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

export function Inline({ justify, ref, children }: { justify?: "end" | "between"; ref?: Ref<HTMLDivElement>; children?: ReactNode }) {
  return <div ref={ref} className={cx(s.inline, justify && s[justify])}>{children}</div>;
}

export function Split({ aside, list, children }: { aside?: ReactNode; list?: boolean; children: ReactNode }) {
  if (!aside) return <>{children}</>;
  return <div className={cx(s.split, list && s.splitList)}>{children}{aside}</div>;
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={s.toolbar}>{children}</div>;
}

export function Disclosure({ summary, open, onOpenChange, children }: { summary: ReactNode; open?: boolean; onOpenChange?(open: boolean): void; children: ReactNode }) {
  return <details className={s.disclosure} open={open} onToggle={(event) => onOpenChange?.(event.currentTarget.open)}>
    <summary>{summary}</summary>
    <div className={s.disclosureBody}>{children}</div>
  </details>;
}

export function Columns({ children }: { children: ReactNode }) {
  return <div className={s.columns}>{children}</div>;
}

export function CardGrid({ label, hidden, narrow, dense, children }: { label?: string; hidden?: boolean; narrow?: boolean; dense?: boolean; children: ReactNode }) {
  return <ul className={cx(s.cardGrid, narrow && s.narrow, dense && s.dense)} aria-label={label} aria-hidden={hidden || undefined}>
    {Children.map(children, (child) => child === null || child === false ? null : <li>{child}</li>)}
  </ul>;
}

export function RowList({ label, action, children }: { label?: string; action?: ReactNode; children: ReactNode }) {
  return <div className={s.rowList} role={label ? "group" : undefined} aria-label={label}>
    <div className={s.rows}>{children}</div>
    {action && <div className={s.rowListAction}>{action}</div>}
  </div>;
}

export function FieldRow({ fields, action, label, children }: { fields: number; action?: ReactNode; label?: string; children: ReactNode }) {
  const style = { "--fields": fields } as CSSProperties;
  return <FieldRowContext.Provider value>
    <div className={s.fieldRow} style={style} role={label ? "group" : undefined} aria-label={label}>
      {children}
      {action && <div className={s.fieldRowAction}>{action}</div>}
    </div>
  </FieldRowContext.Provider>;
}
