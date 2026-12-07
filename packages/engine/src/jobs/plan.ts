import { JobRequest } from "@pecore/schemas";
import type { ProjectRepository, Workflow, StoredEvent } from "@pecore/schemas";
import { hasUnblockStep } from "../definitions/workflow-check";
import type { ProjectContext } from "../graph/executor";
import { createJob, JobCreateError, jobRepository, jobWorkflowName, prepareJob } from "./create";

export type CreateJobsResult = { accepted: boolean; plan: JobRequest[]; jobIds: Record<string, string> };

type PlannedOrder = Extract<StoredEvent, { type: "order.planned" }>["payload"];
const creating: WeakMap<ProjectContext, Map<string, Promise<void>>> = new WeakMap();

function orderJobs(ctx: ProjectContext, orderId: string): Map<string, string> {
  const rows = ctx.db.db.prepare("SELECT id, order_key FROM jobs WHERE order_id = ?").all(orderId) as { id: string; order_key: string }[];
  return new Map(rows.map(({ id, order_key }) => [order_key, id]));
}

async function validatePlan(ctx: ProjectContext, plan: JobRequest[]): Promise<PlannedOrder["plan"]> {
  const parents: Map<string, { workflow: Workflow; repositoryId: string }> = new Map();
  const validated: PlannedOrder["plan"] = [];
  for (const entry of JobRequest.array().parse(plan)) {
    if (parents.has(entry.key)) throw new JobCreateError(`duplicate order key ${entry.key}`);
    const parentKey: string | undefined = entry.dependsOn[0];
    const parent = parentKey === undefined ? undefined : parents.get(parentKey);
    if (parentKey !== undefined) {
      if (!parent) throw new JobCreateError(`${entry.key} must depend on an earlier key`);
      if (!hasUnblockStep(parent.workflow, ctx.defs.nodes)) throw new JobCreateError(`the workflow for parent key ${parentKey} has no step marked Unblock child jobs`);
    }
    const repository: ProjectRepository = jobRepository(ctx, entry.repositoryId ?? parent?.repositoryId);
    if (parent && parent.repositoryId !== repository.id) throw new JobCreateError("A stacked job must use its parent job’s repository.");
    const workflow: string = jobWorkflowName(ctx, entry.workflow);
    parents.set(entry.key, { workflow: (await prepareJob(ctx, workflow, repository)).workflow, repositoryId: repository.id });
    validated.push({ ...entry, workflow, repositoryId: repository.id });
  }
  return validated;
}

async function createMissing(ctx: ProjectContext, { orderId, plan }: PlannedOrder): Promise<void> {
  const ids: Map<string, string> = orderJobs(ctx, orderId);
  try {
    for (const entry of plan) {
      if (ids.has(entry.key)) continue;
      const parentKey: string | undefined = entry.dependsOn[0];
      const parentJobId: string | null | undefined = parentKey === undefined ? null : ids.get(parentKey);
      if (parentJobId === undefined) throw new JobCreateError(`no job exists for parent key ${parentKey}`);
      const attachmentIds: string[] = entry.attachmentIds ?? [];
      if (attachmentIds.length && !ctx.orderAttachments) throw new JobCreateError("order attachments are unavailable");
      const id: string = await createJob(ctx, {
        jobRequest: entry,
        parentJobId,
        orderId,
        orderKey: entry.key,
        ...(attachmentIds.length ? { attachments: await ctx.orderAttachments!(orderId, attachmentIds) } : {}),
      });
      ids.set(entry.key, id);
    }
    const existing: Map<string, string> = orderJobs(ctx, orderId);
    if (!plan.every((entry) => existing.has(entry.key))) throw new JobCreateError(`order ${orderId} is missing jobs`);
    ctx.db.append([{ jobId: null, type: "order.done", payload: { orderId } }]);
  } finally {
    ctx.released();
  }
}

function finishPlan(ctx: ProjectContext, planned: PlannedOrder): Promise<void> {
  const active: Map<string, Promise<void>> = creating.get(ctx) ?? new Map();
  creating.set(ctx, active);
  const pending: Promise<void> | undefined = active.get(planned.orderId);
  if (pending) return pending;
  const completion: Promise<void> = Promise.resolve().then(() => createMissing(ctx, planned)).finally(() => active.delete(planned.orderId));
  active.set(planned.orderId, completion);
  return completion;
}

export async function planOrder(ctx: ProjectContext, orderId: string, plan: JobRequest[]): Promise<CreateJobsResult> {
  const events: StoredEvent[] = ctx.db.orderEvents(orderId);
  const stored = events.find((event) => event.type === "order.planned");
  if (stored) {
    const pending: Promise<void> | undefined = creating.get(ctx)?.get(orderId);
    if (pending) await pending.catch(() => undefined);
    else if (!events.some((event) => event.type === "order.done")) {
      await finishPlan(ctx, stored.payload).catch((error: unknown) => console.error(`order ${orderId}:`, error));
    }
    return { accepted: false, plan: stored.payload.plan, jobIds: Object.fromEntries(orderJobs(ctx, orderId)) };
  }
  if (events.some((event) => event.type === "order.dropped")) throw new JobCreateError(`order ${orderId} was dropped`);
  const validated: PlannedOrder["plan"] = await validatePlan(ctx, plan);
  const latest: StoredEvent[] = ctx.db.orderEvents(orderId);
  if (latest.some((event) => event.type === "order.planned" || event.type === "order.dropped")) return planOrder(ctx, orderId, plan);
  const payload: PlannedOrder = { orderId, plan: validated };
  ctx.db.append([{ jobId: null, type: "order.planned", payload }]);
  await finishPlan(ctx, payload);
  return { accepted: true, plan: validated, jobIds: Object.fromEntries(orderJobs(ctx, orderId)) };
}

export async function resumeOrders(ctx: ProjectContext): Promise<void> {
  const orderIds: string[] = ctx.db.db.prepare<[], string>(`
    SELECT DISTINCT json_extract(payload, '$.orderId') FROM events
    WHERE type = 'order.planned' AND json_extract(payload, '$.orderId') NOT IN
      (SELECT order_id FROM tickets_seen WHERE order_id IS NOT NULL)
  `).pluck().all();
  for (const id of orderIds) {
    const events: StoredEvent[] = ctx.db.orderEvents(id);
    const planned = events.find((event) => event.type === "order.planned");
    if (planned && !events.some((event) => event.type === "order.done")) {
      await finishPlan(ctx, planned.payload).catch((error: unknown) => console.error(`order ${id}:`, error));
    }
  }
}
