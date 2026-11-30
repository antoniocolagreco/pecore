import type { ReactNode } from "react";
import { Link } from "react-router";
import { Artifact, HumanInterface } from "@pecore/schemas";
import type { CodeReviewArtifact, QueueItemView } from "@pecore/schemas";
import { Button } from "./button";
import { CodeSnapshot } from "./code-snapshot";
import { CodeBlock, Details, Item, ItemList } from "./data";
import { Alert, EmptyState, ErrorText } from "./feedback";
import { FieldGroup, TextArea } from "./field";
import { Inline, Stack } from "./layout";
import { Dialog } from "./overlay";
import { Text } from "./text";

const positive: ReadonlySet<string> = new Set(["approved", "approve", "confirm", "accept", "yes", "continue", "retry", "allow", "start", "post"]);
const negative: ReadonlySet<string> = new Set(["rejected", "reject", "deny", "stop", "no", "abort", "cancel", "fail"]);

export type ReviewLine = { file: string; line: number };

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function Snapshot({ value }: { value: unknown }) {
  if (value !== null && typeof value === "object") return <CodeSnapshot content={JSON.stringify(value, null, 2)} language="json" label="Details" />;
  return <CodeBlock>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</CodeBlock>;
}

const artifactLabel: Record<Artifact["type"], string> = {
  feedback: "Feedback", log: "Log", diff: "Changes", spec: "Spec", code_review: "Code review", code_analysis: "Code analysis", sha: "Commit SHA", pull_request: "Pull request", attachment: "Attachment",
};
const reportOrder: Artifact["type"][] = ["spec", "code_analysis", "code_review", "feedback", "log", "pull_request", "sha"];

type ArtifactRenderer = (artifact: Artifact, analysis?: Artifact | undefined, onComment?: ((line: ReviewLine) => void) | undefined) => ReactNode;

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
  const reports: Artifact[] = artifacts.filter((a) => a.type === "code_analysis" || a.type === "code_review");
  return (
    <Stack>
      <FieldGroup label="Changes">{renderArtifact(diff, reports.find(({ type }) => type === "code_analysis"), onComment)}</FieldGroup>
      {reports.length > 0 && <Shown artifacts={reports} renderArtifact={renderArtifact} />}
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

function Subject({ item, connected, onComment, renderArtifact }: { item: QueueItemView; connected: boolean; onComment: ((line: ReviewLine) => void) | undefined; renderArtifact: ArtifactRenderer }) {
  const subject: Record<string, unknown> = record(item.subject);
  switch (item.kind) {
    case "human-node": {
      const artifacts = Artifact.array().safeParse(subject.show);
      const iface: HumanInterface | undefined = humanInterface(subject);
      const View = iface ? humanViews[iface] : undefined;
      return (
        <>
          {typeof subject.node === "string" && <div>Node: {subject.node}</div>}
          {typeof subject.description === "string" && <div>{subject.description}</div>}
          {iface !== "decision" && typeof subject.filesHash === "string" && <div>Files hash: <code>{subject.filesHash}</code></div>}
          {connected && item.jobId ? <Link to={`/jobs/${item.jobId}`}>Open the job</Link> : null}
          {typeof record(subject.job).request === "string" && <section><strong>{String(record(subject.job).title)}</strong><p>{String(record(subject.job).request)}</p></section>}
          {View && artifacts.success ? <View artifacts={artifacts.data} onComment={onComment} renderArtifact={renderArtifact} /> : <Snapshot value={item.subject} />}
        </>
      );
    }
    case "outbound":
      return (
        <>
          <Alert tone="accent">The Project Manager wants to post this on ticket {String(subject.ticketId)} of {item.projectId}. Nothing is posted until you choose post.</Alert>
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

export function ConfirmItemDetail({ item, replacement, connected, locked, submitted, title, line, comments, inline, note, acceptsNote, busy, error, onComment, onCloseComment, onInlineChange, onAddComment, onRemoveComment, onNoteChange, onAnswer, renderArtifact, noteDescription }: {
  item: QueueItemView;
  replacement: QueueItemView | undefined;
  connected: boolean;
  locked: boolean;
  submitted: string | null;
  title: string;
  line: ReviewLine | null;
  comments: CodeReviewArtifact["comments"];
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
        <Alert
          tone={item.state === "cancelled" ? "neutral" : "success"}
          actions={replacement && connected && <Link to={`/notifications/${replacement.id}`}>Open newest item</Link>}
        >
          {item.state === "cancelled" ? "Item cancelled." : `Item resolved${item.choice ?? submitted ? ` (${item.choice ?? submitted})` : ""}.`}
          {item.note && <div>{item.note}</div>}
        </Alert>
      )}
      <Text size="lg" weight="strong">{title}</Text>
      <Subject item={item} connected={connected} onComment={onComment} renderArtifact={renderArtifact} />
      <Text tone="faint" size="sm">SHA-256 <code>{item.subjectHash}</code></Text>
      {!locked && (
        <Stack>
          {line && <Dialog open onOpenChange={(open) => { if (!open) onCloseComment(); }} title={`Comment on ${line.file}:${line.line}`} footer={<>
            <Button onClick={onCloseComment}>Cancel</Button>
            <Button variant="primary" disabled={!inline.trim()} onClick={onAddComment}>Add comment</Button>
          </>}>
            <TextArea label="Comment" value={inline} onValueChange={onInlineChange} autoFocus />
          </Dialog>}
          {comments.length > 0 && <ItemList label="Comments">{comments.map(({ file, line, text }, index) => <Item key={index}
            title={<Text mono size="sm">{file}:{line}</Text>} detail={text}
            actions={<Button size="sm" disabled={busy} onClick={() => onRemoveComment(index)}>Remove</Button>} />)}</ItemList>}
          {acceptsNote && <TextArea label="Note" description={noteDescription} value={note} onValueChange={onNoteChange} disabled={!connected || busy} placeholder="Optional: what should change, or why" />}
          <Inline>
            {item.choices.map((choice) => (
              <Button
                key={choice}
                variant={positive.has(choice) ? "primary" : negative.has(choice) ? "danger" : "secondary"}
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
