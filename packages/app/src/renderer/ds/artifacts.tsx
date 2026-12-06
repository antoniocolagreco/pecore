import { CodeReviewArtifact, PullRequestArtifact, SpecArtifact } from "@pecore/schemas";
import type { Artifact, Review, RiskSnippet, Snippet } from "@pecore/schemas";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "./button";
import { CodeBlock, TextTable } from "./data";
import { DiffView } from "./diff";
import { Badge, EmptyState, Notice, Skeleton } from "./feedback";
import { FieldGroup } from "./field";
import { Inline, Stack } from "./layout";
import { BulletList, Text, VisuallyHidden } from "./text";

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
  onPageChange(list: string, page: number): void;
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
          <Button disabled={index === 0} onClick={() => onPageChange(view, index - 1)}>Previous</Button>
          <Button disabled={(index + 1) * size >= items.length} onClick={() => onPageChange(view, index + 1)}>Show more</Button>
        </Inline>
      )}
    </>
  );
}

export type ReviewLine = Snippet;

export type ArtifactViewState = {
  pages: Readonly<Record<string, number>>;
  onPageChange(list: string, page: number): void;
  collapsedFiles: ReadonlySet<string>;
  onCollapseChange(name: string, collapsed: boolean): void;
  limit: number;
  onLimitChange(limit: number): void;
};

function snippetLabel(location: Snippet | null): string {
  if (!location) return "General";
  const lines: string = location.startLine === location.endLine ? `${location.startLine}` : `${location.startLine}–${location.endLine}`;
  return `${location.path}:${lines} · ${location.side}`;
}

function verdictTone(verdict: Review["verdict"]): "success" | "warning" | "neutral" {
  return verdict === "approved" ? "success" : verdict === "changes_requested" ? "warning" : "neutral";
}

function ChangeRequestList({ review, linked }: { review: Review; linked: boolean }) {
  if (!review.changeRequests.length) return null;
  return (
    <BulletList>
      {review.changeRequests.map((request) => <li key={request.id}>
        <Inline>
          <Badge tone={request.status === "open" ? "warning" : request.status === "addressed" ? "accent" : "success"}>{request.status}</Badge>
          <code>{snippetLabel(request.location)}</code>
        </Inline>
        <Markdown linked={linked}>{request.description}</Markdown>
        <Markdown linked={linked}>{request.reason}</Markdown>
        {request.suggestedCode && <CodeBlock>{request.suggestedCode}</CodeBlock>}
      </li>)}
    </BulletList>
  );
}

function ReviewView({ review, linked, view, state }: { review: Review; linked: boolean; view: string; state: ArtifactViewState }) {
  return (
    <FieldGroup label={`${review.author.name} · ${review.verdict}`}>
      <Inline><Badge tone={verdictTone(review.verdict)}>{review.verdict}</Badge><Text size="sm" tone="faint">{review.author.type} · {review.headSha.slice(0, 8)}</Text></Inline>
      {review.summary && <Markdown linked={linked}>{review.summary}</Markdown>}
      <ArtifactList view={`${view}:comments:${review.id}`} pages={state.pages} onPageChange={state.onPageChange} items={review.comments} render={(comment) => (
        <><code>{snippetLabel(comment.location)}</code><Markdown linked={linked}>{comment.body}</Markdown></>
      )} />
      <ChangeRequestList review={review} linked={linked} />
    </FieldGroup>
  );
}

function RiskList({ snippets, linked }: { snippets: RiskSnippet[]; linked: boolean }) {
  if (!snippets.length) return <Text tone="muted">No risky snippets since the last human approval.</Text>;
  return (
    <BulletList>
      {snippets.map((snippet, index) => <li key={`${snippet.location.path}:${snippet.location.side}:${snippet.location.startLine}:${index}`}>
        <code>{snippetLabel(snippet.location)}</code>
        <Text weight="strong">{snippet.description}</Text>
        <Markdown linked={linked}>{snippet.riskAnalysis}</Markdown>
      </li>)}
    </BulletList>
  );
}

export function CodeReviewView({ content, linked = true, state, view = "" }: { content: string; linked?: boolean; state: ArtifactViewState; view?: string }) {
  const review = CodeReviewArtifact.safeParse(json(content));
  if (!review.success) return <Plain content={content} />;
  return (
    <Stack>
      <Text size="sm" tone="faint">Base commit <code>{review.data.baseSha}</code></Text>
      {review.data.reviews.length === 0 && <EmptyState title="No reviews yet." />}
      {review.data.reviews.map((entry) => <ReviewView key={entry.id} review={entry} linked={linked} view={view} state={state} />)}
      <FieldGroup label="Risky snippets"><RiskList snippets={review.data.riskSnippets} linked={linked} /></FieldGroup>
    </Stack>
  );
}

export function ArtifactView({
  artifact, content, risk, linked = true, onComment, view = "", state,
}: {
  artifact: Pick<Artifact, "type">;
  content: string;
  risk?: readonly RiskSnippet[] | undefined;
  linked?: boolean;
  onComment?: ((line: ReviewLine) => void) | undefined;
  view?: string;
  state: ArtifactViewState;
}) {
  switch (artifact.type) {
    case "diff":
      return <DiffView content={content} risk={risk} onComment={onComment} state={state} />;
    case "spec": {
      const spec = SpecArtifact.safeParse(json(content));
      if (!spec.success) return <Plain content={content} />;
      return <><h3>{spec.data.feature}</h3><ArtifactList view={view} pages={state.pages} onPageChange={state.onPageChange} items={spec.data.scenarios} render={({ name, given, when, then, examples }, index) => <>
        <strong>{name}</strong>
        <p>Given {given.join(" · ")}</p><p>When {when}</p><p>Then {then.join(" · ")}</p>
        {examples && <ArtifactList view={`${view}:examples:${index}`} pages={state.pages} onPageChange={state.onPageChange} items={examples} render={(example) => <>{Object.entries(example).map(([key, value]) => `${key} = ${value}`).join(" · ")}</>} />}
      </>} /></>;
    }
    case "code_review":
      return <CodeReviewView content={content} linked={linked} state={state} view={view} />;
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
  return (
    <Stack>
      <VisuallyHidden role="status">Loading artifact…</VisuallyHidden>
      <div aria-hidden="true">
        <Stack gap="item">
          <Skeleton width="64%" height={12} />
          <Skeleton width="94%" height={12} />
          <Skeleton width="88%" height={12} />
          <Skeleton width="71%" height={12} />
        </Stack>
      </div>
    </Stack>
  );
}

export function PullRequestLink({ url, linked = true }: { url: string; linked?: boolean }) {
  return linked && url.startsWith("https://") ? <a href={url} target="_blank" rel="noreferrer">{url}</a> : <span>{url}</span>;
}

export function ArtifactChanged() {
  return <Notice tone="warning">This artifact differs from the version recorded for this item.</Notice>;
}

export function ArtifactStack({ children }: { children: ReactNode }) {
  return <Stack>{children}</Stack>;
}
