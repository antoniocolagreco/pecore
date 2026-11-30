import type { ReactNode, Ref } from "react";
import { Link } from "react-router";
import type { To } from "react-router";
import { restorePageScroll, usePageScroll } from "../components/usePageScroll";
import { Inline } from "./layout";
import s from "./page.module.css";
import { Text } from "./text";

export { s as pageStyles };

export const pageWidth: number = 820;

export function PageInner({ width, ref, children }: { width?: number; ref?: Ref<HTMLDivElement>; children: ReactNode }) {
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
