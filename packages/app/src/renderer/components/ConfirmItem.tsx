import { useEffect, useState } from "react";
import { HumanInterface, humanInterfaces } from "@pecore/schemas";
import type { QueueItemView, ReviewDraft } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import type { Data } from "../api/hooks";
import { useConnected } from "../api/live";
import { ArtifactLoader } from "./ArtifactView";
import { ConfirmItemDetail, ConfirmItemLoading } from "../ds/confirm-item";
import type { ReviewLine } from "../ds/confirm-item";
import { EmptyState, ErrorText } from "../ds/feedback";
import { useDelayedLoading } from "./useDelayedLoading";

export const queueKindLabel: Record<QueueItemView["kind"], string> = {
  "human-node": "Human step",
  "engine-node": "Engine node",
  "workflow-change": "Workflow change",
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
  const [comments, setComments] = useState<ReviewDraft["comments"]>([]);
  const [inline, setInline] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const subject: Record<string, unknown> = record(item.subject);
  const notes: string[] = item.kind === "human-node" && Array.isArray(subject.notes) ? subject.notes.filter((outcome): outcome is string => typeof outcome === "string") : [];
  const iface: HumanInterface | undefined = item.kind === "human-node" ? humanInterface(subject) : undefined;
  const inlineReview: boolean = iface === "code-review";
  const answer = useAction(async (choice: string) => {
    try {
      await call("answerQueue", {
        params: { id: item.id },
        body: { choice, note: notes.includes(choice) && note ? note : null, hash: item.subjectHash,
          ...(inlineReview ? { input: { summary: note, comments } } : {}),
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
    setComments([...comments, { location: line, body: inline.trim() }]);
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
    noteDescription={iface === "code-review" ? "Optional: the review summary" : `Sent with ${notes.join(", ")}`}
    acceptsNote={iface === "code-review" || notes.length > 0}
    busy={answer.busy}
    error={answer.error}
    onComment={inlineReview && !locked && connected && !answer.busy ? setLine : undefined}
    onCloseComment={closeComment}
    onInlineChange={setInline}
    onAddComment={addComment}
    onRemoveComment={(index) => setComments(comments.filter((_, i) => i !== index))}
    onNoteChange={setNote}
    onAnswer={(choice) => void answer.run(choice)}
    renderArtifact={(artifact, review, onComment) => <ArtifactLoader artifact={artifact} review={review} onComment={onComment} />}
  />;
}

type QueueLookup = { itemId: string; item: QueueItemView | null; error: unknown };

export function ConfirmItem({ itemId, queue, onDone }: { itemId: string; queue: Data<QueueItemView[]>; onDone?(): void }) {
  const queued: QueueItemView | undefined = queue.data?.find((entry) => entry.id === itemId);
  const needsLookup: boolean = !queued && queue.data !== undefined;
  const lookup = useData<QueueLookup | null>(async () => {
    if (!needsLookup) return null;
    try {
      const [found] = await call("listQueue", { query: { id: itemId } });
      return { itemId, item: found ?? null, error: null };
    } catch (error) {
      return { itemId, item: null, error };
    }
  }, [itemId, needsLookup]);
  const lookupCurrent: QueueLookup | undefined = lookup.data && lookup.data.itemId === itemId ? lookup.data : undefined;
  const [remembered, setRemembered] = useState<QueueItemView | null>(null);
  useEffect(() => {
    const next: QueueItemView | null | undefined = queued ?? lookupCurrent?.item;
    if (next) setRemembered(next);
  }, [queued, lookupCurrent]);
  const rememberedItem: QueueItemView | undefined = remembered?.id === itemId ? remembered : undefined;
  const item: QueueItemView | undefined = queued ?? lookupCurrent?.item
    ?? (lookupCurrent && !lookupCurrent.error ? undefined : rememberedItem);
  const replacement: QueueItemView | undefined = item?.jobId ? queue.data?.findLast(
    (entry) => entry.id !== item.id && entry.projectId === item.projectId && entry.jobId === item.jobId && entry.state === "open",
  ) : undefined;
  const lookupPending: boolean = needsLookup && !lookupCurrent;
  const loading: boolean = lookupPending || (queue.loading && !item);
  const error: unknown = (queue.loading ? null : queue.error) ?? lookupCurrent?.error;
  const showLoading = useDelayedLoading(!item && loading && !error);
  return (
    <>
      <ErrorText error={error} />
      {item ? <ItemDetail key={item.id} item={item} replacement={replacement} reload={queue.reload} onDone={onDone} />
        : showLoading && loading ? <ConfirmItemLoading />
          : !loading && !error ? <EmptyState title="Item not found" /> : null}
    </>
  );
}
