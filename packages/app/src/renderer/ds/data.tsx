import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { cloneElement } from "react";
import type { ComponentProps, CSSProperties, ReactElement, ReactNode, Ref } from "react";
import s from "./data.module.css";
import type { IconSize } from "./icons";
import { Tooltip } from "./overlay";

export function Tabs({
  tabs, value, defaultValue, onValueChange, fill, keepMounted,
}: {
  tabs: { value: string; label: ReactNode; content: ReactNode }[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  fill?: boolean;
  keepMounted?: boolean;
}) {
  return (
    <BaseTabs.Root value={value} defaultValue={defaultValue ?? tabs[0]?.value} onValueChange={(v) => onValueChange?.(v as string)} className={fill ? s.tabsFill : undefined}>
      <BaseTabs.List className={s.tabList}>
        {tabs.map((t) => (
          <BaseTabs.Tab key={t.value} value={t.value} className={s.tab}>{t.label}</BaseTabs.Tab>
        ))}
        <BaseTabs.Indicator className={s.tabIndicator} />
      </BaseTabs.List>
      {tabs.map((t) => (
        <BaseTabs.Panel key={t.value} value={t.value} className={s.tabPanel} keepMounted={keepMounted}>{t.content}</BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  width?: number | string;
  align?: "start" | "end";
  muted?: boolean;
  truncate?: boolean;
};

export function Table<T>({ columns, rows, rowKey, onRowClick, empty, label }: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  label?: string;
}) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  return (
    <div className={s.tableWrap}>
      <table className={s.table} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width }} className={c.align === "end" ? s.alignEnd : undefined}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={`${s.row} ${s.rowEnter} ${onRowClick ? s.clickable : ""}`}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={onRowClick ? (e) => e.key === "Enter" && onRowClick(row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} className={[c.align === "end" ? s.alignEnd : "", c.muted ? s.muted : "", c.truncate ? s.truncate : ""].join(" ")}>{c.cell(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TextTable({ hover, label, stickyLastColumn, children }: { hover?: boolean; label?: string; stickyLastColumn?: boolean; children?: ReactNode }) {
  return (
    <div className={s.tableWrap}>
      <table className={[s.table, hover ? s.hoverRows : "", stickyLastColumn ? s.stickyLastColumn : ""].join(" ")} aria-label={label}>{children}</table>
    </div>
  );
}

export function Details({ className, label, children }: { className?: string; label?: string; children: ReactNode }) {
  return <dl className={[s.details, className ?? ""].join(" ")} aria-label={label}>{children}</dl>;
}

export function List({ label, children }: { label?: string; children: ReactNode }) {
  return <ul className={s.list} aria-label={label}>{children}</ul>;
}

export function listItemClass(active?: boolean, mono?: boolean): string {
  return [s.listItem, active ? s.listItemActive : "", mono ? s.listItemMono : ""].join(" ");
}

export function ListItem({ active, mono, trailing, disabled, tooltip, controls, onClick, children }: { active?: boolean; mono?: boolean; trailing?: ReactNode; disabled?: boolean; tooltip?: ReactNode; controls?: string; onClick?(): void; children: ReactNode }) {
  const button = (
    <button type="button" className={listItemClass(active, mono)} aria-current={active ? "true" : undefined} aria-controls={controls} disabled={disabled} onClick={onClick}>
      <span className={s.listLabel}>{children}</span>
      {trailing}
    </button>
  );
  return <li>{tooltip ? <Tooltip content={tooltip} side="right">{button}</Tooltip> : button}</li>;
}

export function ItemList({ label, children }: { label?: string; children: ReactNode }) {
  return <ul className={s.items} aria-label={label}>{children}</ul>;
}

export function Item({ leading, title, badges, detail, actions, muted, children }: {
  leading?: ReactNode; title: ReactNode; badges?: ReactNode; detail?: ReactNode; actions?: ReactNode; muted?: boolean; children?: ReactNode;
}) {
  return <li className={s.item} data-muted={muted ? "" : undefined}>
    <div className={s.itemMain}>
      {leading}
      <div className={s.itemText}>
        <span className={s.itemTitle}><span className={s.itemName}>{title}</span>{badges}</span>
        {detail && <span className={s.itemDetail}>{detail}</span>}
      </div>
      {actions && <div className={s.itemActions}>{actions}</div>}
    </div>
    {children && <div className={s.itemExtra}>{children}</div>}
  </li>;
}

export function NavList({ label, children }: { label?: string; children: ReactNode }) {
  return <ul className={s.navList} aria-label={label}>{children}</ul>;
}

export function NavItem({ link, current, title, aside, detail, marker, action, after }: {
  link: ReactElement<{ className?: string; children?: ReactNode; "aria-current"?: "page" }> | null; current?: boolean;
  title: ReactNode; aside?: ReactNode; detail?: ReactNode; marker?: ReactNode; action?: ReactNode; after?: ReactNode;
}) {
  const body: ReactNode = <>
    <span className={s.navHead}>
      <span className={s.navTitle}>{marker}{title}</span>
      {aside && <span className={s.navAside}>{aside}</span>}
    </span>
    {detail && <span className={s.navDetail}>{detail}</span>}
  </>;
  return <li>
    <div className={s.navRow}>
      {link ? cloneElement(link, { className: s.navItem, "aria-current": current ? "page" : undefined }, body) : <span className={s.navItem}>{body}</span>}
      {action}
    </div>
    {after}
  </li>;
}

export function NavMarker({ label }: { label: string }) {
  return <span className={s.navMarker} role="img" aria-label={label} />;
}

export function Entry({ link, media, children }: { link: ReactElement<{ className?: string; children?: ReactNode }> | null; media: ReactNode; children: ReactNode }) {
  const body: ReactNode = <>{media}<div className={s.entryText}>{children}</div></>;
  return link ? cloneElement(link, { className: `${s.entry} ${s.entryLink}` }, body) : <div className={s.entry}>{body}</div>;
}

export function CodeBlock({ label, children, ref }: { label?: string; children?: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} className={s.code} aria-label={label}>{children}</div>;
}

export function IndentedCell({ depth, children }: { depth: number; children: ReactNode }) {
  return <td className={s.treeCell} style={{ "--tree-depth": depth } as CSSProperties}>{children}</td>;
}

export function Avatar({ color, compact, children }: {
  color?: string; compact?: boolean; children: ReactNode;
}) {
  const className: string = [s.avatar, compact ? s.avatarCompact : ""].filter(Boolean).join(" ");
  return <span className={className} style={color ? { "--pm": color } as CSSProperties : undefined} aria-hidden>{children}</span>;
}

export function ListLabel({ leading, children }: { leading?: ReactNode; children: ReactNode }) {
  if (leading) return <span className={s.listLeading}>{leading}<span className={s.listLabel}>{children}</span></span>;
  return <span className={s.listLabel}>{children}</span>;
}

export function IconTile({ size = "md", children }: { size?: IconSize | "lg"; children: ReactNode }) {
  return <span aria-hidden="true" className={s.iconTile} data-icon-tile={size}>{children}</span>;
}

export function MaskIcon({ image, size = "sm" }: { image: string; size?: IconSize }) {
  return <span aria-hidden="true" className={s.maskIcon} data-mask-icon={size} style={{ "--icon-image": image } as CSSProperties} />;
}

export function RowActions({ compact, error, className, ...props }: ComponentProps<"div"> & { compact?: boolean; error?: boolean }) {
  return <div {...props} className={[compact ? s.rowActionsCompact : s.rowActions, className].filter(Boolean).join(" ")} data-error={error ? "true" : undefined} />;
}

export function Stats({ children }: { children: ReactNode }) {
  return <div className={s.stats}>{children}</div>;
}

export function Stat({ value, label, tone, onClick }: { value: ReactNode; label: ReactNode; tone?: "attention" | "danger"; onClick?: () => void }) {
  const className = [s.stat, tone === "attention" ? s.statAttention : "", tone === "danger" ? s.statDanger : ""].join(" ");
  const body = (
    <>
      <span className={s.statValue}>{value}</span>
      <span className={s.statLabel}>{label}</span>
    </>
  );
  return onClick ? <button type="button" className={className} onClick={onClick}>{body}</button> : <div className={className}>{body}</div>;
}

export { s as dataStyles };
