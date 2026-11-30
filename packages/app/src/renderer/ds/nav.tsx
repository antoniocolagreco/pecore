import { NavLink } from "react-router";
import type { ComponentProps, ReactNode, Ref } from "react";
import { Count } from "./feedback";
import s from "./nav.module.css";

export function Sidebar({ label, collapsed, children }: { label?: string; collapsed?: boolean; children: ReactNode }) {
  return <nav className={s.sidebar} aria-label={label} data-collapsed={collapsed ? "" : undefined}>{children}</nav>;
}

export function SidebarBrand({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return <div className={s.brand}>{action}<span className={s.brandName}>{children}</span></div>;
}

export function SidebarGroup({ title, children }: { title?: string; children: ReactNode }) {
  return <div className={s.group}>{title && <div className={s.groupTitle}>{title}</div>}{children}</div>;
}

export function SidebarLink({ to, end, collapsed, icon, label, count }: {
  to: string; end?: boolean; collapsed?: boolean; icon: ReactNode; label: string; count?: { value: number; label: string };
}) {
  return (
    <NavLink to={to} end={end} draggable={false} aria-label={collapsed ? label : undefined} title={collapsed ? label : undefined}
      className={({ isActive }) => [s.link, isActive ? s.active : ""].join(" ")}>
      {icon}
      <span className={s.linkLabel}>{label}</span>
      {count && count.value > 0 && <span className={s.badge}><Count value={count.value} label={count.label} /></span>}
    </NavLink>
  );
}

export function SidebarSections({ title, action, label, children }: { title: string; action?: ReactNode; label?: string; children: ReactNode }) {
  return <nav className={s.section} aria-label={label ?? title}>
    <div className={s.sectionHead}>
      <span className={s.groupTitle}>{title}</span>
      {action}
    </div>
    {children}
  </nav>;
}

export function SidebarExtra({ ref }: { ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} className={s.slot} />;
}

export function AppToolbar({ children, ref }: { children: ReactNode; ref?: Ref<HTMLElement> }) {
  return <header ref={ref} className={s.toolbar}>{children}</header>;
}

export function AppAlerts({ children }: { children: ReactNode }) {
  return <div className={s.alerts}>{children}</div>;
}

export function AppContent({ disabled, children }: { disabled?: boolean; children: ReactNode }) {
  return <main className={s.content} aria-disabled={disabled}>{children}</main>;
}

export function AppMain({ children }: { children: ReactNode }) {
  return <div className={s.main}>{children}</div>;
}

export function PanelResizer({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={[s.resizer, className].filter(Boolean).join(" ")} />;
}
