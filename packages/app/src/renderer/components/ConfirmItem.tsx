import { useState } from "react";
import { HumanInterface, humanInterfaces } from "@pecore/schemas";
import type { CodeReviewArtifact, QueueItemView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ArtifactLoader } from "./ArtifactView";
import { ConfirmItemDetail } from "../ds/confirm-item";
import type { ReviewLine } from "../ds/confirm-item";
import { EmptyState, ErrorText } from "../ds/feedback";

export const queueKindLabel: Record<QueueItemView["kind"], string> = {
  "human-node": "Human step",
  "engine-node": "Engine node",
  "recipe-change": "Workflow change",
  import: "Import",
  services: "Services",
  ticket: "Untrusted ticket",
  "round-limit": "Round limit",
  "agent-question": "Agent question",
  outbound: "Comment to post",
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function humanInterface(subject: Record<string, unknown>): HumanInterface | undefined {
  return HumanInterface.safeParse(subject.interface).data;
}

function ItemDetail({ item, replacement, reload, onDone }: {
  item: QueueItemView;
  replacement: QueueItemView | undefined;
  reload(): void;
  onDone?(): void;
}) {
  const connected: boolean = useConnected();
  const [line, setLine] = useState<ReviewLine | null>(null);
  const [comments, setComments] = useState<CodeReviewArtifact["comments"]>([]);
  const [inline, setInline] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const subject: Record<string, unknown> = record(item.subject);
  const notes: string[] = item.kind === "human-node" && Array.isArray(subject.notes) ? subject.notes.filter((outcome): outcome is string => typeof outcome === "string") : [];
  const iface: HumanInterface | undefined = item.kind === "human-node" ? humanInterface(subject) : undefined;
  const inlineReview: boolean = iface === "code-review" && subject.inlineReview === true;
  const answer = useAction(async (choice: string) => {
    try {
      await call("answerQueue", {
        params: { id: item.id },
        body: { choice, note: notes.includes(choice) && note ? note : null, hash: item.subjectHash,
          ...(inlineReview && choice === "changes_requested" ? { input: { body: note, comments } } : {}),
        },
      });
      setSubmitted(choice);
      onDone?.();
    } finally {
      reload();
    }
  });
  const locked: boolean = item.state !== "open" || submitted !== null;
  const closeComment = (): void => {
    setInline("");
    setLine(null);
  };
  const addComment = (): void => {
    if (!line) return;
    setComments([...comments, { ...line, text: inline.trim() }]);
    closeComment();
  };
  return <ConfirmItemDetail
    item={item}
    replacement={replacement}
    connected={connected}
    locked={locked}
    submitted={submitted}
    title={iface ? humanInterfaces[iface].label : queueKindLabel[item.kind]}
    line={line}
    comments={comments}
    inline={inline}
    note={note}
    noteDescription={`Sent with ${notes.join(", ")}`}
    acceptsNote={notes.length > 0}
    busy={answer.busy}
    error={answer.error}
    onComment={inlineReview && !locked && connected && !answer.busy ? setLine : undefined}
    onCloseComment={closeComment}
    onInlineChange={setInline}
    onAddComment={addComment}
    onRemoveComment={(index) => setComments(comments.filter((_, i) => i !== index))}
    onNoteChange={setNote}
    onAnswer={(choice) => void answer.run(choice)}
    renderArtifact={(artifact, analysis, onComment) => <ArtifactLoader artifact={artifact} analysis={analysis} onComment={onComment} />}
  />;
}

export function ConfirmItem({ itemId, onDone }: { itemId: string; onDone?(): void }) {
  const queue = useData(() => call("listQueue", { query: {} }), [], (m) => m.type === "queue.updated");
  const item: QueueItemView | undefined = queue.data?.find((entry) => entry.id === itemId);
  const replacement: QueueItemView | undefined = item?.jobId ? queue.data?.findLast(
    (entry) => entry.id !== item.id && entry.projectId === item.projectId && entry.jobId === item.jobId && entry.state === "open",
  ) : undefined;
  return (
    <>
      <ErrorText error={queue.error} />
      {item ? <ItemDetail key={item.id} item={item} replacement={replacement} reload={queue.reload} onDone={onDone} /> : !queue.error && <EmptyState title={queue.loading ? "Loading item…" : "Item not found"} />}
    </>
  );
}
