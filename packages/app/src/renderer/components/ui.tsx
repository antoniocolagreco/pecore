import { errorMessage } from "@pecore/agents/error-message";
import type { ReactNode, Ref } from "react";
import { Link } from "react-router";
import type { To } from "react-router";
import { Alert } from "../ds/feedback";
import { Inline } from "../ds/layout";
import { Text } from "../ds/text";
import { restorePageScroll, usePageScroll } from "./usePageScroll";
import s from "./ui.module.css";

export { s as ui };

export const pageWidth: number = 820;

function PageInner({ width, ref, children }: { width?: number; ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  return <div ref={ref} className={s.pageInner} style={width ? { maxWidth: width } : undefined}>{children}</div>;
}

export function PageContent({ children }: { children: ReactNode }) {
  return <PageInner width={pageWidth}>{children}</PageInner>;
}

export type BackTo = { to: To; label: string; disabled?: boolean };

export function Page({ title, titleExtra, actions, back, width, fillHeight, scrollTo, scrollReady, children }: { title: string; titleExtra?: ReactNode; actions?: ReactNode; back?: BackTo; width?: number; fillHeight?: boolean; scrollTo?: string | null; scrollReady?: boolean; children: ReactNode }) {
  const { page, content } = usePageScroll("page", scrollTo, scrollReady);
  return (
    <div ref={page} className={s.page} data-page="" data-fill-height={fillHeight || undefined}>
      <PageInner ref={content} width={width}>
        <header className={s.pageHeader}>
          <div className={s.heading}>
            <h1 className={s.title}>{title}</h1>
            {titleExtra}
          </div>
          <Inline>{actions}</Inline>
        </header>
        {back && <div className={s.back}>
          {back.disabled ? <Text tone="muted">{back.label}</Text> : <Link to={back.to} state={restorePageScroll}>{back.label}</Link>}
        </div>}
        <div className={s.content}>{children}</div>
      </PageInner>
    </div>
  );
}

export function ErrorText({ error }: { error: string | Error | null | undefined }) {
  if (!error) return null;
  return <Alert tone="danger">{errorMessage(typeof error === "string" ? error : error.message)}</Alert>;
}

export function duration(ms: number, style: "short" | "long" = "short"): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (style === "long") {
    if (sec < 60) return `${sec} s`;
    const minutes = Math.floor(sec / 60);
    if (minutes < 60) return sec % 60 ? `${minutes} min ${sec % 60} s` : `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  }
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function time(at: number | null | undefined): string {
  if (!at) return "";
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function dateTime(at: number | null | undefined): string {
  if (!at) return "";
  return new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
}
