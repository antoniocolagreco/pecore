import { monotonicFactory } from "ulid";
import { definitionTitle, hasCommandAccount, isForgeOperation } from "@pecore/schemas";
import type { Artifact, JobDefinitions, JobRequest, Node, ProjectRepository, Workflow } from "@pecore/schemas";
import { checkWorkflow, hasUnblockStep, remoteIssues, workflowParameterIssues } from "../definitions/workflow-check";
import { definitionHash, jobDefinitions, jobNodes, snapshotNode } from "../definitions/snapshot";
import type { JobRow, ProjectContext } from "../graph/executor";
import { isFinal } from "../graph/job-machine";
import { ProjectLocationConflict, withProjectLocation } from "../projects/location";
import { repositoryAccount, repositoryDefinition } from "../runners/repository";
import { jobBranch } from "../workdir/repo";
import { canonicalJobRequest, jobRequest, jobRequestHash } from "./request";
import { fetchBase, unblockCommit } from "./stacked";

const ulid = monotonicFactory();

export class JobCreateError extends Error {}
export type JobAttachment = { name: string; data: Buffer };

function fail(e: unknown): never {
  throw new JobCreateError((e as Error).message);
}

export type CreateJob = {
  parentJobId?: string | null;
  orderId?: string;
  orderKey?: string;
  attachments?: JobAttachment[];
} & (
  | { jobRequest: JobRequest }
  | {
    title: string;
    request: string;
    ticketId?: string;
    workflow?: string;
    repositoryId?: string;
    baseBranch?: string;
  }
);

function requestForJob(req: CreateJob): JobRequest {
  if ("jobRequest" in req) return canonicalJobRequest(req.jobRequest);
  return jobRequest({
    key: req.orderKey ?? "job",
    title: req.title,
    request: req.request,
    ...(req.repositoryId !== undefined ? { repositoryId: req.repositoryId } : {}),
    ...(req.ticketId !== undefined ? { ticketId: req.ticketId } : {}),
    ...(req.workflow !== undefined ? { workflow: req.workflow } : {}),
    ...(req.baseBranch !== undefined ? { baseBranch: req.baseBranch } : {}),
  });
}

export function jobWorkflowName(ctx: ProjectContext, requested: string | undefined): string {
  if (requested !== undefined) return requested;
  const names: string[] = [...ctx.defs.workflows.keys()];
  if (names.length === 1) return names[0]!;
  throw new JobCreateError(names.length === 0 ? `project ${ctx.id} has no workflows; add one` : `project ${ctx.id} has ${names.length} workflows; choose one`);
}

function workflowForJob(ctx: ProjectContext, template: Workflow): Workflow {
  const vars: Record<string, unknown> = ctx.project.variables ?? {};
  const workflow: Workflow = {
    ...template,
    nodes: Object.fromEntries(Object.entries(template.nodes).map(([id, step]) => {
      if (!step.params) return [id, step];
      const params: Record<string, unknown> = Object.fromEntries(Object.entries(step.params).map(([name, value]) => {
        const variable: string | undefined = typeof value === "string" ? /^\{project\.vars\.([a-zA-Z][\w-]*)\}$/.exec(value)?.[1] : undefined;
        if (!variable) return [name, value];
        if (!Object.hasOwn(vars, variable)) throw new JobCreateError(`workflow ${template.name}, step ${id}: project variable ${variable} is missing`);
        return [name, vars[variable]];
      }));
      return [id, { ...step, params }];
    })),
  };
  return workflow;
}

export function jobRepository(ctx: ProjectContext, repositoryId: string | undefined): ProjectRepository {
  const repositories: ProjectRepository[] = ctx.project.repositories;
  if (repositoryId === undefined && repositories.length === 1) return repositories[0]!;
  if (repositoryId === undefined) throw new JobCreateError("Choose a repository for this job.");
  const repository: ProjectRepository | undefined = repositories.find(({ id }) => id === repositoryId);
  if (!repository) throw new JobCreateError(`Repository ${repositoryId} is not in this project.`);
  return repository;
}

export async function prepareJob(ctx: ProjectContext, name: string, repository: ProjectRepository): Promise<{ workflow: Workflow; definitions: JobDefinitions }> {
  const template: Workflow | undefined = ctx.defs.workflows.get(name);
  if (!template) throw new JobCreateError(`workflow ${name} not found in project ${ctx.id}`);
  const { nodeDir, sidecars } = ctx.defs;
  const workflowHash: string = definitionHash(template);
  const workflow: Workflow = workflowForJob(ctx, template);
  const nodes: Map<string, Node> = new Map(ctx.defs.nodes);
  const entries: JobDefinitions["nodes"] = {};
  const uses: Set<string> = new Set(Object.values(workflow.nodes).map(({ use }) => use));
  for (const use of uses) {
    const node: Node | undefined = nodes.get(use);
    if (node?.name === "delivery") {
      if (repository.remote === null || !ctx.forgeAccount(repository.remote.account)) {
        fail(new JobCreateError("Delivery needs a remote repository and its Git hosting account."));
      }
      continue;
    }
    if (!hasCommandAccount(node) || node.script || !isForgeOperation(use)) continue;
    try {
      const entry = await repositoryDefinition(ctx, node, repositoryAccount(ctx, node, repository));
      entries[use] = entry;
      nodes.set(use, entry.definition);
    } catch (error) {
      fail(error);
    }
  }
  const issues = [...checkWorkflow(workflow, nodes, repository.remote !== null), ...workflowParameterIssues(workflow, nodes)];
  if (issues.length) throw new JobCreateError(`Check the ${definitionTitle(name, template.title)} workflow. ${issues.map(({ message }) => message).join(" ")}`);
  for (const use of new Set(Object.values(workflow.nodes).map(({ use }) => use))) {
    if (Object.hasOwn(entries, use)) continue;
    const node: Node = nodes.get(use)!;
    try {
      entries[use] = await (hasCommandAccount(node)
        ? repositoryDefinition(ctx, node, repositoryAccount(ctx, node, repository), sidecars)
        : snapshotNode(node, nodeDir, sidecars));
    } catch (error) {
      fail(error);
    }
  }
  return { workflow, definitions: { workflowHash, nodes: entries } };
}

export async function createJob(ctx: ProjectContext, req: CreateJob): Promise<string> {
  return withProjectLocation(ctx, () => createJobInProject(ctx, req)).catch((error: unknown) => {
    if (error instanceof ProjectLocationConflict) fail(error);
    throw error;
  });
}

async function createJobInProject(ctx: ProjectContext, req: CreateJob): Promise<string> {
  if ((req.orderId === undefined) !== (req.orderKey === undefined)) throw new JobCreateError("orderId and orderKey must be set together");
  const input: JobRequest = requestForJob(req);
  const workflowName: string = jobWorkflowName(ctx, input.workflow);
  const parent: JobRow | null | undefined = req.parentJobId ? ctx.db.db.prepare<[string], JobRow>("SELECT * FROM jobs WHERE id = ?").get(req.parentJobId) : null;
  if (parent === undefined) throw new JobCreateError(`parent job ${req.parentJobId} not found`);
  const repository: ProjectRepository = jobRepository(ctx, input.repositoryId ?? parent?.repository_id);
  if (parent && parent.repository_id !== repository.id) throw new JobCreateError("A stacked job must use its parent job’s repository.");
  const { workflow, definitions } = await prepareJob(ctx, workflowName, repository);
  const allowCachedBase: boolean = remoteIssues(workflow, ctx.defs.nodes).length === 0;
  const request: JobRequest = canonicalJobRequest({ ...input, workflow: workflow.name, repositoryId: repository.id });
  const knowledgeByWorkflow = ctx.project.workflowKnowledge;
  if (knowledgeByWorkflow && Object.hasOwn(knowledgeByWorkflow, workflow.name)) definitions.knowledgeByStep = knowledgeByWorkflow[workflow.name];
  let baseBranch: string = request.baseBranch ?? repository.baseBranch;
  let target = baseBranch;
  let base: string;
  let reason: "parent_job" | "parent_failed" | null = null;
  if (parent) {
    const parentWorkflow: Workflow = JSON.parse(parent.workflow) as Workflow;
    const parentNodes: Map<string, Node> = jobNodes(jobDefinitions(ctx.db, parent.id), ctx.defs.nodes);
    if (!hasUnblockStep(parentWorkflow, parentNodes)) throw new JobCreateError(`the workflow of parent job ${parent.id} has no step marked Unblock child jobs`);
    baseBranch = parent.base_branch;
    target = parent.merged_at === null ? parent.branch : parent.target;
    const sha: string | null = unblockCommit(ctx.db, ctx.db.events(parent.id), parentWorkflow, parentNodes);
    if (parent.merged_at !== null) base = await fetchBase(ctx, target, repository, allowCachedBase).catch((e: unknown) => fail(e));
    else if (sha !== null) base = sha;
    else {
      base = parent.base;
      reason = isFinal(parent.state) ? "parent_failed" : "parent_job";
    }
  } else base = await fetchBase(ctx, baseBranch, repository, allowCachedBase).catch((e: unknown) => fail(e));
  const id = ulid();
  const orderKey: string | undefined = req.orderKey;
  ctx.db.db.transaction(() => {
    const attachments: Artifact[] = (req.attachments ?? []).map(({ name, data }) => ctx.db.saveArtifact(id, "attachments", name, "attachment", data, null));
    ctx.db.append([
      {
        jobId: id,
        type: "job.created",
        payload: { title: request.title, repositoryId: repository.id, workflow, definitions, request, requestHash: jobRequestHash(request), ticketId: request.ticketId, ...(attachments.length ? { attachments } : {}), parentJobId: parent?.id ?? null, baseBranch, base, target, branch: jobBranch(id), orderId: req.orderId, orderKey },
      },
      ...(reason ? [{ jobId: id, type: "job.state_changed" as const, payload: { state: "queued" as const, reason } }] : []),
    ]);
  })();
  ctx.changed(id);
  return id;
}
