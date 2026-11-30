import type { ReactNode, Ref } from "react";
import { Inline } from "./layout";
import s from "./page.module.css";

export { s as pageStyles };

export const pageWidth: number = 820;

function PageInner({ width, ref, children }: { width?: number; ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  return <div ref={ref} className={s.pageInner} style={width ? { maxWidth: width } : undefined}>{children}</div>;
}

export function PageContent({ children }: { children: ReactNode }) {
  return <PageInner width={pageWidth}>{children}</PageInner>;
}

export function Page({ title, titleExtra, actions, back, width, fillHeight, pageRef, contentRef, children }: {
  title: string;
  titleExtra?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  width?: number;
  fillHeight?: boolean;
  pageRef?: Ref<HTMLDivElement>;
  contentRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div ref={pageRef} className={s.page} data-page="" data-fill-height={fillHeight || undefined}>
      <PageInner ref={contentRef} width={width}>
        <header className={s.pageHeader}>
          <div className={s.heading}>
            <h1 className={s.title}>{title}</h1>
            {titleExtra}
          </div>
          <Inline>{actions}</Inline>
        </header>
        {back && <div className={s.back}>{back}</div>}
        <div className={s.content}>{children}</div>
      </PageInner>
    </div>
  );
}
