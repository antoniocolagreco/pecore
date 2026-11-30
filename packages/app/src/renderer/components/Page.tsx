import type { ReactNode } from "react";
import { Link } from "react-router";
import type { To } from "react-router";
import { Page as PageView } from "../ds/page";
import { Text } from "../ds/text";
import { restorePageScroll, usePageScroll } from "./usePageScroll";

export type BackTo = { to: To; label: string; disabled?: boolean };

export function Page({ title, titleExtra, actions, back, width, fillHeight, scrollTo, scrollReady, children }: {
  title: string;
  titleExtra?: ReactNode;
  actions?: ReactNode;
  back?: BackTo;
  width?: number;
  fillHeight?: boolean;
  scrollTo?: string | null;
  scrollReady?: boolean;
  children: ReactNode;
}) {
  const { page, content } = usePageScroll("page", scrollTo, scrollReady);
  return (
    <PageView title={title} titleExtra={titleExtra} actions={actions} width={width} fillHeight={fillHeight}
      pageRef={page} contentRef={content}
      back={back && (back.disabled
        ? <Text tone="muted">{back.label}</Text>
        : <Link to={back.to} state={restorePageScroll}>{back.label}</Link>)}>
      {children}
    </PageView>
  );
}
