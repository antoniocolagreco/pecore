import { CodeAnalysisArtifact, CodeReviewArtifact, PullRequestArtifact, SpecArtifact } from "@pecore/schemas";
import type { Artifact } from "@pecore/schemas";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "./button";
import { CodeBlock, TextTable } from "./data";
import { DiffView } from "./diff";
import { Alert, EmptyState } from "./feedback";
import { Inline, Stack } from "./layout";
import { BulletList, Text } from "./text";

export { diffFiles } from "./diff";

function json(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

function Markdown({ children, linked }: { children: string; linked: boolean }) {
  return <ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children: text }) => linked && href?.startsWith("https://")
      ? <a href={href} target="_blank" rel="noreferrer">{text}</a>
      : <span>{text}</span>,
    table: ({ children: rows }) => <TextTable>{rows}</TextTable>,
  }}>{children}</ReactMarkdown>;
}

function Plain({ content }: { content: string }) {
  return <CodeBlock>{content}</CodeBlock>;
}

function ArtifactList<T>({ view, pages, onPageChange, items, render }: {
  view: string;
  pages: Readonly<Record<string, number>>;
  onPageChange?: ((view: string, page: number) => void) | undefined;
  items: T[];
  render(item: T, index: number): ReactNode;
}) {
  const size: number = 50;
  const page: number = pages[view] ?? 0;
  const index: number = Math.min(page, Math.max(0, Math.ceil(items.length / size) - 1));
  if (!items.length) return null;
  return (
    <>
      <BulletList>{items.slice(index * size, (index + 1) * size).map((item, offset) => <li key={index * size + offset}>{render(item, index * size + offset)}</li>)}</BulletList>
      {items.length > size && (
        <Inline>
          <Button disabled={index === 0} onClick={() => onPageChange?.(view, index - 1)}>Previous</Button>
          <Button disabled={(index + 1) * size >= items.length} onClick={() => onPageChange?.(view, index + 1)}>Show more</Button>
        </Inline>
      )}
    </>
  );
}

export type ReviewLine = { file: string; line: number };

export function ArtifactView({
  artifact, content, analysis, linked = true, onComment, view = "",
  pages = {}, onPageChange, open = {}, onOpenChange, limit = 30, onLimitChange,
}: {
  artifact: Pick<Artifact, "type">;
  content: string;
  analysis?: CodeAnalysisArtifact | undefined;
  linked?: boolean;
  onComment?: ((line: ReviewLine) => void) | undefined;
  view?: string;
  pages?: Readonly<Record<string, number>>;
  onPageChange?: ((view: string, page: number) => void) | undefined;
  open?: Readonly<Record<string, boolean>>;
  onOpenChange?: ((key: string, open: boolean) => void) | undefined;
  limit?: number;
  onLimitChange?: ((limit: number) => void) | undefined;
}) {
  switch (artifact.type) {
    case "diff":
      return <DiffView view={view} content={content} risk={analysis} onComment={onComment}
        open={open} onOpenChange={onOpenChange} limit={limit} onLimitChange={onLimitChange} />;
    case "spec": {
      const spec = SpecArtifact.safeParse(json(content));
      if (!spec.success) return <Plain content={content} />;
      return <><h3>{spec.data.feature}</h3><ArtifactList view={view} pages={pages} onPageChange={onPageChange} items={spec.data.scenarios} render={({ name, given, when, then, examples }, index) => <>
        <strong>{name}</strong>
        <p>Given {given.join(" · ")}</p><p>When {when}</p><p>Then {then.join(" · ")}</p>
        {examples && <ArtifactList view={`${view}:examples:${index}`} pages={pages} onPageChange={onPageChange} items={examples} render={(example) => <>{Object.entries(example).map(([key, value]) => `${key} = ${value}`).join(" · ")}</>} />}
      </>} /></>;
    }
    case "code_review": {
      const review = CodeReviewArtifact.safeParse(json(content));
      return review.success ? <>
        <Markdown linked={linked}>{review.data.body}</Markdown>
        <ArtifactList view={view} pages={pages} onPageChange={onPageChange} items={review.data.comments} render={({ file, line, hunk, text }) => (
          <><code>{line === undefined ? `${file} · Hunk ${(hunk ?? 0) + 1}` : `${file}:${line}`}</code><Markdown linked={linked}>{text}</Markdown></>
        )} />
      </> : <Plain content={content} />;
    }
    case "code_analysis": {
      const result = CodeAnalysisArtifact.safeParse(json(content));
      return result.success ? <>
        <Markdown linked={linked}>{result.data.summary}</Markdown>
        <ArtifactList view={view} pages={pages} onPageChange={onPageChange} items={result.data.hunks} render={({ file, hunk, level, text }) => (
          <><code>{file} · Hunk {hunk + 1}</code> · {level}<Markdown linked={linked}>{text}</Markdown></>
        )} />
      </> : <Plain content={content} />;
    }
    case "pull_request": {
      const request = PullRequestArtifact.safeParse(json(content));
      return request.success ? <><h3>{request.data.title}</h3><Markdown linked={linked}>{request.data.body}</Markdown>
        {request.data.url && (linked && request.data.url.startsWith("https://")
          ? <a href={request.data.url} target="_blank" rel="noreferrer">{request.data.url}</a>
          : <Text mono>{request.data.url}</Text>)}</> : <Plain content={content} />;
    }
    default:
      return <Plain content={content} />;
  }
}

export function ArtifactLoading() {
  return <EmptyState title="Loading artifact…" />;
}

export function PullRequestLink({ url, linked = true }: { url: string; linked?: boolean }) {
  return linked && url.startsWith("https://") ? <a href={url} target="_blank" rel="noreferrer">{url}</a> : <span>{url}</span>;
}

export function ArtifactChanged() {
  return <Alert tone="warning">This artifact differs from the version recorded for this item.</Alert>;
}

export function ArtifactStack({ children }: { children: ReactNode }) {
  return <Stack>{children}</Stack>;
}
