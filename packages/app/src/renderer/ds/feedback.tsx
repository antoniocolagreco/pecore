import { cloneElement, useId } from "react";
import type { CSSProperties, ReactElement, ReactNode, Ref } from "react";
import { errorMessage } from "@pecore/agents/error-message";
import s from "./feedback.module.css";
import { AlertIcon, CheckCircleIcon, InfoIcon } from "./icons";
import type { IconSize } from "./icons";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

function messageOf(error: unknown): string {
  if (typeof error === "string") return errorMessage(error);
  if (error instanceof Error) return errorMessage(error.message);
  if (error !== null && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return errorMessage(error.message);
  }
  return errorMessage(String(error));
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const messages: string[] = Array.isArray(error)
    ? error.map(messageOf)
    : [messageOf(error)];
  if (messages.length === 0) return null;
  return (
    <div className={s.error} role="alert">
      <AlertIcon />
      <div className={s.errorText}>
        {messages.map((message, index) => <div key={index}>{message}</div>)}
      </div>
    </div>
  );
}

const noticeIcons: Record<Tone, ReactNode> = {
  neutral: <InfoIcon />,
  accent: <InfoIcon />,
  success: <CheckCircleIcon />,
  warning: <AlertIcon />,
  danger: <AlertIcon />,
};

export function Notice({ tone = "accent", title, action, children }: {
  tone?: Tone; title?: ReactNode; action?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className={`${s.notice} ${s[tone]}`} role={tone === "danger" ? "alert" : "status"}>
      {noticeIcons[tone]}
      <div className={s.noticeBody}>
        {title && <span className={s.noticeTitle}>{title}</span>}
        {children && <div className={s.noticeText}>{children}</div>}
      </div>
      {action && <div className={s.noticeAction}>{action}</div>}
    </div>
  );
}

export function Spinner({ size = "sm" }: { size?: IconSize }) {
  return (
    <svg className={s.spinner} data-icon={size} viewBox="0 0 16 16" fill="none" aria-label="Loading" role="img">
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
      <path d="M14.5 8A6.5 6.5 0 0 0 8 1.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Badge({ tone = "neutral", dot, pulse, iconOnly, children }: { tone?: Tone; dot?: boolean; pulse?: boolean; iconOnly?: boolean; children: ReactNode }) {
  return (
    <span className={`${s.badge} ${s[tone]}`} data-icon-only={iconOnly || undefined}>
      {dot && <span className={`${s.dot} ${pulse ? s.pulse : ""}`} />}
      {children}
    </span>
  );
}

export function Count({ value, label }: { value: number; label?: string }) {
  if (value <= 0) return null;
  return <span key={value} className={s.count} aria-label={label}>{value > 99 ? "99+" : value}</span>;
}

export function EmptyState({ icon, title, children, action, size = "default" }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode; size?: "default" | "compact" }) {
  return (
    <div className={s.empty} data-size={size === "compact" ? "compact" : undefined}>
      {icon && <div className={s.emptyIcon}>{icon}</div>}
      <div className={s.emptyTitle}>{title}</div>
      {children && <div className={s.emptyText}>{children}</div>}
      {action && <div className={s.emptyAction}>{action}</div>}
    </div>
  );
}

export function Card({
  title, description, actions, footer, leading, badge, headingLevel = 3, padded, className, bodyClassName, children, ref, bodyRef,
}: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; footer?: ReactNode; leading?: ReactNode; badge?: ReactNode;
  headingLevel?: 2 | 3 | 4; padded?: boolean; className?: string; bodyClassName?: string;
  children: ReactNode; ref?: Ref<HTMLElement>; bodyRef?: Ref<HTMLDivElement>;
}) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const bodyClass: string = [padded === false ? "" : s.cardBody, bodyClassName ?? ""].filter(Boolean).join(" ");
  return (
    <section ref={ref} className={[s.card, padded && !title && !footer ? s.cardPadded : "", className ?? ""].join(" ")}
      aria-label={typeof title === "string" ? title : undefined}>
      {title !== undefined && (
        <header className={s.cardHeader}>
          {leading}
          <div className={s.cardHeading}>
            <div className={s.cardTitleRow}>
              <Heading className={s.cardTitle}>{title}</Heading>
              {badge}
            </div>
            {description && <p className={s.cardDescription}>{description}</p>}
          </div>
          {actions}
        </header>
      )}
      {title !== undefined || footer ? <div ref={bodyRef} className={bodyClass || undefined}>{children}</div> : children}
      {footer && <footer className={s.cardFooter}>{footer}</footer>}
    </section>
  );
}

export function LinkCard({ link, children }: { link: ReactElement<{ className?: string; children?: ReactNode }> | null; children: ReactNode }) {
  const className: string = `${s.card} ${s.cardPadded} ${s.cardItem}`;
  return link ? cloneElement(link, { className: `${className} ${s.cardLink}` }, children) : <div className={className}>{children}</div>;
}

export function Section({ id, title, description, actions, leading, badge, plain, tone, children }: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  badge?: ReactNode;
  plain?: boolean;
  tone?: "danger";
  children: ReactNode;
}) {
  const headingId = useId();
  if (tone === "danger") return (
    <section id={id} className={`${s.section} ${s.sectionDanger}`} aria-labelledby={headingId}>
      <Card padded className={s.sectionCardDanger}>
        <header className={s.sectionHeader}>
          <div className={s.sectionHeading}>
            <div className={s.sectionTitleRow}>
              <h2 id={headingId} className={s.sectionTitle}>{title}</h2>
            </div>
            {description && <p className={s.sectionDescription}>{description}</p>}
          </div>
          {actions && <div className={s.sectionActions}>{actions}</div>}
        </header>
        {children}
      </Card>
    </section>
  );
  return (
    <section id={id} className={s.section} aria-labelledby={headingId}>
      <header className={s.sectionHeader}>
        <div className={s.sectionHeading}>
          <div className={s.sectionTitleRow}>
            {leading}
            <h2 id={headingId} className={s.sectionTitle}>{title}</h2>
            {badge}
          </div>
          {description && <p className={s.sectionDescription}>{description}</p>}
        </div>
        {actions && <div className={s.sectionActions}>{actions}</div>}
      </header>
      {plain ? children : <Card padded><div className={s.sectionBody}>{children}</div></Card>}
    </section>
  );
}


export function DropOverlay({ children }: { children: ReactNode }) {
  return <div className={s.dropOverlay} aria-hidden="true">{children}</div>;
}

export function StatusIcon({ ok }: { ok: boolean }) {
  return ok
    ? <CheckCircleIcon className={s.statusOk} />
    : <AlertIcon className={s.statusBad} />;
}

export function StatusDot({ label }: { label: string }) {
  return <span className={s.statusDot} role="img" aria-label={label} title={label} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={s.kbd}>{children}</kbd>;
}

export function Progress({ value, label, size, tone }: {
  value: number | null; label: string; size?: "thick"; tone?: "info" | "warning" | "error";
}) {
  return (
    <div className={s.progress} data-size={size} data-tone={tone} role="progressbar" aria-label={label} aria-valuenow={value ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <div className={`${s.progressBar} ${value === null ? s.progressIndeterminate : ""}`} style={value === null ? undefined : { width: `${value}%` }} />
    </div>
  );
}

export function Skeleton({ width = "100%", height = 14, style }: { width?: number | string; height?: number; style?: CSSProperties }) {
  return <div className={s.skeleton} style={{ width, height, ...style }} />;
}
