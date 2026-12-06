import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { List, ListItem, ListLabel, listItemClass } from "../ds/data";
import { SidebarSections } from "../ds/nav";

export const SidebarSlot = createContext<HTMLElement | null>(null);

export function SidebarSection({ title, action, label, children }: { title: string; action?: ReactNode; label?: string; children: ReactNode }) {
  const slot: HTMLElement | null = useContext(SidebarSlot);
  if (!slot) return null;
  return createPortal(
    <SidebarSections title={title} action={action} label={label ?? title}>
      <List>{children}</List>
    </SidebarSections>,
    slot,
  );
}

export function SidebarItem({ to, onClick, active, leading, trailing, controls, children }: { to?: string; onClick?(): void; active?: boolean; leading?: ReactNode; trailing?: ReactNode; controls?: string; children: ReactNode }) {
  if (to === undefined) return <ListItem active={active} trailing={trailing} controls={controls} onClick={onClick}>{children}</ListItem>;
  return <li>
    <Link className={listItemClass(active)} to={to} draggable={false} aria-current={active ? "page" : undefined}><ListLabel leading={leading}>{children}</ListLabel>{trailing}</Link>
  </li>;
}
