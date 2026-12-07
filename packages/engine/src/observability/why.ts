import type { QueueKind, WhyReason, WhyView } from "@pecore/schemas";
import type { JobRow, ProjectContext } from "../graph/executor";

type WaitingRun = {
  id: string;
  node: string;
  waiting_reason: string | null;
  reset_at: number | null;
  queue_item_id: string | null;
  auth_account: string | null;
};

const reason = (r: Partial<WhyReason> & Pick<WhyReason, "reason" | "text">): WhyReason => ({
  nodeRunId: null,
  until: null,
  queueItemId: null,
  queueKind: null,
  queueEscalated: null,
  account: null,
  jobId: null,
  ...r,
});

function queuedReason(ctx: ProjectContext, job: JobRow, globalPause: boolean): WhyReason {
  const parent = job.parent_job_id ? (ctx.db.db.prepare("SELECT id, title, state FROM jobs WHERE id = ?").get(job.parent_job_id) as Pick<JobRow, "id" | "title" | "state"> | undefined) : undefined;
  const account: string | null = ctx.project.repositories.find(({ id }) => id === job.repository_id)?.remote?.account ?? null;
  switch (job.waiting_reason) {
    case "parent_job":
      return reason({ reason: "parent_job", text: `Waits for the parent job "${parent?.title ?? job.parent_job_id}" to finish its work`, jobId: job.parent_job_id });
    case "parent_failed":
      return reason({ reason: "parent_failed", text: `The parent job "${parent?.title ?? job.parent_job_id}" ended ${parent?.state ?? "without success"}: resume the parent or stop this job`, jobId: job.parent_job_id });
    case "concurrency":
      return reason({ reason: "concurrency", text: "Waits for a free job slot" });
    case "disk":
      return reason({ reason: "disk", text: `Free disk is below ${ctx.settings.minFreeDiskGb} GB` });
    case "network":
      return reason({ reason: "network", text: `Could not fetch ${job.target} from the forge: no network or the forge is down; retrying`, account });
    case "auth":
      return reason({ reason: "auth", text: `Could not fetch ${job.target}: the login of account ${account ?? "?"} expired or does not match; log in and recheck`, account });
    default:
      return globalPause ? reason({ reason: "global_pause", text: "The global pause is on: queued jobs do not start" }) : reason({ reason: "scheduler", text: "Waits for the scheduler" });
  }
}

function runReason(ctx: ProjectContext, r: WaitingRun): WhyReason {
  const base = { nodeRunId: r.id, until: r.reset_at, queueItemId: r.queue_item_id };
  const account = r.auth_account ?? (ctx.db.db.prepare("SELECT account FROM attempts WHERE node_run_id = ? ORDER BY started_at DESC LIMIT 1").get(r.id) as { account: string | null } | undefined)?.account ?? null;
  const n = r.node;
  switch (r.waiting_reason) {
    case "concurrency":
      return reason({ ...base, reason: "concurrency", text: `Node ${n} waits for a free slot` });
    case "quota":
      return reason({ ...base, account, reason: "quota", text: `Node ${n} waits for the quota of account ${account ?? "?"}${r.reset_at ? "" : " (reset time unknown)"}` });
    case "rate_limit":
      return reason({ ...base, account, reason: "rate_limit", text: `Node ${n} waits for the rate limit of account ${account ?? "?"}` });
    case "human": {
      const item = ctx.db.db.prepare("SELECT kind, escalated_at, subject ->> '$.interface' AS human_interface FROM human_queue WHERE id = ?").get(r.queue_item_id) as { kind: QueueKind; escalated_at: number | null; human_interface: string | null } | undefined;
      const escalated: boolean = item?.escalated_at != null;
      const text: string = item?.kind === "agent-question"
        ? escalated ? `Node ${n} waits for your answer in Notifications` : `Node ${n} waits for the Project Manager's answer`
        : `Node ${n} waits for your ${item?.human_interface === "decision" ? "decision" : "review"} in Notifications`;
      return reason({ ...base, queueKind: item?.kind ?? null, queueEscalated: item?.kind === "agent-question" ? escalated : null, reason: "human", text });
    }
    case "services":
      return reason({ ...base, reason: "services", text: `Node ${n} waits for the job's services to be healthy` });
    case "round_limit":
      return reason({ ...base, reason: "round_limit", text: `Node ${n}: the round limit is reached; allow more rounds or fail the job in the Inbox` });
    case "network":
      return reason({ ...base, account, reason: "network", text: `Node ${n} cannot reach the forge: no network or the forge is down; retrying` });
    case "auth":
      return reason({ ...base, account, reason: "auth", text: `Node ${n}: the login of account ${account ?? "?"} expired or does not match; log in and recheck` });
    case "disk":
      return reason({ ...base, reason: "disk", text: `Node ${n}: free disk is below ${ctx.settings.minFreeDiskGb} GB` });
    case "node_wait":
      return reason({ ...base, reason: "node_wait", text: `Node ${n} is waiting. Next check` });
    default:
      return reason({ ...base, reason: r.waiting_reason ?? "unknown", text: `Node ${n} waits (${r.waiting_reason ?? "no reason recorded"})` });
  }
}

export function whyJob(ctx: ProjectContext, job: JobRow, globalPause: boolean): WhyView {
  const reasons: WhyReason[] = [];
  if (job.state === "running" || job.state === "waiting" || job.state === "paused") {
    const restart = ctx.db.events(job.id).findLast((event) => event.type === "job.restarted");
    if (restart?.type === "job.restarted") reasons.push(reason({ reason: "restart", text: `Restarted from Start: ${restart.payload.reason}` }));
  }
  const retarget = ctx.db.events(job.id).filter((event) => event.type === "job.retarget_requested" || event.type === "job.retarget_done" || event.type === "job.retarget_unsupported").at(-1);
  if (retarget?.type === "job.retarget_unsupported") {
    reasons.push(reason({ reason: "retarget_unsupported", text: `This forge cannot retarget the pull request to ${retarget.payload.target}.` }));
  }
  if (job.state === "queued") reasons.push(queuedReason(ctx, job, globalPause));
  if (job.state === "paused")
    reasons.push(job.waiting_reason === "quit" ? reason({ reason: "quit", text: "Paused when the app quit: press Play to continue" }) : reason({ reason: "user", text: "Paused by you: press Play to continue" }));
  if (job.state === "stopped" && job.failure_reason === "AGENT_UNAVAILABLE") {
    const stopped = ctx.db.events(job.id).findLast((event) => event.type === "job.state_changed");
    reasons.push(reason({ reason: "AGENT_UNAVAILABLE", text: stopped?.payload.detail ?? "Agent unavailable." }));
  }
  if (job.state === "failed" && job.failure_reason === "AGENT_FAILED_JOB") {
    const failed = ctx.db.events(job.id).findLast((event) => event.type === "job.state_changed");
    if (failed?.payload.detail) reasons.push(reason({ reason: job.failure_reason, text: failed.payload.detail }));
  }
  if (job.state === "waiting") {
    const runs = ctx.db.db
      .prepare("SELECT id, node, waiting_reason, reset_at, queue_item_id, auth_account FROM node_runs WHERE job_id = ? AND state = 'waiting' ORDER BY rowid")
      .all(job.id) as WaitingRun[];
    for (const r of runs) reasons.push(runReason(ctx, r));
  }
  return { jobId: job.id, state: job.state, reasons };
}
