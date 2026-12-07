import type { ReactNode } from "react";
import { Link } from "react-router";
import { Artifact, HumanInterface } from "@pecore/schemas";
import type { QueueItemView, ReviewDraft } from "@pecore/schemas";
import { Button } from "./button";
import { CodeSnapshot } from "./code-snapshot";
import { CodeBlock, Details, Item, ItemList } from "./data";
import { EmptyState, ErrorText, Notice, Skeleton } from "./feedback";
import { FieldGroup, TextArea } from "./field";
import { Inline, Stack } from "./layout";
import { Dialog } from "./overlay";
import { Text, VisuallyHidden } from "./text";

const positive: ReadonlySet<string> = new Set(["approved", "approve", "confirm", "accept", "yes", "continue", "retry", "allow", "start", "post"]);

export type ReviewLine = { path: string; side: "base" | "head"; startLine: number; endLine: number };

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function Snapshot({ value }: { value: unknown }) {
  if (value !== null && typeof value === "object") return <CodeSnapshot content={JSON.stringify(value, null, 2)} language="json" label="Details" />;
  return <CodeBlock>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</CodeBlock>;
}

const artifactLabel: Record<Artifact["type"], string> = {
  feedback: "Feedback", log: "Log", diff: "Changes", spec: "Spec", code_review: "Code review", sha: "Commit SHA", pull_request: "Pull request", pull_request_state: "Pull request state", attachment: "Attachment",
};
const reportOrder: Artifact["type"][] = ["spec", "code_review", "feedback", "log", "pull_request", "pull_request_state", "sha"];

type ArtifactRenderer = (artifact: Artifact, review?: Artifact | undefined, onComment?: ((line: ReviewLine) => void) | undefined) => ReactNode;

function Shown({ artifacts, renderArtifact }: { artifacts: Artifact[]; renderArtifact: ArtifactRenderer }) {
  const sorted: Artifact[] = [...artifacts].sort((a, b) => (reportOrder.indexOf(a.type) + 99) % 99 - (reportOrder.indexOf(b.type) + 99) % 99);
  return (
    <Stack>
      {sorted.map((a) => <FieldGroup key={`${a.jobId}:${a.run}:${a.name}:${a.type}`} label={artifactLabel[a.type]}>{renderArtifact(a)}</FieldGroup>)}
    </Stack>
  );
}

function CodeReview({ artifacts, onComment, renderArtifact }: { artifacts: Artifact[]; onComment?: ((line: ReviewLine) => void) | undefined; renderArtifact: ArtifactRenderer }) {
  const diff: Artifact | undefined = artifacts.find((a) => a.type === "diff");
  if (!diff) return <EmptyState title="No code changes to review." />;
  const review: Artifact | undefined = artifacts.findLast((a) => a.type === "code_review");
  return (
    <Stack>
      <FieldGroup label="Changes">{renderArtifact(diff, review, onComment)}</FieldGroup>
      {review && <Shown artifacts={[review]} renderArtifact={renderArtifact} />}
    </Stack>
  );
}

function ReportReview({ artifacts, renderArtifact }: { artifacts: Artifact[]; renderArtifact: ArtifactRenderer }) {
  return artifacts.length ? <Shown artifacts={artifacts} renderArtifact={renderArtifact} /> : <EmptyState title="No report to review." />;
}

function Decision({ artifacts, renderArtifact }: { artifacts: Artifact[]; renderArtifact: ArtifactRenderer }) {
  return artifacts.length ? <Shown artifacts={artifacts} renderArtifact={renderArtifact} /> : null;
}

const humanViews: Record<HumanInterface, (props: { artifacts: Artifact[]; onComment?: ((line: ReviewLine) => void) | undefined; renderArtifact: ArtifactRenderer }) => ReactNode> = {
  "code-review": CodeReview,
  "report-review": ReportReview,
  decision: Decision,
};

function humanInterface(subject: Record<string, unknown>): HumanInterface | undefined {
  return HumanInterface.safeParse(subject.interface).data;
}

function Subject({ item, connected, locked, onComment, renderArtifact }: { item: QueueItemView; connected: boolean; locked: boolean; onComment: ((line: ReviewLine) => void) | undefined; renderArtifact: ArtifactRenderer }) {
  const subject: Record<string, unknown> = record(item.subject);
  switch (item.kind) {
    case "human-node": {
      const artifacts = Artifact.array().safeParse(subject.show);
      const iface: HumanInterface | undefined = humanInterface(subject);
      const View = iface ? humanViews[iface] : undefined;
      const shouldHideArtifacts: boolean = item.state === "cancelled" || item.hasRemovedArtifacts;
      return (
        <>
          {typeof subject.node === "string" && <div>Node: {subject.node}</div>}
          {typeof subject.description === "string" && <div>{subject.description}</div>}
          {iface !== "decision" && typeof subject.filesHash === "string" && <div>Files hash: <code>{subject.filesHash}</code></div>}
          {connected && item.jobId ? <Link to={`/jobs/${item.jobId}`}>Open the job</Link> : null}
          {typeof record(subject.job).request === "string" && <section><strong>{String(record(subject.job).title)}</strong><p>{String(record(subject.job).request)}</p></section>}
          {subject.staleReview === true && !locked && <Notice tone="warning">The latest code review is out of date for these changes. Review the diff; run Code Review again to restore the comments and risky snippets.</Notice>}
          {shouldHideArtifacts
            ? artifacts.success && artifacts.data.length > 0 && <Notice tone="neutral">
              {item.state === "cancelled" ? "This item was cancelled." : "This item is from before a restart."} Its files and artifacts are not shown here.
            </Notice>
            : View && artifacts.success ? <View artifacts={artifacts.data} onComment={onComment} renderArtifact={renderArtifact} /> : <Snapshot value={item.subject} />}
        </>
      );
    }
    case "outbound":
      return (
        <>
          <Notice tone="warning">The Project Manager wants to post this on ticket {String(subject.ticketId)} of {item.projectId}. Nothing is posted until you choose post.</Notice>
          <Snapshot value={subject.text} />
        </>
      );
    case "round-limit":
      return (
        <Details>
          <dt>Edge</dt><dd><Snapshot value={subject.edge ?? "Unknown"} /></dd>
          <dt>Cap</dt><dd>{typeof subject.cap === "number" ? subject.cap : "Unknown"}</dd>
          <dt>Job</dt><dd>{connected && item.jobId ? <Link to={`/jobs/${item.jobId}`}>{item.jobId}</Link> : item.jobId}</dd>
        </Details>
      );
    default:
      return <Snapshot value={item.subject} />;
  }
}

export function ConfirmItemLoading() {
  return (
    <Stack>
      <VisuallyHidden role="status">Loading item…</VisuallyHidden>
      <div aria-hidden="true">
        <Stack gap="field">
          <Skeleton width="38%" height={18} />
          <Stack gap="item">
            <Skeleton width="100%" height={12} />
            <Skeleton width="92%" height={12} />
            <Skeleton width="74%" height={12} />
          </Stack>
        </Stack>
      </div>
    </Stack>
  );
}

export function ConfirmItemDetail({ item, replacement, connected, locked, submitted, title, line, comments, inline, note, acceptsNote, busy, error, onComment, onCloseComment, onInlineChange, onAddComment, onRemoveComment, onNoteChange, onAnswer, renderArtifact, noteDescription }: {
  item: QueueItemView;
  replacement: QueueItemView | undefined;
  connected: boolean;
  locked: boolean;
  submitted: string | null;
  title: string;
  line: ReviewLine | null;
  comments: ReviewDraft["comments"];
  inline: string;
  note: string;
  noteDescription: string;
  acceptsNote: boolean;
  busy: boolean;
  error: string | null;
  onComment: ((line: ReviewLine) => void) | undefined;
  onCloseComment(): void;
  onInlineChange(value: string): void;
  onAddComment(): void;
  onRemoveComment(index: number): void;
  onNoteChange(value: string): void;
  onAnswer(choice: string): void;
  renderArtifact: ArtifactRenderer;
}) {
  return (
    <Stack>
      {locked && (
        <Stack>
          <Text weight="strong">{item.state === "cancelled" ? "Item cancelled." : `Item resolved${item.choice ?? submitted ? ` (${item.choice ?? submitted})` : ""}.`}</Text>
          {item.note && <Text>{item.note}</Text>}
          {replacement && connected && <Link to={`/notifications/${replacement.id}`}>Open newest item</Link>}
        </Stack>
      )}
      <Text size="lg" weight="strong">{title}</Text>
      <Subject item={item} connected={connected} locked={locked} onComment={onComment} renderArtifact={renderArtifact} />
      <Text tone="faint" size="sm">SHA-256 <code>{item.subjectHash}</code></Text>
      {!locked && (
        <Stack>
          {line && <Dialog open onOpenChange={(open) => { if (!open) onCloseComment(); }} title={`Comment on ${line.path}:${line.startLine}`} footer={<>
            <Button onClick={onCloseComment}>Cancel</Button>
            <Button variant="primary" disabled={!inline.trim()} onClick={onAddComment}>Add comment</Button>
          </>}>
            <TextArea label="Comment" value={inline} onValueChange={onInlineChange} autoFocus />
          </Dialog>}
          {comments.length > 0 && <ItemList label="Comments">{comments.map(({ location, body }, index) => <Item key={index}
            title={<Text mono size="sm">{location ? `${location.path}:${location.startLine}${location.endLine === location.startLine ? "" : `–${location.endLine}`}` : "General"}</Text>} detail={body}
            actions={<Button size="sm" variant="ghost" disabled={busy} onClick={() => onRemoveComment(index)}>Remove</Button>} />)}</ItemList>}
          {acceptsNote && <TextArea label="Note" description={noteDescription} value={note} onValueChange={onNoteChange} disabled={!connected || busy} placeholder="Optional: what should change, or why" />}
          <Inline>
            {[...item.choices].sort((first, second) => Number(positive.has(first)) - Number(positive.has(second))).map((choice) => (
              <Button
                key={choice}
                variant={positive.has(choice) ? "primary" : "secondary"}
                disabled={!connected || busy}
                onClick={() => onAnswer(choice)}
              >
                {choice === "approved" ? "Approve" : choice === "changes_requested" ? "Request changes" : choice === "rejected" ? "Reject" : choice.charAt(0).toUpperCase() + choice.slice(1)}
              </Button>
            ))}
          </Inline>
        </Stack>
      )}
      <ErrorText error={error} />
    </Stack>
  );
}
