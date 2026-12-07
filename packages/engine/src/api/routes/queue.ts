import { ReviewDraft } from "@pecore/schemas";
import type { QueueItemView } from "@pecore/schemas";
import type { Engine } from "../../main";
import { HttpError } from "../server";
import type { Handlers } from "../server";

type QueueDbRow = {
  id: string;
  job_id: string | null;
  kind: QueueItemView["kind"];
  subject: string;
  subject_hash: string;
  state: QueueItemView["state"];
  choices: string;
  choice: string | null;
  note: string | null;
  created_at: number;
  resolved_at: number | null;
};

const itemView = (projectId: string, r: QueueDbRow, hasRemovedArtifacts: boolean): QueueItemView => ({
  id: r.id,
  projectId,
  jobId: r.job_id,
  kind: r.kind,
  subject: JSON.parse(r.subject),
  subjectHash: r.subject_hash,
  choices: JSON.parse(r.choices) as string[],
  state: r.state,
  choice: r.choice,
  note: r.note,
  hasRemovedArtifacts,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
});

export function queueHandlers(engine: Engine) {
  return {
    listQuestions: async () => engine.pendingQuestions(),
    listQueue: async ({ query }) => {
      const out: QueueItemView[] = [];
      for (const [projectId, { ctx }] of engine.projects) {
        if (query.project !== undefined && query.project !== projectId) continue;
        const restartedAt = new Map<string, number | null>();
        const hasRemovedArtifacts = (row: QueueDbRow): boolean => {
          if (row.job_id === null) return false;
          let at = restartedAt.get(row.job_id);
          if (at === undefined) {
            at = ctx.db.db.prepare<[string], number>("SELECT MAX(at) FROM events WHERE job_id = ? AND type = 'job.recreated'").pluck().get(row.job_id) ?? null;
            restartedAt.set(row.job_id, at);
          }
          return at !== null && row.created_at < at;
        };
        if (query.id !== undefined) {
          const row = ctx.db.db.prepare("SELECT * FROM human_queue WHERE id = ?").get(query.id) as QueueDbRow | undefined;
          if (row) out.push(itemView(projectId, row, hasRemovedArtifacts(row)));
          continue;
        }
        const rows = (query.state === undefined ? ctx.db.db.prepare("SELECT * FROM human_queue ORDER BY id").all() : ctx.db.db.prepare("SELECT * FROM human_queue WHERE state = ? ORDER BY id").all(query.state)) as QueueDbRow[];
        out.push(...rows.map((r) => itemView(projectId, r, hasRemovedArtifacts(r))));
      }
      return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    answerQueue: async ({ params, body }) => {
      const { ctx, executor } = engine.findQueueItem(params.id);
      const item = ctx.db.db.prepare("SELECT state, subject_hash, choices, kind FROM human_queue WHERE id = ?").get(params.id) as Pick<QueueDbRow, "state" | "subject_hash" | "choices" | "kind">;
      if (item.state !== "open" || item.subject_hash !== body.hash) throw new HttpError("conflict", "the item changed, was resolved or was cancelled since it was shown");
      if (!(JSON.parse(item.choices) as string[]).includes(body.choice)) throw new HttpError("bad_request", `${body.choice} is not a choice of this item`);
      if (item.kind === "agent-question" && !body.note?.trim()) throw new HttpError("bad_request", "an answer is required");
      const review = ReviewDraft.safeParse(body.input);
      if (body.input !== undefined && item.kind === "human-node" && !review.success) throw new HttpError("bad_request", "Check the inline review comments.");
      await executor.answer(params.id, body.choice, body.note, body.hash, review.data);
      return { ok: true };
    },
  } satisfies Partial<Handlers>;
}
