import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { monotonicFactory } from "ulid";
import type { Usage } from "@pecore/agents";
import type { AgentSession, AgentNode, Artifact, ArtifactType, FailureReason, ForgeAccount, JobDefinitions, JobState, Node, NodeAgent, Project, ProjectRepository, Review, ReviewDraft, ServiceAccount, Settings, WaitingReason } from "@pecore/schemas";
import { artifactContentProblem, artifactTypes, CodeReviewArtifact, accountEnabled, defaultAgentId, hasCommandAccount, isDeliveryNode, isHumanNode, isMergeNode, nodeChangesFiles, PullRequestArtifact, PullRequestState, Workflow, ShaArtifact } from "@pecore/schemas";
import type { AgentServices } from "../accounts/agents";
import { knowledgeClosure } from "../definitions/knowledge";
import type { Definitions } from "../definitions/load";
import { loadNodeFile } from "../definitions/load";
import { definitionHash, jobDefinitions, jobNodes } from "../definitions/snapshot";
import { effectRecorder } from "../jobs/effects";
import type { JobAttachment } from "../jobs/create";
import { prepareJob } from "../jobs/create";
import { jobRequest, jobRequestHash, storedJobRequest } from "../jobs/request";
import { runAgentNode } from "../runners/agent";
import type { AgentChats } from "../chat/chat";
import type { LogLine } from "../observability/logs";
import type { AgentContinuation, AgentInput, AgentQuestion } from "../runners/agent";
import { fetchBase, jobArtifacts, jobCommit, latestPullRequest, latestPullRequestState, nodeOfRun, restartFeedback, unblockCommit } from "../jobs/stacked";
import type { JobArtifact } from "../jobs/stacked";
import { pullRequestChange, samePullRequestState } from "../jobs/pull-request";
import { deliveryInputs, deliveryPullRequest, deliveryStepId, runDeliveryStep } from "../runners/delivery";
import type { DeliveryOutcome } from "../runners/delivery";
import type { ForgeDefaults } from "../projects/defaults";
import { loadForgeDefaults } from "../projects/defaults";
import { outcomeOutputs, runCommandNode, runMergedCheck } from "../runners/command";
import type { CommandInput, CommandRun } from "../runners/command";
import { identityOk, ToolAuthError } from "../runners/forge-env";
import { baseEnv, run } from "../runners/process";
import { humanArtifacts, humanItem, humanResult, subjectHash } from "../runners/human";
import { placeholderEnv, placeholderValues, paramsWithDefaults } from "../runners/placeholders";
import { addReview, advanceBaseSha, composeCodeReview, emptyCodeReview, humanReview, markChangeRequestsAddressed, openChangeRequests, parseCodeReview, shouldSkipReview } from "../runners/review";
import { killJobProcesses, signalGroup, stopGroup } from "../runners/process";
import { enoughDisk } from "../scheduler/disk";
import type { Pools } from "../scheduler/pools";
import type { NewEvent, ProjectDb } from "../store/project-db";
import { repositoryAccount, repositoryDefinition, repositoryEnv, repositorySetupDefinition } from "../runners/repository";
import { filesHash, deleteScratch, recordGit, restoreState, undoInterrupted } from "../workdir/files-hash";
import type { GitRecord } from "../workdir/files-hash";
import { gitAppResult, gitWork, gitWorkResult } from "../workdir/git-as";
import { writeFileAs, readFileAs } from "../workdir/fs-as";
import { isSetupJob, setupJobId } from "../projects/create";
import { remoteIssues } from "../definitions/workflow-check";
import { ProjectLocationConflict, withProjectLocation } from "../projects/location";
import { JobServices } from "../services/job-services";
import { branchHead, jobBranch } from "../workdir/repo";
import { addWorktree, recreateWorktree, removeWorktree, repositoryDir, workdirOf } from "../workdir/worktrees";
import { assertTransition, isFinal } from "./job-machine";
import { nextStep } from "./rules";
import type { Allowances, RunRecord } from "./rules";

const ulid = monotonicFactory();

export type JobRow = {
  repository_id: string;
  request: string;
  job_request: string | null;
  request_hash: string | null;
  ticket_id: string | null;
  id: string;
  title: string;
  workflow: string;
  state: JobState;
  waiting_reason: string | null;
  failure_reason: string | null;
  parent_job_id: string | null;
  base_branch: string;
  base: string;
  old_base: string;
  target: string;
  branch: string;
  archived: number;
  merged_at: number | null;
  pull_request_url: string | null;
  pull_request_state: string | null;
  restart_count: number;
  restart_pending: number;
  completion_pending: number;
  order_key: string | null;
};

type NodeRunRow = {
  id: string;
  job_id: string;
  node: string;
  round: number;
  via_edge: number | null;
  restart: number;
  state: string;
  outcome: string | null;
  waiting_reason: string | null;
  reset_at: number | null;
  wait_deadline_at: number | null;
  queue_item_id: string | null;
  files_hash_before: string | null;
  files_hash_after: string | null;
  git_before: string | null;
  pgid: number | null;
};

export type ProjectContext = {
  id: string;
  dir: string;
  templates: string;
  db: ProjectDb;
  project: Project;
  defs: Definitions;
  development?: boolean;
  settings: Settings;
  pools: Pools;
  notify(n: { kind: string; title: string; body: string; jobId: string }): void;
  changed(jobId: string): void;
  released(): void;
  agents: AgentServices | null;
  forgeAccount(id: string): ForgeAccount | undefined;
  serviceAccount?(id: string): ServiceAccount | undefined;
  serviceAccounts?(): ServiceAccount[];
  setupEnded?: (state: JobState) => void;
  held?: () => boolean;
  agentCard(id: string): NodeAgent | undefined;
  agentContext(id: string): string;
  openAgentRun?: AgentChats["openAgentRun"];
  live?: (attemptId: string, line: LogLine) => void;
  orderAttachments?: (orderId: string, attachmentIds: string[]) => Promise<JobAttachment[]>;
  agentQuestion?: (itemId: string) => void;
  waitingForMerge?: (exceptJobId: string) => number;
  reserveMergeSlot?: (jobId: string) => boolean;
  releaseMergeSlot?: (jobId: string) => void;
};

type AttemptExtra = { usage?: Usage; model?: string; cost?: number | null; log: string };
type Attempt =
  | (AttemptExtra & { kind: "completed"; outcome: string; outputs: { type: ArtifactType; content: string }[]; quotaRejected?: { resetAt?: number } | null })
  | (AttemptExtra & { kind: "question"; pending: AgentQuestion; quotaRejected: { resetAt?: number } | null })
  | (AttemptExtra & { kind: "failed"; reason: FailureReason; retry?: false; detail?: string })
  | (AttemptExtra & { kind: "waiting"; reason: "network" | "quota" | "rate_limit" | "auth"; resetAt?: number; authAccount?: string });

type AgentProfile = NonNullable<NodeAgent["model"]> & { profile: string };
type QuestionSubject = AgentQuestion & {
  attemptId: string;
  nodeRunId: string;
  node: string;
  filesHash: string;
  questionTree: string;
  git: GitRecord;
  profile: AgentProfile;
  connector: string;
  retries: number;
};
type QueueItem = Omit<Extract<NewEvent, { type: "queue.added" }>["payload"], "itemId">;

const backoffMs = [60_000, 120_000, 240_000, 480_000];
const waitForMergeForever = Number.MAX_SAFE_INTEGER;
const waitingNodeChecks = `SELECT j.id, CASE WHEN j.waiting_reason = 'node_wait'
  THEN min(r.reset_at, r.wait_deadline_at) ELSE r.wait_deadline_at END AS due
  FROM jobs j JOIN node_runs r ON r.job_id = j.id
  WHERE j.state = 'waiting' AND r.state = 'waiting' AND r.wait_deadline_at IS NOT NULL`;

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function outputProblem(type: ArtifactType, content: string): string | null {
  return artifactContentProblem(type, content);
}

function runDirName(nodeRunId: string): string {
  return nodeRunId.split("/")[1]!.replace("#", "-");
}

export class JobExecutor {
  private readonly locks = new Map<string, Promise<void>>();
  private readonly pauseRequested = new Set<string>();
  private readonly stopRequested = new Set<string>();
  private readonly running = new Map<string, number | null>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly networkFailures = new Map<string, number>();
  private closing = false;

  readonly services: JobServices;

  constructor(readonly ctx: ProjectContext) {
    this.services = new JobServices(() => ctx.settings.servicesRuntime);
    const requests = ctx.db.db.prepare("SELECT id, job_id FROM human_queue WHERE kind IN ('engine-node', 'workflow-change', 'services', 'import') AND state = 'open'").all() as { id: string; job_id: string | null }[];
    const runs = ctx.db.db.prepare("SELECT id, job_id FROM node_runs WHERE state = 'waiting' AND waiting_reason = 'confirmation'").all() as { id: string; job_id: string }[];
    const jobs = ctx.db.db.prepare("SELECT id FROM jobs WHERE state = 'waiting' AND waiting_reason = 'confirmation'").all() as { id: string }[];
    const queued = ctx.db.db.prepare(`SELECT j.id FROM jobs j WHERE j.state = 'queued' AND (
      EXISTS (SELECT 1 FROM events e LEFT JOIN human_queue q ON q.id = json_extract(e.payload, '$.workflowConfirmationId')
        WHERE e.job_id = j.id AND e.type = 'job.created' AND json_type(e.payload, '$.workflowConfirmationId') = 'text'
        AND (q.id IS NULL OR q.state <> 'resolved' OR q.choice IS NOT 'confirm')) OR
      EXISTS (SELECT 1 FROM human_queue WHERE kind = 'import' AND state = 'open')
    )`).all() as { id: string }[];
    const stopped: Set<string> = new Set(queued.map(({ id }) => id));
    const children: JobRow[] = stopped.size > 0 ? this.jobs().filter(({ id, state, parent_job_id }) =>
      state === "queued" && parent_job_id !== null && stopped.has(parent_job_id) && !stopped.has(id)) : [];
    const events: NewEvent[] = [
      ...requests.map(({ id, job_id }): NewEvent => ({ jobId: job_id, type: "queue.resolved", payload: { itemId: id, state: "cancelled", choice: null, note: "This check was removed" } })),
      ...runs.map(({ id, job_id }): NewEvent => ({ jobId: job_id, type: "node_run.state_changed", payload: { nodeRunId: id, state: "waiting", waitingReason: "concurrency" } })),
      ...jobs.map(({ id }): NewEvent => ({ jobId: id, type: "job.state_changed", payload: { state: "paused", reason: "quit" } })),
      ...queued.map(({ id }): NewEvent => ({ jobId: id, type: "job.state_changed", payload: { state: "stopped", reason: null } })),
      ...children.map(({ id }): NewEvent => ({ jobId: id, type: "job.state_changed", payload: { state: "queued", reason: "parent_failed" } })),
    ];
    if (events.length) ctx.db.append(events);
  }

  job(id: string): JobRow {
    const row = this.ctx.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
    if (!row) throw new Error(`job ${id} not found`);
    return row;
  }

  jobs(): JobRow[] {
    return this.ctx.db.db.prepare("SELECT * FROM jobs ORDER BY id").all() as JobRow[];
  }

  private runs(jobId: string): NodeRunRow[] {
    return this.ctx.db.db.prepare("SELECT * FROM node_runs WHERE job_id = ? ORDER BY rowid").all(jobId) as NodeRunRow[];
  }

  private setState(jobId: string, state: JobState, reason: string | null, cause?: "resume" | "restart", detail?: string): void {
    const job = this.job(jobId);
    if (job.state === state && job.waiting_reason === reason) return;
    if (state === "failed" || state === "stopped") this.ctx.releaseMergeSlot?.(jobId);
    if (job.state !== state) assertTransition(job.state, state, { archived: job.archived === 1, ...(cause ? { cause } : {}) });
    this.ctx.db.append([{ jobId, type: "job.state_changed", payload: { state, reason, ...(detail ? { detail } : {}) } }]);
    this.ctx.changed(jobId);
    const log = (e: unknown) => console.error(`services of job ${jobId}:`, e);
    if (state === "paused") void this.services.stop(jobId).catch(log);
    if (isFinal(state)) void this.services.down(jobId).catch(log);
  }

  private setRun(jobId: string, nodeRunId: string, state: "waiting" | "running" | "interrupted", reason: WaitingReason | null, extra: { queueItemId?: string; pgid?: number; resetAt?: number } = {}): void {
    this.ctx.db.append([{ jobId, type: "node_run.state_changed", payload: { nodeRunId, state, waitingReason: reason, ...extra } }]);
    this.ctx.changed(jobId);
  }

  private exclusive(jobId: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.locks.get(jobId) ?? Promise.resolve();
    const next = prev.then(fn);
    this.locks.set(
      jobId,
      next.catch(() => undefined),
    );
    return next;
  }

  private crash(jobId: string, e: unknown): void {
    console.error(`job ${jobId}:`, e);
    this.ctx.releaseMergeSlot?.(jobId);
    try {
      const job = this.job(jobId);
      if (!isFinal(job.state) && job.state !== "queued") this.setState(jobId, "failed", "HARNESS_ERROR");
    } catch {
      return;
    }
  }

  workflow(job: JobRow): Workflow {
    return JSON.parse(job.workflow) as Workflow;
  }

  private nodeFor(workflow: Workflow, id: string, nodes: Map<string, Node>): Node {
    const r = workflow.nodes[id]!;
    const def = nodes.get(r.use);
    if (!def) throw new Error(`node instance ${r.use} not found`);
    return def;
  }

  private history(jobId: string): RunRecord[] {
    const restart: number = this.job(jobId).restart_count;
    return this.runs(jobId)
      .filter((r) => r.restart === restart && r.state === "completed" && r.outcome !== null)
      .map((r) => ({ nodeId: r.node, outcome: r.outcome!, viaEdge: r.via_edge }));
  }

  private allowances(jobId: string): Allowances {
    const edges: number[] = this.ctx.db.db.prepare<[string], number>(`
      SELECT json_extract(subject, '$.edge') FROM human_queue
      WHERE job_id = ? AND kind = 'round-limit' AND state = 'resolved' AND choice = 'allow'
        AND json_extract(subject, '$.cap') = 'maxRounds'`).pluck().all(jobId);
    const a: Allowances = { extraRounds: {} };
    for (const edge of edges) {
      a.extraRounds[edge] = (a.extraRounds[edge] ?? 0) + 1;
    }
    return a;
  }

  artifacts(jobId: string): Artifact[] {
    return jobArtifacts(this.ctx.db.events(jobId)).map(({ artifact }) => artifact);
  }

  private latestDiff(jobId: string): Artifact | undefined {
    return this.artifacts(jobId).findLast(({ type }) => type === "diff");
  }

  private readArtifacts(jobId: string, reads: string[]): JobArtifact[] {
    const latest = new Map<string, JobArtifact>();
    for (const found of jobArtifacts(this.ctx.db.events(jobId))) {
      if (found.node !== null && reads.includes(found.node) && found.artifact.type !== "attachment") latest.set(`${found.node}:${found.artifact.type}`, found);
    }
    return reads.flatMap((read) => [...latest.values()].filter(({ node }) => node === read));
  }

  private latestCodeReview(jobId: string): (JobArtifact & { value: CodeReviewArtifact }) | undefined {
    const found: JobArtifact | undefined = jobArtifacts(this.ctx.db.events(jobId)).findLast(({ artifact }) => artifact.type === "code_review");
    if (!found) return undefined;
    const value: CodeReviewArtifact | null = parseCodeReview(this.ctx.db.requireArtifact(found.artifact));
    return value ? { ...found, value } : undefined;
  }

  private canonicalReviewArtifact(jobId: string, artifact: Artifact): boolean {
    const run = this.runs(jobId).find((candidate) => runDirName(candidate.id) === artifact.run);
    if (!run) return false;
    const workflow = this.workflow(this.job(jobId));
    if (!Object.hasOwn(workflow.nodes, run.node)) return false;
    const node = this.nodeFor(workflow, run.node, jobNodes(jobDefinitions(this.ctx.db, jobId), this.ctx.defs.nodes));
    if (isHumanNode(node) && node.interface === "code-review") return true;
    if (!("outputs" in node)) return false;
    const outputs: string[] = Object.values(node.outputs);
    // A commit node writes the engine-approved review version for its tree.
    return outputs.includes("code_review") || outputs.includes("sha");
  }

  private latestReviewForTree(jobId: string, filesHash: string): (JobArtifact & { value: CodeReviewArtifact }) | undefined {
    const found: JobArtifact | undefined = jobArtifacts(this.ctx.db.events(jobId))
      .findLast(({ artifact }) => artifact.type === "code_review" && artifact.filesHash === filesHash && this.canonicalReviewArtifact(jobId, artifact));
    if (!found) return undefined;
    const value: CodeReviewArtifact | null = parseCodeReview(this.ctx.db.requireArtifact(found.artifact));
    return value ? { ...found, value } : undefined;
  }

  private async reviewDiff(jobId: string, run: string, baseSha: string, tree: string): Promise<{ artifact: Artifact | null; error: string | null }> {
    const wd: string = workdirOf(this.ctx.dir, jobId);
    try {
      return { artifact: this.saveArtifact(jobId, run, "diff", await gitWork(wd, ["diff", baseSha, tree]), tree, "review"), error: null };
    } catch {
      return { artifact: null, error: `The last approved commit ${baseSha} is unavailable, so the review cannot show a safe diff.` };
    }
  }

  private builderReviewInput(jobId: string, node: AgentNode, read: JobArtifact[]): JobArtifact[] {
    if (isDeliveryNode(node)) return read;
    const latest = this.latestCodeReview(jobId);
    if (!latest) return read;
    const writesReview: boolean = Object.values(node.outputs).includes("code_review");
    const changesReview: boolean = nodeChangesFiles(node) && openChangeRequests(latest.value).length > 0;
    if (!writesReview && !changesReview) return read;
    const present: boolean = read.some(({ artifact }) => artifact.jobId === latest.artifact.jobId && artifact.run === latest.artifact.run && artifact.name === latest.artifact.name && artifact.type === latest.artifact.type);
    return present ? read : [...read, latest];
  }

  private addressedReview(jobId: string): CodeReviewArtifact | null {
    const latest = this.latestCodeReview(jobId);
    return latest ? markChangeRequestsAddressed(latest.value) : null;
  }

  private humanApprovalForTree(jobId: string, filesHash: string): { artifact: Artifact; review: Review } | undefined {
    const events = this.ctx.db.events(jobId);
    const workflow = this.workflow(this.job(jobId));
    const nodes: Map<string, Node> = jobNodes(jobDefinitions(this.ctx.db, jobId), this.ctx.defs.nodes);
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]!;
      if (event.type !== "node_run.completed" || event.payload.filesHashAfter !== filesHash || event.payload.outcome !== "approved") continue;
      const nodeId: string = nodeOfRun(event.payload.nodeRunId);
      if (!Object.hasOwn(workflow.nodes, nodeId)) continue;
      const node = this.nodeFor(workflow, nodeId, nodes);
      if (!isHumanNode(node) || node.interface !== "code-review") continue;
      const artifact: Artifact | undefined = event.payload.artifacts.find(({ type }) => type === "code_review");
      if (!artifact) continue;
      const value: CodeReviewArtifact | null = parseCodeReview(this.ctx.db.requireArtifact(artifact));
      const review: Review | undefined = value?.reviews.findLast(({ author, verdict }) => author.type === "human" && verdict === "approved");
      if (review) return { artifact, review };
    }
    return undefined;
  }

  private committedReview(jobId: string, sha: string, filesHash: string): CodeReviewArtifact | null {
    const latest = this.latestCodeReview(jobId);
    if (!latest || latest.artifact.filesHash !== filesHash) return null;
    const approval = this.humanApprovalForTree(jobId, filesHash);
    const latestHuman = latest.value.reviews.findLast(({ author }) => author.type === "human");
    if (!approval || latestHuman?.id !== approval.review.id) return null;
    return advanceBaseSha(latest.value, sha, approval.review.id);
  }

  private saveArtifact(jobId: string, run: string, type: ArtifactType, content: string, state: string | null, name: string = type): Artifact {
    const ext: string = type === "diff" ? "patch" : artifactTypes[type].plain ? "txt" : "json";
    return this.ctx.db.saveArtifact(jobId, run, `${name}.${ext}`, type, content, state);
  }

  tick(jobId: string): Promise<void> {
    return this.exclusive(jobId, () => this.advance(jobId)).catch((e: unknown) => this.crash(jobId, e));
  }

  private async advance(jobId: string): Promise<void> {
    while (!this.closing) {
      const job = this.job(jobId);
      if (job.state === "queued") {
        if (this.applyParentBase(job)) continue;
        if (!(await this.startJob(job))) return;
        continue;
      }
      if (job.state !== "running" || this.stopRequested.has(jobId)) return;
      if (this.pauseRequested.delete(jobId)) {
        this.setState(jobId, "paused", "user");
        return;
      }
      const workflow = this.workflow(job);
      const definitions: JobDefinitions | null = jobDefinitions(this.ctx.db, jobId);
      const nodes: Map<string, Node> = jobNodes(definitions, this.ctx.defs.nodes);
      const runs = this.runs(jobId);
      const open = runs.find((r) => r.state === "pending" || r.state === "waiting" || r.state === "running");
      if (open) {
        const done = await this.runNode(job, workflow, open, nodes, definitions);
        if (!done) {
          const current = this.job(jobId);
          if (current.completion_pending === 1) await this.finalizeCompletion(current);
          return;
        }
        continue;
      }
      if (job.completion_pending === 1) {
        await this.finalizeCompletion(job);
        return;
      }
      const history: RunRecord[] = this.history(jobId);
      const d = nextStep(workflow, history, this.allowances(jobId));
      if (d.kind === "end") {
        await this.finish(job, d.state, d.reason);
        return;
      }
      if (d.kind === "invalid_route") {
        await this.finish(job, "failed", d.reason);
        return;
      }
      if (d.kind === "round_limit") {
        const subject = { edge: d.edge, cap: d.cap, jobId };
        this.ctx.db.append([{ jobId, type: "queue.added", payload: { itemId: ulid(), kind: "round-limit", subject, subjectHash: sha256(JSON.stringify(subject)), choices: ["allow", "end"] } }]);
        this.setState(jobId, "waiting", "round_limit");
        this.ctx.notify({ kind: "needs-user", title: job.title, body: "The job reached a round limit", jobId });
        return;
      }
      const total = runs.filter((r) => r.node === d.nodeId).length;
      const nodeRunId = `${jobId}/${d.nodeId}#${total}`;
      this.ctx.db.append([{ jobId, type: "node_run.created", payload: { nodeRunId, node: d.nodeId, round: d.round, viaEdge: d.viaEdge } }]);
    }
  }

  private async startJob(job: JobRow): Promise<boolean> {
    if (job.waiting_reason === "parent_job" || job.waiting_reason === "parent_failed") return false;
    if (job.waiting_reason === "confirmation" && job.parent_job_id) {
      const parent: JobRow = this.job(job.parent_job_id);
      if (parent.merged_at === null && (parent.state !== "succeeded" || !jobCommit(this.ctx.db, this.ctx.db.events(parent.id)))) {
        this.setState(job.id, "queued", isFinal(parent.state) && parent.state !== "succeeded" ? "parent_failed" : "parent_job");
        return false;
      }
    }
    if (job.waiting_reason === "confirmation") this.setState(job.id, "queued", null);
    if (!isSetupJob(job.id) && this.ctx.held?.()) return false;
    const definitions: JobDefinitions | null = jobDefinitions(this.ctx.db, job.id);
    const nodes: Map<string, Node> = jobNodes(definitions, this.ctx.defs.nodes);
    for (const use of new Set(Object.values(this.workflow(job).nodes).map((step) => step.use))) {
      const node: Node | undefined = nodes.get(use);
      if (!hasCommandAccount(node)) continue;
      try {
        repositoryAccount(this.ctx, node, this.repository(job));
      } catch (error) {
        this.setState(job.id, "queued", "auth", undefined, (error as Error).message);
        return false;
      }
    }
    if (!(await enoughDisk(this.ctx.dir, this.ctx.settings.minFreeDiskGb))) {
      if (job.waiting_reason !== "disk") this.ctx.db.append([{ jobId: job.id, type: "job.state_changed", payload: { state: "queued", reason: "disk" } }]);
      return false;
    }
    const base = await this.freshBase(job, remoteIssues(this.workflow(job), this.ctx.defs.nodes).length === 0);
    if (base === null) return false;
    const wd: string = await addWorktree(this.ctx.dir, job.repository_id, job.id, base);
    this.setState(job.id, "running", null);
    await this.copyAttachments(job.id, wd);
    return true;
  }

  private repository(job: JobRow): ProjectRepository {
    const repository: ProjectRepository | undefined = this.ctx.project.repositories.find(({ id }) => id === job.repository_id);
    if (!repository) throw new Error(`Repository ${job.repository_id} has been removed from the project.`);
    return repository;
  }

  private async freshBase(job: JobRow, allowCached: boolean): Promise<string | null> {
    const repository: ProjectRepository = this.repository(job);
    const repo: ProjectRepository["remote"] = repository.remote;
    if (isSetupJob(job.id) || job.target.startsWith(jobBranch(""))) return job.base;
    if (repo === null) {
      if (repository.folder === null) return job.base;
      const local: string = await fetchBase(this.ctx, job.target, repository, allowCached).catch(() => job.base);
      if (local !== job.base) this.ctx.db.append([{ jobId: job.id, type: "job.base_changed", payload: { cause: "fetched", base: local, oldBase: local, target: job.target } }]);
      return local;
    }
    if ((job.waiting_reason === "network" || job.waiting_reason === "auth") && this.timers.has(job.id)) return null;
    let head: string;
    try {
      head = await fetchBase(this.ctx, job.target, repository, allowCached);
    } catch (e) {
      const account = this.ctx.forgeAccount(repo.account);
      const auth = e instanceof ToolAuthError || !account || !(await identityOk(account));
      const reason = auth ? "auth" : "network";
      const delay = this.backoff(job.id);
      this.ctx.db.append([{ jobId: job.id, type: "job.state_changed", payload: { state: "queued", reason } }]);
      this.ctx.changed(job.id);
      if (auth && job.waiting_reason !== "auth") this.ctx.notify({ kind: "login", title: job.title, body: `the login of ${repo.account} expired or does not match`, jobId: job.id });
      this.timers.set(
        job.id,
        setTimeout(() => {
          this.timers.delete(job.id);
          void this.tick(job.id);
        }, delay),
      );
      return null;
    }
    this.networkFailures.delete(job.id);
    if (head !== job.base) this.ctx.db.append([{ jobId: job.id, type: "job.base_changed", payload: { cause: "fetched", base: head, oldBase: head, target: job.target } }]);
    return head;
  }

  private async finish(job: JobRow, state: "succeeded" | "not_delivered" | "failed", reason: string | null): Promise<void> {
    this.ctx.releaseMergeSlot?.(job.id);
    const current = this.job(job.id);
    const pending = current.restart_pending === 1 ? this.ctx.db.events(job.id).findLast((event) => event.type === "job.restart_requested") : null;
    if (pending?.type === "job.restart_requested" && (state === "succeeded" || state === "not_delivered") &&
      current.merged_at === null && current.pull_request_state !== "closed" && !this.ctx.held?.()) {
      await this.restartFromStartLocked(current, pending.payload);
      return;
    }
    if (state !== "failed") await removeWorktree(this.ctx.dir, job.repository_id, workdirOf(this.ctx.dir, job.id));
    if (state !== "failed") await this.copyToFolder(job);
    this.setState(job.id, state, reason);
    this.ctx.notify({ kind: "job-finished", title: job.title, body: `${state}${reason ? `: ${reason}` : ""}`, jobId: job.id });
    this.ended(job.id);
  }

  private async restartFromStartLocked(job: JobRow, request: { reason: "changes_requested" | "conflict"; feedback: string }): Promise<void> {
    const wd: string = workdirOf(this.ctx.dir, job.id);
    const worktrees: string = await gitWork(this.ctx.dir, [`--git-dir=${repositoryDir(this.ctx.dir, job.repository_id)}`, "worktree", "list", "--porcelain"]);
    if (!worktrees.includes(`worktree ${wd}\n`)) {
      await recreateWorktree(this.ctx.dir, job.repository_id, job.id);
      await this.copyAttachments(job.id, wd);
    }
    this.ctx.db.append([
      { jobId: job.id, type: "job.restarted", payload: request },
      ...(job.archived ? [{ jobId: job.id, type: "job.unarchived" as const, payload: {} }] : []),
    ]);
    this.setState(job.id, "running", null, "restart");
    this.ctx.notify({ kind: "needs-user", title: job.title, body: `restarts from Start: ${request.reason}`, jobId: job.id });
  }

  private async finalizeCompletion(job: JobRow): Promise<void> {
    const request = this.ctx.db.events(job.id).findLast((event) => event.type === "job.completion_requested");
    if (request?.type !== "job.completion_requested") return;
    const items: string[] = this.ctx.db.db.prepare<[string], string>("SELECT id FROM human_queue WHERE job_id = ? AND state = 'open'").pluck().all(job.id);
    const events: NewEvent[] = items.map((itemId) => ({
      jobId: job.id, type: "queue.resolved" as const, payload: { itemId, state: "cancelled" as const, choice: null, note: null },
    }));
    for (const run of this.runs(job.id)) {
      if (run.state === "pending" || run.state === "waiting" || run.state === "running") {
        events.push({ jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId: run.id, state: "interrupted", waitingReason: null } });
      }
    }
    events.push({ jobId: job.id, type: "job.completion_done", payload: {} });
    this.ctx.db.append(events);
    this.stopRequested.delete(job.id);
    this.running.delete(job.id);
    await this.finish(job, "succeeded", request.payload.reason);
  }

  private async applyPendingRestarts(): Promise<void> {
    if (this.ctx.held?.()) return;
    for (const job of this.jobs()) {
      if (job.restart_pending !== 1 || (job.state !== "succeeded" && job.state !== "not_delivered")) continue;
      if (job.merged_at !== null || job.pull_request_state === "closed") {
        this.clearCompletionState(job.id);
        continue;
      }
      const pending = this.ctx.db.events(job.id).findLast((event) => event.type === "job.restart_requested");
      if (pending?.type !== "job.restart_requested") continue;
      await this.exclusive(job.id, async () => {
        const current = this.job(job.id);
        if (current.restart_pending !== 1 || (current.state !== "succeeded" && current.state !== "not_delivered")) return;
        if (current.merged_at !== null || current.pull_request_state === "closed") {
          this.clearCompletionState(current.id);
          return;
        }
        await this.restartFromStartLocked(current, pending.payload);
      });
      void this.tick(job.id);
    }
  }

  private recordDeliveryPullRequest(job: JobRow, pullRequest: PullRequestArtifact, draft: "ready" | null): void {
    if (pullRequest.url === undefined) return;
    const previous = latestPullRequestState(this.ctx.db.events(job.id));
    const same = previous?.url === pullRequest.url ? previous : null;
    this.recordPullRequestState(job, {
      url: pullRequest.url, state: "open", draft: draft ?? same?.draft ?? "unknown",
      mergeable: same?.mergeable ?? "unknown", review: same?.review ?? "unknown",
      base: job.target, comments: same?.comments ?? [], checkedAt: Date.now(),
    });
  }

  private async recordDeliveredBranch(job: JobRow, workdir: string, source: "local" | "remote" = "local"): Promise<{ head: string; base: string } | null> {
    const head = source === "remote"
      ? ((await gitWork(workdir, ["ls-remote", "--refs", "origin", `refs/heads/${job.branch}`])).trim().split(/\s+/)[0] ?? "")
      : (await gitWork(workdir, ["rev-parse", "HEAD"])).trim();
    if (!ShaArtifact.safeParse(head).success) return null;
    let base: string = job.base;
    try {
      base = (await gitWork(workdir, ["rev-parse", `refs/remotes/origin/${job.target}`])).trim();
    } catch {
      // Keep the recorded base when the target ref is unavailable.
    }
    this.recordBase(job, base);
    return { head, base };
  }

  private async discoverTimedOutPullRequest(job: JobRow, workdir: string, draft: PullRequestArtifact | null): Promise<PullRequestArtifact | null> {
    let state: PullRequestState | null = null;
    try {
      state = await this.readPullRequestState(job);
    } catch (error) {
      console.error(`pull request state of job ${job.id}:`, error);
    }
    if (state !== null) this.recordPullRequestState(job, state);
    const file = await deliveryPullRequest(workdir);
    if (file !== undefined) {
      if (state === null) this.recordDeliveryPullRequest(job, file, null);
      return file;
    }
    return state !== null && draft !== null ? { ...draft, url: state.url } : null;
  }

  private waitDelivery(job: JobRow, run: NodeRunRow, deadline: number, resetAt: number): void {
    const events: NewEvent[] = [];
    if (run.wait_deadline_at === null) events.push({ jobId: job.id, type: "node_run.wait_started", payload: { nodeRunId: run.id, deadline } });
    events.push(
      { jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId: run.id, state: "waiting", waitingReason: "node_wait", resetAt } },
      { jobId: job.id, type: "job.state_changed", payload: { state: "waiting", reason: "node_wait" } },
    );
    this.ctx.db.append(events);
    this.ctx.changed(job.id);
  }

  private deliveryDraft(jobId: string, runId: string): PullRequestArtifact | null {
    const content = this.ctx.db.artifactContent({ jobId, run: runId, name: "delivery-draft.json", type: "pull_request", sha256: "", filesHash: null });
    return content ? PullRequestArtifact.parse(JSON.parse(content.toString("utf8"))) : null;
  }

  private async hasMergeConflict(workdir: string): Promise<boolean> {
    try {
      await readFileAs(workdir, ".pecore/merge-conflict");
      return true;
    } catch {
      return false;
    }
  }

  private async recordMergedBranch(job: JobRow, workdir: string): Promise<{ head: string; base: string } | { problem: string }> {
    const recorded = async (file: string): Promise<string | null> => {
      try {
        const content: string = (await readFileAs(workdir, file)).trim();
        return ShaArtifact.safeParse(content).success ? content : null;
      } catch {
        return null;
      }
    };
    const base: string | null = await recorded(".pecore/merge-target-head.txt");
    if (base === null) return { problem: "Git Merge did not record the target head. Check the node script." };
    const head: string | null = await recorded(".pecore/merge-delivered-head.txt");
    if (head === null) return { problem: "Git Merge did not record the delivered commit. Check the node script." };
    const isCommit = async (sha: string): Promise<boolean> =>
      (await gitWorkResult(workdir, ["cat-file", "-e", `${sha}^{commit}`])).code === 0;
    if (!(await isCommit(base)) || !(await isCommit(head))) {
      return { problem: "Git Merge recorded a value that is not a commit. Check the node script." };
    }
    if ((await gitWorkResult(workdir, ["merge-base", "--is-ancestor", base, head])).code !== 0) {
      return { problem: "Git Merge recorded a target head that is not an ancestor of the delivered commit. Check the node script." };
    }
    const target = await gitWorkResult(workdir, ["rev-parse", "-q", "--verify", `refs/remotes/origin/${job.target}^{commit}`]);
    const targetHead: string = target.code === 0 ? target.stdout.trim() : "";
    if (targetHead === "" || (await gitWorkResult(workdir, ["merge-base", "--is-ancestor", head, targetHead])).code !== 0) {
      return { problem: `Git Merge recorded a delivered commit that is not on ${job.target}. Check the node script.` };
    }
    this.recordBase(job, base);
    return { head, base };
  }

  private recordBase(job: JobRow, base: string): void {
    if (base === job.base) return;
    this.ctx.db.append([{ jobId: job.id, type: "job.base_changed", payload: { cause: "delivered", base, oldBase: job.base, target: job.target } }]);
    this.ctx.changed(job.id);
  }

  private async copyToFolder(job: JobRow): Promise<void> {
    const folder: string | null = this.repository(job).folder;
    const repo: string = repositoryDir(this.ctx.dir, job.repository_id);
    const branch: string = jobBranch(job.id);
    if (folder === null || isSetupJob(job.id) || !(await branchHead(repo, branch))) return;
    const pushed = await gitAppResult(repo, ["push", "-q", "--force", "--no-verify", folder, `refs/heads/${branch}:refs/heads/${branch}`]);
    if (pushed.code !== 0) this.ctx.notify({ kind: "folder", title: job.title, body: `${branch} was not copied to ${folder}: ${pushed.stderr.trim()}`, jobId: job.id });
  }

  private children(parentId: string): JobRow[] {
    return this.ctx.db.db.prepare("SELECT * FROM jobs WHERE parent_job_id = ? ORDER BY id").all(parentId) as JobRow[];
  }

  async createSetupJob(repository: ProjectRepository, createRepo: string): Promise<void> {
    const id: string = setupJobId(repository.id);
    if (this.ctx.db.db.prepare("SELECT 1 FROM jobs WHERE id = ?").get(id)) return;
    let definition: Awaited<ReturnType<typeof repositoryDefinition>>;
    if (createRepo === "create-repo") definition = await repositorySetupDefinition(this.ctx, repository);
    else {
      const custom = this.ctx.defs.nodes.get(createRepo);
      if (!hasCommandAccount(custom)) throw new Error(`repo creation node ${createRepo} not found`);
      definition = await repositoryDefinition(this.ctx, custom, repositoryAccount(this.ctx, custom, repository), this.ctx.defs.sidecars);
    }
    const node = definition.definition;
    const workflow = Workflow.parse({
      name: id,
      description: "Create the remote repository",
      start: "create",
      ends: node.outcomes.map((outcome) => ({ from: "create", on: outcome, result: node.failOutcomes.includes(outcome) ? "failed" as const : "succeeded" as const })),
      nodes: { create: { use: createRepo } },
    });
    const baseBranch: string = repository.baseBranch;
    const base: string | null = await branchHead(repositoryDir(this.ctx.dir, repository.id), baseBranch);
    if (!base) throw new Error(`branch ${baseBranch} not found`);
    const request = jobRequest({ key: id, title: "Create the remote repository", request: "Create the remote repository.", workflow: id, repositoryId: repository.id, baseBranch });
    const definitions: JobDefinitions = { workflowHash: definitionHash(workflow), nodes: { [createRepo]: definition } };
    this.ctx.db.append([{ jobId: id, type: "job.created", payload: { title: request.title, repositoryId: repository.id, workflow, definitions, request, requestHash: jobRequestHash(request), parentJobId: null, baseBranch, base, target: baseBranch, branch: jobBranch(id) } }]);
    this.ctx.changed(id);
    void this.tick(id);
  }

  private ended(parentId: string): void {
    const parent = this.job(parentId);
    if (isSetupJob(parentId)) this.ctx.setupEnded?.(parent.state);
    void this.applyBaseChange(parentId).catch((e: unknown) => console.error(`base change of job ${parentId}:`, e));
    this.settleChildren(parentId);
  }

  private unblockSha(parent: JobRow): string | null {
    return unblockCommit(this.ctx.db, this.ctx.db.events(parent.id), this.workflow(parent), jobNodes(jobDefinitions(this.ctx.db, parent.id), this.ctx.defs.nodes));
  }

  private settleChildren(parentId: string): void {
    const parent = this.job(parentId);
    const sha: string | null = this.unblockSha(parent);
    for (const child of this.children(parentId)) {
      if (child.state !== "queued") continue;
      if (sha === null) {
        if (isFinal(parent.state) && child.waiting_reason !== "parent_failed") {
          this.ctx.db.append([{ jobId: child.id, type: "job.state_changed", payload: { state: "queued", reason: "parent_failed" } }]);
          this.ctx.changed(child.id);
          this.ctx.notify({ kind: "needs-user", title: child.title, body: `its parent job ended ${parent.state}`, jobId: child.id });
        }
        continue;
      }
      const events: NewEvent[] = [];
      if (parent.merged_at === null && child.base !== sha) {
        events.push({ jobId: child.id, type: "job.base_changed", payload: { cause: "parent_commit", base: sha, oldBase: child.base, target: child.target } });
      }
      if (child.waiting_reason === "parent_job" || child.waiting_reason === "parent_failed") {
        events.push({ jobId: child.id, type: "job.state_changed", payload: { state: "queued", reason: null } });
      }
      if (!events.length) continue;
      this.ctx.db.append(events);
      this.ctx.changed(child.id);
      void this.tick(child.id);
    }
  }

  private applyParentBase(job: JobRow): boolean {
    if ((job.waiting_reason !== "parent_job" && job.waiting_reason !== "parent_failed") || job.parent_job_id === null) return false;
    const parent = this.job(job.parent_job_id);
    const sha: string | null = this.unblockSha(parent);
    if (sha === null) {
      if (isFinal(parent.state) && job.waiting_reason !== "parent_failed") {
        this.ctx.db.append([{ jobId: job.id, type: "job.state_changed", payload: { state: "queued", reason: "parent_failed" } }]);
        this.ctx.changed(job.id);
        this.ctx.notify({ kind: "needs-user", title: job.title, body: `its parent job ended ${parent.state}`, jobId: job.id });
        return true;
      }
      return false;
    }
    const events: NewEvent[] = [];
    if (parent.merged_at === null && job.base !== sha) {
      events.push({ jobId: job.id, type: "job.base_changed", payload: { cause: "parent_commit", base: sha, oldBase: job.base, target: job.target } });
    }
    events.push({ jobId: job.id, type: "job.state_changed", payload: { state: "queued", reason: null } });
    this.ctx.db.append(events);
    this.ctx.changed(job.id);
    return true;
  }

  private idle(job: JobRow): boolean {
    return job.state === "queued" || isFinal(job.state);
  }

  async requestBaseChange(jobId: string, cause: "parent_commit" | "parent_merged" | "realign", target: string, base: string | null = null): Promise<void> {
    const job = this.job(jobId);
    if (cause === "realign" && job.state !== "queued") throw new Error(`job ${jobId} is ${job.state}; its base can change only when it is queued`);
    this.ctx.db.append([{ jobId, type: "job.base_change_requested", payload: { cause, base, target } }]);
    this.ctx.changed(jobId);
    await this.applyBaseChange(jobId);
  }

  private pendingBaseChange(jobId: string) {
    let pending = null;
    for (const e of this.ctx.db.events(jobId)) {
      if (e.type === "job.base_change_requested") pending = e.payload;
      if (e.type === "job.base_changed") pending = null;
    }
    return pending;
  }

  private async childBaseChange(jobId: string, cause: "parent_merged", target: string): Promise<void> {
    this.ctx.db.append([
      { jobId, type: "job.target_changed", payload: { target } },
      { jobId, type: "job.base_change_requested", payload: { cause, base: null, target } },
    ]);
    this.ctx.changed(jobId);
    await this.applyBaseChange(jobId);
  }

  private async retryBaseChange(jobId: string): Promise<void> {
    if (this.pendingBaseChange(jobId) === null) return;
    try {
      await this.applyBaseChange(jobId);
    } catch (error) {
      console.error(`base change of job ${jobId}:`, error);
    }
  }

  private async applyBaseChange(jobId: string): Promise<void> {
    await this.exclusive(jobId, () => withProjectLocation(this.ctx, async () => {
      const job = this.job(jobId);
      const request = this.pendingBaseChange(jobId);
      if (!request || !this.idle(job)) return;
      const repo: string = repositoryDir(this.ctx.dir, job.repository_id);
      const base: string | null = request.base ?? (request.target.startsWith(jobBranch("")) ? await branchHead(repo, request.target) : await fetchBase(this.ctx, request.target, this.repository(job), remoteIssues(this.workflow(job), this.ctx.defs.nodes).length === 0));
      if (!base) throw new Error(`branch ${request.target} not found`);
      this.ctx.db.append([{ jobId, type: "job.base_changed", payload: { cause: request.cause, base, oldBase: job.base, target: request.target } }]);
      this.ctx.changed(jobId);
    }));
  }

  async checkPullRequests(): Promise<void> {
    for (const job of this.jobs()) {
      if (job.merged_at !== null || !this.ctx.project.repositories.some(({ id }) => id === job.repository_id)) continue;
      await this.followPullRequest(job.id).catch((e: unknown) => {
        if (!(e instanceof ProjectLocationConflict)) console.error(`pull request check of job ${job.id}:`, e);
      });
    }
  }

  nextNodeCheck(): number | null {
    return this.ctx.db.db.prepare<[], { due: number | null }>(`SELECT min(due) AS due FROM (${waitingNodeChecks})`).get()!.due;
  }

  async checkNodeWaits(): Promise<void> {
    const due: string[] = this.ctx.db.db.prepare<[number], string>(`SELECT id FROM (${waitingNodeChecks}) WHERE due <= ?`).pluck().all(Date.now());
    await Promise.all(due.map(async (id) => {
      await this.exclusive(id, async () => {
        if (this.closing || this.stopRequested.has(id) || this.ctx.held?.()) return;
        const job: JobRow = this.job(id);
        if (job.state !== "waiting") return;
        const run: NodeRunRow | undefined = this.runs(id).find((r) => r.state === "waiting" && r.wait_deadline_at !== null);
        const now: number = Date.now();
        if (run?.wait_deadline_at == null ||
          (now < run.wait_deadline_at && (job.waiting_reason !== "node_wait" || run.reset_at === null || now < run.reset_at))) return;
        this.setState(id, "running", null);
        void this.tick(id);
      });
    }));
  }

  async checkMerge(jobId: string): Promise<boolean> {
    return withProjectLocation(this.ctx, async () => {
      const job: JobRow = this.job(jobId);
      if (job.merged_at !== null) return true;
      if (!this.ctx.project.repositories.some(({ id }) => id === job.repository_id)) return false;
      if (!this.hasDelivery(job)) return false;
      const state: PullRequestState | null = await this.readPullRequestState(job);
      if (state !== null) return state.state === "merged";
      return (await this.mergedBranch(job)) !== null;
    });
  }

  private hasDelivery(job: JobRow): boolean {
    return job.pull_request_url !== null || jobArtifacts(this.ctx.db.events(job.id)).some(({ artifact }) => artifact.type === "pull_request");
  }

  private async followPullRequest(jobId: string): Promise<void> {
    await this.retryBaseChange(jobId);
    await withProjectLocation(this.ctx, async () => {
      const initial: JobRow = this.job(jobId);
      if (initial.merged_at !== null || !this.hasDelivery(initial)) return;
      const state: PullRequestState | null = await this.readPullRequestState(initial);
      if (state === null) {
        const delivery: string | null = await this.mergedBranch(initial);
        if (delivery === null) return;
        await this.stopForCompletion(jobId);
        await this.exclusive(jobId, async () => {
          const job: JobRow = this.job(jobId);
          if (job.merged_at !== null) return;
          try {
            await this.deliveryMerged(job, delivery);
          } finally {
            await this.requestCompletion(job, "merged");
          }
        });
        return;
      }
      let currentState: PullRequestState = state;
      const retarget = this.pendingRetarget(jobId);
      if (retarget !== null && currentState.state === "open") {
        if (currentState.base === retarget.target) {
          this.ctx.db.append([{ jobId, type: "job.retarget_done", payload: { target: retarget.target } }]);
        } else {
          try {
            const retargetResult = await this.retargetPullRequest(initial, retarget.target);
            if (retargetResult === "unsupported") {
              this.retargetUnsupported(initial, retarget.target);
            } else {
              this.ctx.db.append([{ jobId, type: "job.retarget_done", payload: { target: retarget.target } }]);
              currentState = { ...currentState, base: retarget.target };
            }
          } catch (error) {
            console.error(`pull request retarget of job ${jobId}:`, error);
          }
        }
      }
      const previous: PullRequestState | null = latestPullRequestState(this.ctx.db.events(jobId));
      const change = pullRequestChange(previous, currentState);
      if (change.kind === "merged" || change.kind === "closed") await this.stopForCompletion(jobId);
      await this.exclusive(jobId, async () => {
        const job: JobRow = this.job(jobId);
        if (job.merged_at !== null) return;
        if (change.kind === "none") {
          if (previous === null || !samePullRequestState(previous, currentState)) this.recordPullRequestState(job, currentState);
          return;
        }
        this.recordPullRequestState(job, currentState);
        if (change.kind === "merged") {
          try {
            await this.deliveryMerged(job, change.url);
          } finally {
            await this.requestCompletion(job, "merged");
          }
          return;
        }
        if (change.kind === "closed") {
          await this.requestCompletion(job, "closed");
          return;
        }
        if (job.state === "failed" || job.state === "stopped") {
          if (job.restart_pending === 0) {
            this.ctx.db.append([{ jobId: job.id, type: "job.restart_requested", payload: change }]);
            this.ctx.changed(job.id);
            this.ctx.notify({ kind: "needs-user", title: job.title, body: `resume to restart from Start: ${change.reason}`, jobId: job.id });
          }
          return;
        }
        if (job.state !== "succeeded" && job.state !== "not_delivered") {
          if (job.restart_pending === 0) {
            this.ctx.db.append([{ jobId: job.id, type: "job.restart_requested", payload: change }]);
            this.ctx.changed(job.id);
            this.ctx.notify({ kind: "needs-user", title: job.title, body: `restarts from Start after this run: ${change.reason}`, jobId: job.id });
          }
          return;
        }
        if (this.ctx.held?.()) {
          if (job.restart_pending === 0) this.ctx.db.append([{ jobId: job.id, type: "job.restart_requested", payload: change }]);
          return;
        }
        await this.restartFromStartLocked(job, change);
      });
      if (change.kind === "restart" && !this.ctx.held?.()) void this.tick(jobId);
    });
  }

  private async stopForCompletion(jobId: string): Promise<void> {
    this.stopRequested.add(jobId);
    const pgid: number | null | undefined = this.running.get(jobId);
    if (pgid) await stopGroup(pgid).catch(() => undefined);
  }

  private clearCompletionState(jobId: string): void {
    const job = this.job(jobId);
    if (job.completion_pending === 0 && job.restart_pending === 0) return;
    this.ctx.db.append([{ jobId, type: "job.completion_done", payload: {} }]);
    this.ctx.changed(jobId);
  }

  private async requestCompletion(job: JobRow, reason: "merged" | "closed"): Promise<void> {
    if (job.state === "succeeded") {
      this.stopRequested.delete(job.id);
      this.clearCompletionState(job.id);
      return;
    }
    if (job.completion_pending === 0) {
      this.ctx.db.append([{ jobId: job.id, type: "job.completion_requested", payload: { reason } }]);
      this.ctx.changed(job.id);
    }
    if (this.running.get(job.id)) return;
    await this.finalizeCompletion(this.job(job.id));
  }
  private async readPullRequestState(job: JobRow): Promise<PullRequestState | null> {
    if (deliveryStepId(this.workflow(job)) === null) return null;
    const forge: ForgeDefaults = await loadForgeDefaults(this.ctx.templates, this.deliveryAccount(job).forge);
    if (forge.pullRequestCheck === null) return null;
    const r = await this.runForgeScript(job, forge.pullRequestCheck);
    if (r.code !== 0) throw new Error(`pull request check failed: ${r.stderr.trim() || r.code}`);
    const text: string = r.stdout.trim();
    if (!text) return null;
    return PullRequestState.parse(JSON.parse(text.split("\n").pop()!));
  }

  private retargetUnsupported(job: JobRow, target: string): void {
    this.ctx.db.append([{ jobId: job.id, type: "job.retarget_unsupported", payload: { target } }]);
    this.ctx.changed(job.id);
    this.ctx.notify({ kind: "needs-user", title: job.title, body: `this forge cannot retarget the pull request to ${target}`, jobId: job.id });
  }

  private async retargetPullRequest(job: JobRow, target: string): Promise<"done" | "unsupported"> {
    const forge: ForgeDefaults = await loadForgeDefaults(this.ctx.templates, this.deliveryAccount(job).forge);
    if (forge.retarget === null) return "unsupported";
    const hash: string = sha256(`${forge.retarget}\n${target}`);
    const nodeRunId: string = `${job.id}/delivery#retarget`;
    this.ctx.db.append([{ jobId: job.id, type: "effect.requested", payload: { nodeRunId, node: "delivery-retarget", commandHash: hash } }]);
    try {
      const r = await this.runForgeScript(job, forge.retarget, { PECORE_JOB_TARGET: target });
      if (r.code !== 0) throw new Error(`pull request retarget failed: ${r.stderr.trim() || r.code}`);
      this.ctx.db.append([{ jobId: job.id, type: "effect.completed", payload: { nodeRunId, node: "delivery-retarget", commandHash: hash, result: { code: r.code } } }]);
    } catch (error) {
      this.ctx.db.append([{ jobId: job.id, type: "effect.failed", payload: { nodeRunId, node: "delivery-retarget", commandHash: hash, result: { error: String(error) } } }]);
      throw error;
    }
    return "done";
  }

  private async runForgeScript(job: JobRow, scriptName: string, extraEnv: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
    const dir: string = join(this.ctx.templates, "forges", "nodes");
    const script: string = await readFile(join(dir, scriptName), "utf8");
    const cwd: string = await mkdtemp(join(tmpdir(), "pecore-pr-"));
    try {
      const values = placeholderValues({ ...this.placeholderContext(job), params: {}, workdir: cwd });
      const env: Record<string, string> = { ...baseEnv(), ...placeholderEnv(values), ...await repositoryEnv(this.ctx, this.deliveryAccount(job), this.repository(job)), ...extraEnv };
      return await run({ argv: ["/bin/sh", "-c", script, scriptName], cwd, env, timeoutMs: 120_000 });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  private recordPullRequestState(job: JobRow, state: PullRequestState): void {
    const stepId: string = deliveryStepId(this.workflow(job)) ?? "delivery";
    const artifact: Artifact = this.ctx.db.saveArtifact(
      job.id, `${stepId}#state`, "pull-request-state.json", "pull_request_state", JSON.stringify(state), null,
    );
    this.ctx.db.append([{ jobId: job.id, type: "job.pull_request_state", payload: { ...state, artifact } }]);
    this.ctx.changed(job.id);
  }

  private deliveryAccount(job: JobRow): ForgeAccount {
    const remote: ProjectRepository["remote"] = this.repository(job).remote;
    const account: ForgeAccount | undefined = remote === null ? undefined : this.ctx.forgeAccount(remote.account);
    if (!account) throw new ToolAuthError("project", "Delivery needs the repository's Git hosting account.");
    return account;
  }

  private async mergedBranch(parent: JobRow): Promise<string | null> {
    const stepId: string | null = deliveryStepId(this.workflow(parent));
    if (stepId === null) return this.mergedCommandDelivery(parent);
    const account: ForgeAccount = this.deliveryAccount(parent);
    const forge: ForgeDefaults = await loadForgeDefaults(this.ctx.templates, account.forge);
    if (forge.pullRequestCheck !== null) return null;
    const dir: string = join(this.ctx.templates, "forges", "nodes");
    const { value: implementation } = await loadNodeFile(join(dir, `${forge.delivery}.json`));
    if (!implementation || implementation.kind !== "command" || !implementation.mergedCheck) return null;
    const pullRequest = latestPullRequest(this.ctx.db, jobArtifacts(this.ctx.db.events(parent.id)), stepId);
    const env: Record<string, string> = await repositoryEnv(this.ctx, account, this.repository(parent));
    const result = await runMergedCheck({
      node: implementation,
      nodeDir: dir,
      params: {},
      context: this.placeholderContext(parent),
      inputs: pullRequest ? [{ type: "pull_request", content: JSON.stringify(pullRequest) }] : [],
      extraEnv: env,
    });
    if (result !== "done") return null;
    return pullRequest?.url ?? parent.branch;
  }

  private async mergedCommandDelivery(parent: JobRow): Promise<string | null> {
    const workflow: Workflow = this.workflow(parent);
    const definitions: JobDefinitions | null = jobDefinitions(this.ctx.db, parent.id);
    const nodes: Map<string, Node> = jobNodes(definitions, this.ctx.defs.nodes);
    const delivered = this.ctx.db.events(parent.id).findLast((event) => {
      if (event.type !== "node_run.completed" || (event.payload.outcome !== "success" && !event.payload.artifacts.some(({ type }) => type === "pull_request"))) return false;
      const id = nodeOfRun(event.payload.nodeRunId);
      const node = workflow.nodes[id] && this.nodeFor(workflow, id, nodes);
      return hasCommandAccount(node) && node.mergedCheck !== undefined;
    });
    if (!delivered || delivered.type !== "node_run.completed") return null;
    const nodeId: string = nodeOfRun(delivered.payload.nodeRunId);
    const node = this.nodeFor(workflow, nodeId, nodes);
    if (!hasCommandAccount(node) || !node.mergedCheck) return null;
    const pullRequest = latestPullRequest(this.ctx.db, jobArtifacts(this.ctx.db.events(parent.id)), nodeId);
    const env: Record<string, string> = await repositoryEnv(this.ctx, repositoryAccount(this.ctx, node, this.repository(parent)), this.repository(parent));
    const result = await runMergedCheck({
      node,
      nodeDir: this.ctx.defs.nodeDir,
      sidecars: definitions?.nodes[node.name]?.sidecars ?? this.ctx.defs.sidecars,
      params: paramsWithDefaults(node.params, workflow.nodes[nodeId]?.params),
      context: this.placeholderContext(parent),
      inputs: pullRequest ? [{ type: "pull_request", content: JSON.stringify(pullRequest) }] : [],
      extraEnv: env,
    });
    if (result !== "done") return null;
    return pullRequest?.url ?? parent.branch;
  }

  private async deliveryMerged(parent: JobRow, delivery: string): Promise<void> {
    if (parent.merged_at === null) {
      this.ctx.db.append([{ jobId: parent.id, type: "job.delivery_merged", payload: { url: delivery } }]);
      this.ctx.changed(parent.id);
    }
    for (const child of this.children(parent.id)) {
      this.ctx.notify({ kind: "job-finished", title: child.title, body: `its parent's delivery was merged into ${parent.target}`, jobId: child.id });
      const delivered: JobRow = this.job(child.id);
      if (delivered.pull_request_url !== null) {
        const canRetarget: boolean = (await loadForgeDefaults(this.ctx.templates, this.deliveryAccount(delivered).forge)).retarget !== null;
        if (!canRetarget) {
          this.retargetUnsupported(delivered, parent.target);
          continue;
        }
      }
      try {
        if (child.target !== parent.target) await this.childBaseChange(child.id, "parent_merged", parent.target);
      } catch (error) {
        console.error(`base change of child job ${child.id}:`, error);
        this.ctx.notify({ kind: "needs-user", title: child.title, body: "the base change after its parent's merge will be retried", jobId: child.id });
      }
      const current: JobRow = this.job(child.id);
      if (current.pull_request_url !== null) {
        this.ctx.db.append([{ jobId: child.id, type: "job.retarget_requested", payload: { target: parent.target } }]);
        this.ctx.changed(child.id);
        try {
          const retargetResult = await this.retargetPullRequest(current, parent.target);
          if (retargetResult === "unsupported") this.retargetUnsupported(current, parent.target);
          else this.ctx.db.append([{ jobId: child.id, type: "job.retarget_done", payload: { target: parent.target } }]);
        } catch (error) {
          console.error(`retarget of child job ${child.id}:`, error);
          this.ctx.notify({ kind: "needs-user", title: child.title, body: "the pull request retarget after its parent's merge will be retried", jobId: child.id });
        }
        await this.followPullRequest(child.id).catch((e: unknown) => console.error(`pull request check of job ${child.id}:`, e));
      }
    }
  }

  private pendingRetarget(jobId: string): { target: string } | null {
    let pending: { target: string } | null = null;
    for (const event of this.ctx.db.events(jobId)) {
      if (event.type === "job.retarget_requested") pending = event.payload;
      if ((event.type === "job.retarget_done" || event.type === "job.retarget_unsupported") && pending?.target === event.payload.target) pending = null;
    }
    return pending;
  }

  private waitForHuman(job: JobRow, run: NodeRunRow, item: QueueItem, body: string, events: NewEvent[] = []): string {
    const itemId: string = ulid();
    assertTransition(this.job(job.id).state, "waiting", { archived: job.archived === 1 });
    this.ctx.db.append([
      ...events,
      { jobId: job.id, type: "queue.added", payload: { itemId, ...item } },
      { jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId: run.id, state: "waiting", waitingReason: "human", queueItemId: itemId } },
      { jobId: job.id, type: "job.state_changed", payload: { state: "waiting", reason: "human" } },
    ]);
    this.ctx.changed(job.id);
    if (item.kind !== "agent-question") this.ctx.notify({ kind: "needs-user", title: job.title, body, jobId: job.id });
    return itemId;
  }

  private agentQuestion(jobId: string, runId: string): { subject: QuestionSubject; answer: string | null } | null {
    const row = this.ctx.db.db.prepare(
      `SELECT q.subject, q.note FROM human_queue q JOIN attempts asked ON asked.id = json_extract(q.subject, '$.attemptId')
       WHERE q.job_id = ? AND asked.node_run_id = ? AND q.kind = 'agent-question'
         AND (q.state = 'open' OR (q.state = 'resolved' AND q.choice = 'answer'))
         AND NOT EXISTS (SELECT 1 FROM attempts later WHERE later.node_run_id = asked.node_run_id
           AND later.rowid > asked.rowid AND later.end_reason NOT IN ('quota', 'rate_limit', 'auth'))
       ORDER BY asked.rowid DESC LIMIT 1`,
    ).get(jobId, runId) as { subject: string; note: string | null } | undefined;
    return row ? { subject: JSON.parse(row.subject) as QuestionSubject, answer: row.note } : null;
  }

  private async runNode(job: JobRow, workflow: Workflow, run: NodeRunRow, nodes: Map<string, Node>, definitions: JobDefinitions | null): Promise<boolean> {
    const node = this.nodeFor(workflow, run.node, nodes);
    const sidecars: Readonly<Record<string, string>> | undefined = definitions?.nodes[node.name]?.sidecars ?? this.ctx.defs.sidecars;
    const workflowNode = workflow.nodes[run.node]!;
    const wd = workdirOf(this.ctx.dir, job.id);
    const runDir = runDirName(run.id);
    const wait = "wait" in node ? node.wait : undefined;
    let deadline: number | undefined = run.wait_deadline_at === waitForMergeForever ? undefined : run.wait_deadline_at ?? undefined;
    if (deadline !== undefined && Date.now() >= deadline) {
      const question = node.kind === "agent" ? this.agentQuestion(job.id, run.id) : null;
      if (question) {
        await undoInterrupted(wd, job.id, question.subject.git, question.subject.filesHash);
        if (run.queue_item_id) this.ctx.db.append([{ jobId: job.id, type: "queue.resolved", payload: { itemId: run.queue_item_id, state: "cancelled", choice: null, note: null } }]);
      }
      if (isDeliveryNode(node)) {
        const before = run.files_hash_before;
        const artifacts: Artifact[] = [this.saveArtifact(job.id, runDir, "feedback", "Delivery did not finish before its timeout.\n", before)];
        try {
          const delivered = await this.recordDeliveredBranch(job, wd, "remote");
          if (delivered) artifacts.push(this.saveArtifact(job.id, runDir, "sha", delivered.head, before, "delivered-sha"));
        } catch (error) {
          console.error(`delivered branch of job ${job.id}:`, error);
        }
        const pullRequest = await this.discoverTimedOutPullRequest(job, wd, this.deliveryDraft(job.id, run.id));
        if (pullRequest) artifacts.push(this.saveArtifact(job.id, runDir, "pull_request", JSON.stringify(pullRequest), before, "delivery-pr"));
        this.ctx.releaseMergeSlot?.(job.id);
        this.complete(job.id, run.id, "needs_rework", before, before, artifacts);
      } else {
        this.complete(job.id, run.id, "timeout", null, null, []);
      }
      return true;
    }
    if (run.waiting_reason === "node_wait" && run.reset_at !== null && Date.now() < run.reset_at) {
      this.setState(job.id, "waiting", "node_wait");
      return false;
    }
    if (run.state === "waiting" && (run.waiting_reason === "human" || run.waiting_reason === "network")) return false;


    const question = node.kind === "agent" ? this.agentQuestion(job.id, run.id) : null;
    const continuation: (QuestionSubject & AgentContinuation) | null = question?.answer != null ? { ...question.subject, answer: question.answer } : null;
    const before: string = continuation?.filesHash ?? await filesHash(wd);

    if (node.kind === "command" && nodeChangesFiles(node) && Object.values(node.outputs).includes("sha")) {
      const previous: NodeRunRow | undefined = this.runs(job.id)
        .filter((candidate) => candidate.state === "completed" && candidate.id !== run.id && candidate.files_hash_after !== null)
        .at(-1);
      if (previous?.files_hash_after && previous.files_hash_after !== before) {
        const failure: string | undefined = node.failOutcomes[0];
        if (!failure) {
          this.fail(job, run.id, "READ_ONLY_VIOLATION");
          return false;
        }
        const log: Artifact = this.saveArtifact(job.id, runDir, "log",
          `The files changed after ${previous.node}. Run the checks again before committing.\n`, before, "log");
        this.complete(job.id, run.id, failure, before, before, [log]);
        return true;
      }
    }

    if (isHumanNode(node)) {
      const { question } = paramsWithDefaults(node.params, workflowNode.params);
      const request = storedJobRequest(job);
      const latest = node.interface === "code-review" ? this.latestCodeReview(job.id) : undefined;
      const current = node.interface === "code-review" ? this.latestReviewForTree(job.id, before) : undefined;
      if (shouldSkipReview(current?.value ?? null, node.interface === "code-review" && node.skipWhenNoRiskSnippets)) {
        this.complete(job.id, run.id, "approved", before, before, []);
        return true;
      }
      let diff: Artifact | undefined = this.latestDiff(job.id);
      if (node.interface === "code-review") {
        const reviewed = await this.reviewDiff(job.id, runDir, latest?.value.baseSha ?? job.base, before);
        if (reviewed.error !== null) {
          this.fail(job, run.id, "HARNESS_ERROR", reviewed.error);
          return false;
        }
        diff = reviewed.artifact ?? undefined;
      }
      const read: Artifact[] = this.readArtifacts(job.id, workflowNode.reads).map(({ artifact }) => artifact);
      const show: Artifact[] = humanArtifacts(node, diff, read, current?.artifact);
      const item = humanItem(run.id, run.node, node, show, before, question, { title: request.title, request: request.request }, latest !== undefined && current === undefined);
      this.waitForHuman(job, run, item, `${run.node} waits for your ${node.interface === "decision" ? "decision" : "review"}`);
      return false;
    }
    let repository: ForgeAccount | undefined;
    if (hasCommandAccount(node)) {
      try {
        repository = repositoryAccount(this.ctx, node, this.repository(job));
      } catch (error) {
        this.fail(job, run.id, "HARNESS_ERROR", (error as Error).message);
        return false;
      }
    } else if (isDeliveryNode(node)) {
      try {
        repository = this.deliveryAccount(job);
      } catch (error) {
        this.fail(job, run.id, "HARNESS_ERROR", (error as Error).message);
        return false;
      }
    }
    let profile: AgentProfile | null = null;
    let pools: string[] = ["jobs"];
    const agentId: string = workflowNode.agentId ?? defaultAgentId;
    const agentSession: AgentSession | undefined = node.kind === "agent" ? workflowNode.agentSession ?? node.agentSession : undefined;
    if (node.kind === "agent") {
      const agents = this.ctx.agents;
      const card: NodeAgent | undefined = this.ctx.agentCard(agentId);
      const model: NodeAgent["model"] = card?.model ?? null;
      profile = continuation?.profile ?? (card && model
        ? { ...model, profile: `${card.id}:${createHash("sha256").update(JSON.stringify(model)).digest("hex")}` } : null);
      if (!profile || !agents) {
        const detail: string = !agents ? "No harness service is available."
          : !card ? `Agent card ${agentId} is unavailable.` : `Choose a provider and model on the ${card.name} card.`;
        this.fail(job, run.id, "AGENT_UNAVAILABLE", detail);
        return false;
      }
      const account = agents.account(profile.account);
      if (account && !accountEnabled(account)) {
        this.fail(job, run.id, "AGENT_UNAVAILABLE", `The ${card?.name ?? agentId} agent card uses the disabled ${account.connector} account ${account.id}.`);
        return false;
      }
      const cooling = agents.cooling(profile.account);
      if (cooling) {
        this.waitUntil(job.id, run.id, cooling.kind, cooling.until);
        return false;
      }
      pools = ["jobs", "agents", `account:${profile.account}`];
    }

    let servicesEnv: Record<string, string> = {};
    if (!isSetupJob(job.id)) {
      servicesEnv = await this.services.ensure(job.id, repositoryDir(this.ctx.dir, job.repository_id), job.base, this.repository(job).services, () => {
        this.setRun(job.id, run.id, "waiting", "services");
        this.setState(job.id, "waiting", "services");
      });
      if (this.job(job.id).state === "waiting") this.setState(job.id, "running", null);
    }

    let toolEnv: Record<string, string> = {};
    try {
      if (repository) toolEnv = await repositoryEnv(this.ctx, repository, this.repository(job));
    } catch (e) {
      if (!(e instanceof ToolAuthError)) throw e;
      this.waitAuth(job, run.id, e.account);
      return false;
    }

    if (!this.ctx.pools.tryTake(pools)) {
      if (run.waiting_reason !== "concurrency") this.setRun(job.id, run.id, "waiting", "concurrency");
      this.setState(job.id, "waiting", "concurrency");
      return false;
    }
    try {
      const attempts: number = (continuation?.retries ?? node.retry) + 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const resumed: (QuestionSubject & AgentContinuation) | null = attempt === 0 ? continuation : null;
        const attemptGit: GitRecord = await recordGit(wd, job.id);
        const git: GitRecord = resumed?.git ?? attemptGit;
        this.ctx.db.append([{ jobId: job.id, type: "node_run.git_recorded", payload: { nodeRunId: run.id, ...attemptGit } }]);
        const now: number = Date.now();
        if (deadline !== undefined && now >= deadline) {
          this.complete(job.id, run.id, "timeout", before, before, []);
          return true;
        }
        const startingWait: NewEvent[] = [];
        if (wait && deadline === undefined) {
          deadline = Math.min(Number.MAX_SAFE_INTEGER, now + wait.timeoutSec * 1000);
          startingWait.push({ jobId: job.id, type: "node_run.wait_started", payload: { nodeRunId: run.id, deadline } });
        }
        this.setRun(job.id, run.id, "running", null, {});
        const attemptId = ulid();
        this.ctx.db.append([
          ...startingWait,
          {
            jobId: job.id,
            type: "attempt.started",
            payload: { attemptId, nodeRunId: run.id, profile: profile?.profile ?? null, connector: profile ? (this.ctx.agents!.account(profile.account)?.connector ?? null) : null, harnessVersion: null, connectorVersion: null, account: profile?.account ?? null, ...(agentSession && { agentId, agentSession }) },
          },
        ]);
        const context = this.placeholderContext(this.job(job.id));
        const read: JobArtifact[] = this.readArtifacts(job.id, workflowNode.reads);
        const agentRead: JobArtifact[] = node.kind === "agent" ? this.builderReviewInput(job.id, node, read) : read;
        const commandInputs: CommandInput[] = !("inputs" in node) ? [] : [...node.inputs, ...node.optionalInputs].flatMap((type) => {
          const found: JobArtifact | undefined = read.find(({ artifact }) => artifact.type === type);
          return found ? [{ type, content: this.ctx.db.requireArtifact(found.artifact).toString("utf8") }] : [];
        });
        if (node.kind === "command" && Object.values(node.outputs).includes("code_review")) {
          const latest = this.latestCodeReview(job.id);
          if (latest) {
            const content: string = JSON.stringify(latest.value);
            const found: number = commandInputs.findIndex(({ type }) => type === "code_review");
            if (found === -1) commandInputs.push({ type: "code_review", content });
            else commandInputs[found] = { type: "code_review", content };
          }
        }
        const diff: Artifact | undefined = this.latestDiff(job.id);
        const restart = restartFeedback(this.ctx.db.events(job.id));
        const agentInputs: AgentInput[] = node.kind !== "agent" ? [] : [
          ...(restart ? [{ artifact: restart, node: null }] : []),
          ...(diff ? [{ artifact: diff, node: null }] : []),
          ...agentRead,
        ].map(({ artifact, node: from }) => "feedback" in artifact
          ? { type: "feedback" as ArtifactType, content: `${artifact.reason === "conflict" ? "Conflict" : "Pull request"} feedback:\n\n${artifact.feedback}`, from: artifact.reason === "conflict" ? "the conflict" : "the pull request" }
          : { type: artifact.type as ArtifactType, content: this.ctx.db.requireArtifact(artifact).toString("utf8"), from });
        if (node.kind === "agent" && Object.values(node.outputs).includes("code_review")) {
          const latest = this.latestCodeReview(job.id);
          if (latest && latest.value.baseSha !== job.base) {
            try {
              agentInputs.push({ type: "diff", content: await gitWork(wd, ["diff", latest.value.baseSha, before]), from: "the last human approval" });
            } catch {
              // The workdir no longer holds that commit; the whole job diff remains.
            }
          }
        }
        const onStart = (pgid: number) => {
          this.running.set(job.id, pgid);
          if (this.stopRequested.has(job.id) || this.closing) void stopGroup(pgid);
          this.setRun(job.id, run.id, "running", null, { pgid });
        };
        this.running.set(job.id, null);
        const extraArtifacts: Artifact[] = [];
        let diffBase: string = job.base;
        let deliveredHead: string | null = null;
        let deliveredPullRequest: PullRequestArtifact | null = null;
        let deliveryDraftRequest: PullRequestArtifact | null = null;
        const draft: PullRequestArtifact | null = isDeliveryNode(node) ? this.deliveryDraft(job.id, run.id) : null;
        let result: Attempt = draft !== null
          ? { kind: "completed", outcome: "success", outputs: [{ type: "pull_request", content: JSON.stringify(draft) }], log: "", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
          : node.kind === "command"
            ? await runCommandNode({
                node,
                ...(repository ? { inlineScript: node.script, remote: true } : {}),
                isolated: node.filesAccess === "none",
                outputs: outcomeOutputs(node),
                nodeDir: this.ctx.defs.nodeDir,
                sidecars,
                params: paramsWithDefaults(node.params, workflowNode.params),
                workdir: wd,
                context,
                inputs: commandInputs,
                waitDeadline: deadline,
                extraEnv: { ...servicesEnv, ...toolEnv },
                onStart,
                stopping: () => this.stopRequested.has(job.id) || this.closing,
                effect: effectRecorder(this.ctx.db, job.id, run.id, run.node),
              })
            : await this.agentAttempt(job, run, node, workflowNode, profile!, attemptId, { id: agentId, session: agentSession! }, { wd, context, inputs: agentInputs, onStart, env: servicesEnv, continuation: resumed, sidecars, knowledge: definitions?.knowledgeByStep, deadline });
        this.running.delete(job.id);
        if (result.log) this.ctx.db.logs.write(attemptId, { dir: "cmd", text: result.log, at: Date.now() });
        if (this.closing) return false;
        const ended = (reason: string): NewEvent => ({
          jobId: job.id,
          type: "attempt.ended",
          payload: { attemptId, endReason: reason, model: result.model ?? profile?.model ?? null, account: profile?.account ?? null, tokens: result.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: result.cost ?? null },
        });
        const end = (reason: string): void => { this.ctx.db.append([ended(reason)]); };

        if (isDeliveryNode(node) && result.kind === "completed" && result.outcome === "success") {
          const output = result.outputs.find(({ type }) => type === "pull_request");
          if (!output) {
            end("failed");
            this.fail(job, run.id, "INVALID_OUTPUT", "Delivery needs a pull request title and body.");
            return false;
          }
          this.ctx.db.saveArtifact(job.id, run.id, "delivery-draft.json", "pull_request", output.content, before);
          const pullRequest: PullRequestArtifact = PullRequestArtifact.parse(JSON.parse(output.content));
          deliveryDraftRequest = pullRequest;
          if (job.pull_request_url === null && !(this.ctx.reserveMergeSlot?.(job.id) ?? true)) {
            end("jobs_waiting_for_merge");
            this.waitDelivery(job, run, waitForMergeForever, Date.now() + 30_000);
            return false;
          }
          const deliveryDeadline: number = deadline ?? Date.now() + node.timeoutSec * 1000;
          if (deadline === undefined) {
            deadline = deliveryDeadline;
            this.ctx.db.append([{ jobId: job.id, type: "node_run.wait_started", payload: { nodeRunId: run.id, deadline } }]);
          }
          let delivery: DeliveryOutcome;
          try {
            delivery = await runDeliveryStep({
              templates: this.ctx.templates,
              account: repository!,
              updateBranches: this.repository(job).updateBranches,
              workdir: wd,
              context,
              params: paramsWithDefaults(node.params, workflowNode.params),
              inputs: deliveryInputs(pullRequest),
              extraEnv: { ...servicesEnv, ...toolEnv },
              deadline: deliveryDeadline,
              onStart,
              stopping: () => this.stopRequested.has(job.id) || this.closing,
              effect: effectRecorder(this.ctx.db, job.id, run.id, run.node),
            });
          } catch (error) {
            this.ctx.releaseMergeSlot?.(job.id);
            end("failed");
            this.fail(job, run.id, "HARNESS_ERROR", (error as Error).message);
            return false;
          }
          this.running.delete(job.id);
          if (delivery.log) this.ctx.db.logs.write(attemptId, { dir: "cmd", text: delivery.log, at: Date.now() });
          if (delivery.kind === "pending") {
            if (delivery.pullRequest) {
              deliveredPullRequest = delivery.pullRequest;
              this.recordDeliveryPullRequest(job, delivery.pullRequest, null);
              const delivered = await this.recordDeliveredBranch(job, wd);
              if (delivered) diffBase = delivered.base;
            }
            this.ctx.releaseMergeSlot?.(job.id);
            end("pending");
            this.waitDelivery(job, run, deliveryDeadline, Date.now() + 30_000);
            return false;
          }
          if (delivery.kind === "waiting") {
            result = { kind: "waiting", reason: delivery.reason, log: result.log + delivery.log };
          } else if (delivery.kind === "failed") {
            result = { kind: "failed", reason: delivery.reason, log: result.log + delivery.log };
          } else {
            if (delivery.pullRequest) {
              this.recordDeliveryPullRequest(job, delivery.pullRequest, delivery.kind === "needs_rework" ? null : "ready");
              const delivered = await this.recordDeliveredBranch(job, wd);
              if (delivered) {
                deliveredHead = delivered.head;
                diffBase = delivered.base;
              }
            }
            if (delivery.kind === "needs_rework") {
              result = { ...result, kind: "completed", outcome: "needs_rework", outputs: [{ type: "feedback", content: delivery.feedback }], log: result.log + delivery.log };
              if (delivery.pullRequest) deliveredPullRequest = delivery.pullRequest;
            } else {
              deliveredPullRequest = delivery.pullRequest;
              result = { ...result, kind: "completed", outcome: "success", outputs: [{ type: "pull_request", content: JSON.stringify(delivery.pullRequest) }], log: result.log + delivery.log };
            }
          }
          this.ctx.releaseMergeSlot?.(job.id);
        }
        if (isMergeNode(node) && result.kind === "completed") {
          if (result.outcome === "failure" && (await this.hasMergeConflict(wd))) {
            const feedback: string = result.outputs.find(({ type }) => type === "feedback")?.content.trim() || "The job conflicts with its target branch.";
            end("conflict");
            const after: string = await filesHash(wd);
            const artifact: Artifact = this.saveArtifact(job.id, runDir, "feedback", feedback, after);
            this.complete(job.id, run.id, "failure", before, after, [artifact]);
            await this.restartFromStartLocked(job, { reason: "conflict", feedback });
            return true;
          }
          if (result.outcome === "success") {
            const delivered = await this.recordMergedBranch(job, wd);
            if ("problem" in delivered) {
              end("failed");
              this.fail(job, run.id, "INVALID_OUTPUT", delivered.problem);
              return false;
            }
            deliveredHead = delivered.head;
            diffBase = delivered.base;
          }
        }
        if (this.stopRequested.has(job.id)) {
          end("interrupted");
          await this.interrupt(job.id, run.id, git, before);
          return false;
        }
        if (deadline !== undefined && Date.now() >= deadline && !(result.kind === "failed" && result.reason === "AGENT_FAILED_JOB")) {
          end("timeout");
          if (isDeliveryNode(node)) {
            const artifacts: Artifact[] = [this.saveArtifact(job.id, runDir, "feedback", "Delivery did not finish before its timeout.\n", before)];
            if (deliveredHead === null) {
              try {
                const delivered = await this.recordDeliveredBranch(job, wd, "remote");
                if (delivered) {
                  deliveredHead = delivered.head;
                  diffBase = delivered.base;
                }
              } catch (error) {
                console.error(`delivered branch of job ${job.id}:`, error);
              }
            }
            if (deliveredPullRequest === null) {
              deliveredPullRequest = await this.discoverTimedOutPullRequest(job, wd, deliveryDraftRequest);
            }
            await undoInterrupted(wd, job.id, git, before);
            if (deliveredHead !== null) artifacts.push(this.saveArtifact(job.id, runDir, "sha", deliveredHead, before, "delivered-sha"));
            if (deliveredPullRequest !== null) artifacts.push(this.saveArtifact(job.id, runDir, "pull_request", JSON.stringify(deliveredPullRequest), before, "delivery-pr"));
            this.ctx.releaseMergeSlot?.(job.id);
            this.complete(job.id, run.id, "needs_rework", before, before, artifacts);
          } else {
            await undoInterrupted(wd, job.id, git, before);
            this.complete(job.id, run.id, "timeout", before, before, []);
          }
          return true;
        }
        if (result.kind === "question") {
          const subject: QuestionSubject = {
            ...result.pending,
            attemptId,
            nodeRunId: run.id,
            node: run.node,
            filesHash: before,
            questionTree: await filesHash(wd),
            git,
            profile: profile!,
            connector: this.ctx.agents!.account(profile!.account)!.connector,
            retries: attempts - attempt - 1,
          };
          if (result.quotaRejected) this.ctx.agents!.coolDown(profile!.account, "quota", result.quotaRejected.resetAt);
          const itemId: string = this.waitForHuman(job, run, { kind: "agent-question", subject, subjectHash: subjectHash(subject), choices: ["answer"] }, `${run.node} has a question`, [ended("human")]);
          this.ctx.agentQuestion?.(itemId);
          return false;
        }
        if (result.kind === "waiting") {
          end(result.reason);
          await undoInterrupted(wd, job.id, attemptGit, resumed?.questionTree ?? before);
          if (result.reason === "network") {
            if (repository && !(await identityOk(repository))) this.waitAuth(job, run.id, repository.id);
            else {
              const delay = this.backoff(run.id);
              this.setRun(job.id, run.id, "waiting", "network", { resetAt: Date.now() + delay });
              this.setState(job.id, "waiting", "network");
              this.timers.set(job.id, setTimeout(() => void this.retryWait(job.id, run.id, "network"), delay));
            }
          } else if (result.reason === "auth" && repository) {
            this.waitAuth(job, run.id, repository.id);
          } else if (result.reason === "auth" && result.authAccount) {
            this.waitAuth(job, run.id, result.authAccount, false);
          } else if (result.reason === "auth") {
            this.ctx.db.append([{ jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId: run.id, state: "waiting", waitingReason: "auth", auth: { account: profile!.account, kind: "harness" } } }]);
            this.setState(job.id, "waiting", "auth");
            this.ctx.notify({ kind: "login", title: job.title, body: `the login of ${profile!.account} expired or does not match`, jobId: job.id });
          } else {
            const until = this.ctx.agents!.coolDown(profile!.account, result.reason, result.resetAt);
            this.waitUntil(job.id, run.id, result.reason, until);
          }
          return false;
        }
        this.networkFailures.delete(run.id);
        if (result.kind === "failed") {
          end(result.reason);
          await undoInterrupted(wd, job.id, git, before);
          if (attempt + 1 < attempts && result.reason !== "INVALID_OUTPUT" && !("retry" in result && result.retry === false)) continue;
          this.saveArtifact(job.id, runDir, "log", result.log, before, "log");
          this.fail(job, run.id, result.reason, result.reason === "AGENT_UNAVAILABLE" ? result.log : result.detail);
          return false;
        }
        const pending: boolean = wait !== undefined && result.outcome === "pending";
        if (!pending) end(result.outcome);
        if (result.quotaRejected && profile) this.ctx.agents!.coolDown(profile.account, "quota", result.quotaRejected.resetAt);
        await deleteScratch(wd, node.scratchPaths, before);
        const after = await filesHash(wd);
        if (!nodeChangesFiles(node) && after !== before) {
          if (pending) end(result.outcome);
          await restoreState(wd, before);
          this.fail(job, run.id, "READ_ONLY_VIOLATION");
          return false;
        }
        if (wait && pending) {
          const now: number = Date.now();
          if (deadline !== undefined && now >= deadline) {
            end("timeout");
            this.complete(job.id, run.id, "timeout", before, after, []);
            return true;
          }
          const resetAt: number = Math.min(Number.MAX_SAFE_INTEGER, now + wait.intervalSec * 1000);
          this.ctx.db.append([
            ended("pending"),
            { jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId: run.id, state: "waiting", waitingReason: "node_wait", resetAt } },
            { jobId: job.id, type: "job.state_changed", payload: { state: "waiting", reason: "node_wait" } },
          ]);
          this.ctx.changed(job.id);
          if (this.pauseRequested.delete(job.id)) this.setState(job.id, "paused", "user");
          return false;
        }
        const artifacts: Artifact[] = node.kind === "command" && !repository && node.outputs[result.outcome] !== "log" ? [this.saveArtifact(job.id, runDir, "log", result.log, after, "log")] : [];
        let committed: string | null = null;
        for (const o of result.outputs) {
          let content: string = o.content;
          const invalid: string | null = outputProblem(o.type, content);
          if (invalid) {
            this.saveArtifact(job.id, runDir, "log", `${result.log ?? ""}\nthe ${o.type} output is not valid: ${invalid}\n`, before, "log");
            this.fail(job, run.id, "INVALID_OUTPUT");
            return false;
          }
          if (o.type === "code_review") {
            const output = CodeReviewArtifact.safeParse(JSON.parse(content));
            const composed = output.success ? composeCodeReview({
              trusted: this.latestCodeReview(job.id)?.value ?? null,
              output: output.data,
              baseSha: job.base,
              headSha: jobCommit(this.ctx.db, this.ctx.db.events(job.id)) ?? job.base,
              producer: { id: node.name, name: node.title?.trim() || node.name },
              createdAt: new Date().toISOString(),
              newId: () => ulid(),
            }) : null;
            if (!composed?.ok) {
              this.saveArtifact(job.id, runDir, "log", `${result.log ?? ""}\nthe code_review output cannot change review history: ${composed?.errors.join("; ") ?? "invalid artifact"}\n`, before, "log");
              this.fail(job, run.id, "INVALID_OUTPUT");
              return false;
            }
            content = JSON.stringify(composed.value);
          }
          if (o.type === "sha") {
            const tree: string = (await gitWork(wd, ["rev-parse", `${content}^{tree}`])).trim();
            if (tree !== before) {
              this.fail(job, run.id, "READ_ONLY_VIOLATION");
              return false;
            }
            committed = content;
          }
          artifacts.push(this.saveArtifact(job.id, runDir, o.type, content, after));
        }
        const outputs: ArtifactType[] = Object.values(node.outputs);
        if (nodeChangesFiles(node) && !isDeliveryNode(node) && !isMergeNode(node) && !outputs.includes("code_review") && !outputs.includes("sha") && !node.failOutcomes.includes(result.outcome)) {
          const addressed: CodeReviewArtifact | null = this.addressedReview(job.id);
          if (addressed) artifacts.push(this.saveArtifact(job.id, runDir, "code_review", JSON.stringify(addressed), after));
        }
        if (deliveredHead !== null) extraArtifacts.push(this.saveArtifact(job.id, runDir, "sha", deliveredHead, after, "delivered-sha"));
        if (deliveredPullRequest !== null) extraArtifacts.push(this.saveArtifact(job.id, runDir, "pull_request", JSON.stringify(deliveredPullRequest), after, "delivery-pr"));
        if (nodeChangesFiles(node)) {
          const diff = await gitWork(wd, ["diff", diffBase, after]);
          artifacts.push(this.saveArtifact(job.id, runDir, "diff", diff, after));
        }
        artifacts.push(...extraArtifacts);
        if (committed) {
          const approved: CodeReviewArtifact | null = this.committedReview(job.id, committed, before);
          if (approved) artifacts.push(this.saveArtifact(job.id, runDir, "code_review", JSON.stringify(approved), after));
        }
        this.complete(job.id, run.id, result.outcome, before, after, artifacts);
        if (committed && workflow.nodes[run.node]?.unblockChildJobs) this.settleChildren(job.id);
        return true;
      }
      return false;
    } finally {
      this.ctx.pools.release(pools);
      this.ctx.released();
    }
  }

  placeholderContext(job: JobRow): CommandRun["context"] {
    const request = storedJobRequest(job);
    const repository: ProjectRepository = this.repository(job);
    return {
      job: { id: job.id, title: request.title, request: request.request, branch: job.branch, base: job.base, oldBase: job.old_base, target: job.target, commit: jobCommit(this.ctx.db, this.ctx.db.events(job.id)) },
      ticketId: request.ticketId ?? job.ticket_id,
      project: { repoDir: repositoryDir(this.ctx.dir, job.repository_id), repoUrl: repository.remote?.url ?? null, baseBranch: repository.baseBranch },
    };
  }

  private backoff(nodeRunId: string): number {
    const n = this.networkFailures.get(nodeRunId) ?? 0;
    this.networkFailures.set(nodeRunId, n + 1);
    return backoffMs[Math.min(n, backoffMs.length - 1)]!;
  }

  private waitAuth(job: JobRow, nodeRunId: string, account: string, retry = true): void {
    const delay: number | undefined = retry ? this.backoff(nodeRunId) : undefined;
    this.ctx.db.append([{ jobId: job.id, type: "node_run.state_changed", payload: { nodeRunId, state: "waiting", waitingReason: "auth", ...(delay === undefined ? {} : { resetAt: Date.now() + delay }), auth: { account, kind: "tool" } } }]);
    this.setState(job.id, "waiting", "auth");
    this.ctx.notify({ kind: "login", title: job.title, body: `the login of ${account} expired or does not match`, jobId: job.id });
    if (delay !== undefined) this.timers.set(job.id, setTimeout(() => void this.retryWait(job.id, nodeRunId, "auth"), delay));
  }

  private resumeSession(run: NodeRunRow, agentId: string, session: Exclude<AgentSession, "new">, profile: string, connector: string): string | null {
    const attempts = this.ctx.db.db.prepare<[string, string], {
      profile: string; connector: string; agent_session: AgentSession | null; session_id: string; state: string; node: string; node_run_id: string; end_reason: string | null;
    }>(`SELECT a.profile, a.connector, a.agent_session, a.session_id, n.state, n.node, a.node_run_id, a.end_reason
        FROM attempts a JOIN node_runs n ON a.node_run_id = n.id
        WHERE n.job_id = ? AND a.agent_id = ? AND a.session_id IS NOT NULL
        ORDER BY a.id DESC`).iterate(run.job_id, agentId);
    for (const attempt of attempts) {
      if (attempt.profile !== profile || attempt.connector !== connector) return null;
      if (attempt.agent_session !== session) continue;
      if (attempt.node_run_id === run.id) {
        if (run.wait_deadline_at !== null && attempt.end_reason === "pending") return attempt.session_id;
        continue;
      }
      if (attempt.state !== "completed") continue;
      if (session === "job" || attempt.node === run.node) return attempt.session_id;
    }
    return null;
  }

  private waitUntil(jobId: string, nodeRunId: string, reason: "quota" | "rate_limit", until: number): void {
    this.setRun(jobId, nodeRunId, "waiting", reason, { resetAt: until });
    this.setState(jobId, "waiting", reason);
    const t = this.timers.get(jobId);
    if (t) clearTimeout(t);
    this.timers.set(
      jobId,
      setTimeout(() => void this.release(jobId, [reason]), Math.max(0, until - Date.now()) + 1000),
    );
  }

  async releaseAuth(account: string): Promise<void> {
    for (const job of this.jobs()) {
      if (job.waiting_reason !== "auth") continue;
      if (job.state === "queued" && this.repository(job).remote?.account === account) {
        clearTimeout(this.timers.get(job.id));
        this.timers.delete(job.id);
        void this.tick(job.id);
      }
      if (job.state !== "waiting") continue;
      const run = this.runs(job.id).find((r) => r.state === "waiting" && r.waiting_reason === "auth");
      const row = run ? (this.ctx.db.db.prepare("SELECT auth_account FROM node_runs WHERE id = ?").get(run.id) as { auth_account: string | null }) : null;
      if (row?.auth_account === account) await this.release(job.id, ["auth"]);
    }
  }

  async release(jobId: string, reasons: string[]): Promise<void> {
    this.timers.delete(jobId);
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (job.state !== "waiting" || !reasons.includes(job.waiting_reason ?? "")) return;
      const open = this.runs(jobId).find((r) => r.state === "waiting");
      if (open) this.setRun(jobId, open.id, "waiting", "concurrency");
      this.setState(jobId, "running", null);
    });
    void this.tick(jobId);
  }

  private async knowledgeFiles(wanted: string[]): Promise<{ rel: string; abs: string }[]> {
    const root = join(this.ctx.dir, "knowledge");
    return (await knowledgeClosure(root, wanted)).map((rel) => ({ rel, abs: join(root, rel) }));
  }

  private async agentAttempt(
    job: JobRow,
    run: NodeRunRow,
    node: AgentNode,
    workflowNode: Workflow["nodes"][string],
    profile: AgentProfile,
    attemptId: string,
    agent: { id: string; session: AgentSession },
    x: { wd: string; context: CommandRun["context"]; inputs: AgentInput[]; onStart: (pgid: number) => void; env: Record<string, string>; continuation: (QuestionSubject & AgentContinuation) | null; sidecars: CommandRun["sidecars"]; knowledge: JobDefinitions["knowledgeByStep"]; deadline: number | undefined },
  ): Promise<Attempt> {
    const agents = this.ctx.agents!;
    const account = agents.account(profile.account);
    if (!account) return { kind: "failed", reason: "AGENT_UNAVAILABLE", retry: false, log: `Model account ${profile.account} is unavailable.` };
    if (x.continuation && x.continuation.connector !== account.connector) {
      return { kind: "failed", reason: "HARNESS_ERROR", retry: false, log: "the connector changed while the question was open" };
    }
    let connector;
    try {
      connector = await agents.resolve(account.connector);
    } catch (e) {
      return { kind: "failed", reason: "AGENT_UNAVAILABLE", retry: false, log: `${account.connector}: ${(e as Error).message}` };
    }
    const login = await agents.login(account.id);
    if (login.state.state === "logged_out") {
      return { kind: "failed", reason: "AGENT_UNAVAILABLE", retry: false, log: `Log in to ${account.connector} with account ${account.id}.` };
    }
    const spawn = agents.acpSpawn(login, { ...x.env, PECORE_JOB_ID: job.id });
    const resumeId: string | null = agent.session !== "new" && !x.continuation
      ? this.resumeSession(run, agent.id, agent.session, profile.profile, account.connector) : null;
    const attachments: string[] = await this.copyAttachments(job.id, x.wd);
    const log = (line: LogLine): void => {
      this.ctx.db.logs.write(attemptId, line);
      this.ctx.live?.(attemptId, line);
    };
    const knowledge = await this.knowledgeFiles(x.knowledge && Object.hasOwn(x.knowledge, run.node) ? x.knowledge[run.node]! : node.knowledge);
    const agentRun = await this.ctx.openAgentRun?.(this.ctx, node.tracker, connector, log, job.repository_id);
    const r = await runAgentNode({
      node,
      nodeDir: this.ctx.defs.nodeDir,
      sidecars: x.sidecars,
      params: paramsWithDefaults(node.params, workflowNode.params),
      workdir: x.wd,
      context: x.context,
      inputs: x.inputs,
      attachments,
      knowledge,
      development: this.ctx.development ?? false,
      agentContext: this.ctx.agentContext(agent.id),
      connector,
      login,
      spawn,
      model: profile.model,
      effort: profile.effort,
      ...(agentRun ? { mcpServers: agentRun.servers, jobFailure: agentRun.failure } : {}),
      resumeId,
      continuation: x.continuation ?? undefined,
      timeoutMs: node.timeoutSec * 1000,
      waitDeadline: x.deadline,
      onStart: (pgid) => x.onStart(pgid),
      onSession: (sessionId, resumed) => this.ctx.db.append([{ jobId: job.id, type: "attempt.session_started", payload: { attemptId, sessionId, resumed } }]),
      onRaw: log,
    }).finally(async () => { await agentRun?.close(); });
    const usage = r.usage;
    const common = { usage, ...(r.model ? { model: r.model } : {}), cost: r.costUsd ?? null, log: `${r.kind === "completed" ? "" : `${"detail" in r ? r.detail : ""}\n`}${r.text}` };
    if (r.kind === "failed" && r.reason === "AGENT_FAILED_JOB") return { ...common, kind: "failed", reason: r.reason, detail: r.detail, retry: false };
    const trackerLoginError: ToolAuthError | undefined = agentRun?.loginError();
    if (trackerLoginError && (r.kind === "failed" || (r.kind === "completed" && node.failOutcomes.includes(r.outcome)))) {
      return { ...common, kind: "waiting", reason: "auth", authAccount: trackerLoginError.account, log: trackerLoginError.message };
    }
    if (r.kind === "completed") return { ...common, kind: "completed", outcome: r.outcome, outputs: r.outputs, quotaRejected: r.quotaRejected };
    if (r.kind === "question") return { ...common, kind: "question", pending: r.pending, quotaRejected: r.quotaRejected };
    if (r.kind === "waiting") return { ...common, kind: "waiting", reason: r.reason, ...(r.resetAt !== undefined ? { resetAt: r.resetAt } : {}) };
    return { ...common, kind: "failed", reason: r.reason };
  }

  private async copyAttachments(jobId: string, wd: string): Promise<string[]> {
    const created = this.ctx.db.events(jobId).find((event) => event.type === "job.created");
    const paths: string[] = [];
    for (const artifact of created?.payload.attachments ?? []) {
      const path: string = `.pecore/attachments/${basename(artifact.name)}`;
      await writeFileAs(wd, path, this.ctx.db.requireArtifact(artifact));
      paths.push(path);
    }
    return paths;
  }

  private complete(jobId: string, nodeRunId: string, outcome: string, before: string | null, after: string | null, artifacts: Artifact[]): void {
    this.ctx.db.append([{ jobId, type: "node_run.completed", payload: { nodeRunId, outcome, filesHashBefore: before, filesHashAfter: after, artifacts } }]);
    this.ctx.changed(jobId);
  }

  private fail(job: JobRow, nodeRunId: string, reason: FailureReason, detail?: string): void {
    this.ctx.releaseMergeSlot?.(job.id);
    this.ctx.db.append([{ jobId: job.id, type: "node_run.failed", payload: { nodeRunId, reason } }]);
    const unavailable: boolean = reason === "AGENT_UNAVAILABLE";
    this.setState(job.id, unavailable ? "stopped" : "failed", reason, undefined, detail);
    this.ctx.notify({ kind: "job-finished", title: job.title, body: unavailable ? `Agent unavailable. ${detail ?? ""}`.trim() : detail ?? `failed: ${reason}`, jobId: job.id });
    this.ended(job.id);
  }

  private async interrupt(jobId: string, nodeRunId: string, git: GitRecord | null, before: string | null): Promise<void> {
    if (git && before) await undoInterrupted(workdirOf(this.ctx.dir, jobId), jobId, git, before);
    this.setRun(jobId, nodeRunId, "interrupted", null);
  }

  private async retryWait(jobId: string, nodeRunId: string, reason: "network" | "auth"): Promise<void> {
    this.timers.delete(jobId);
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (job.state !== "waiting" || job.waiting_reason !== reason) return;
      this.setRun(jobId, nodeRunId, "waiting", "concurrency");
      this.setState(jobId, "running", null);
    });
    void this.tick(jobId);
  }

  async answer(itemId: string, choice: string, note: string | null, hash: string, review?: ReviewDraft): Promise<void> {
    const item = this.ctx.db.db.prepare("SELECT * FROM human_queue WHERE id = ?").get(itemId) as { job_id: string; kind: string; state: string; subject: string; subject_hash: string; choices: string } | undefined;
    if (!item) throw new Error(`queue item ${itemId} not found`);
    if (item.state !== "open" || item.subject_hash !== hash) throw new Error("the item changed or was resolved");
    if (!(JSON.parse(item.choices) as string[]).includes(choice)) throw new Error(`${choice} is not a choice of this item`);
    const jobId = item.job_id;
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (item.kind === "agent-question") {
        if (!note?.trim()) throw new Error("an answer is required");
        const { nodeRunId } = JSON.parse(item.subject) as QuestionSubject;
        const pending: boolean = this.runs(jobId).some((run) => run.id === nodeRunId && run.state === "waiting" && run.waiting_reason === "human" && run.queue_item_id === itemId);
        if (!pending) throw new Error("the question changed or was resolved");
        const events: NewEvent[] = [
          { jobId, type: "queue.resolved", payload: { itemId, state: "resolved", choice, note } },
          { jobId, type: "node_run.state_changed", payload: { nodeRunId, state: "waiting", waitingReason: "concurrency" } },
        ];
        if (job.state === "waiting") events.push({ jobId, type: "job.state_changed", payload: { state: "running", reason: null } });
        this.ctx.db.append(events);
        this.ctx.changed(jobId);
        return;
      }
      if (item.kind === "round-limit") {
        this.ctx.db.append([{ jobId, type: "queue.resolved", payload: { itemId, state: "resolved", choice, note } }]);
        if (job.state === "waiting") this.setState(jobId, "running", null);
        if (choice === "end") {
          this.setState(jobId, "failed", "round_limit");
          this.ended(jobId);
        }
        return;
      }
      if (item.kind !== "human-node") return;
      const subject = JSON.parse(item.subject) as { nodeRunId: string; node: string; filesHash: string | null };
      const workflow = this.workflow(job);
      const node = this.nodeFor(workflow, subject.node, jobNodes(jobDefinitions(this.ctx.db, jobId), this.ctx.defs.nodes));
      if (!isHumanNode(node)) return;
      const pending: boolean = this.runs(jobId).some((run) => run.id === subject.nodeRunId && run.state === "waiting" && run.queue_item_id === itemId);
      if (!pending) throw new Error("the item changed or was resolved");
      if (node.interface !== "decision" && choice === "approved") {
        const current: string = await filesHash(workdirOf(this.ctx.dir, jobId));
        if (current !== subject.filesHash) {
          this.ctx.db.append([{ jobId, type: "queue.resolved", payload: { itemId, state: "cancelled", choice: null, note: "The reviewed content changed." } }]);
          this.setRun(jobId, subject.nodeRunId, "running", null);
          if (job.state === "waiting" || job.state === "paused") this.setState(jobId, "running", null);
          this.fail(job, subject.nodeRunId, "STALE_REVIEW");
          return;
        }
      }
      const r = humanResult(node, choice, note);
      const artifacts: Artifact[] = [];
      if (node.interface === "code-review") {
        const current = this.latestReviewForTree(jobId, subject.filesHash ?? "");
        const latest = this.latestCodeReview(jobId);
        const base: CodeReviewArtifact = current?.value ?? (latest ? { ...latest.value, riskSnippets: [] } : emptyCodeReview(job.base));
        const draft: ReviewDraft = review ?? { summary: note ?? "", comments: [] };
        const added = humanReview({
          id: ulid(),
          author: { id: "user", name: this.ctx.settings.user.name ?? "You", type: "human" },
          headSha: jobCommit(this.ctx.db, this.ctx.db.events(jobId)) ?? job.base,
          choice,
          draft,
          commentId: () => ulid(),
          createdAt: new Date().toISOString(),
        });
        artifacts.push(this.saveArtifact(jobId, runDirName(subject.nodeRunId), "code_review", JSON.stringify(addReview(base, added)), subject.filesHash));
      } else {
        const output: ArtifactType | undefined = node.outputs[r.outcome];
        if (output && r.userNote) artifacts.push(this.saveArtifact(jobId, runDirName(subject.nodeRunId), output, r.userNote, subject.filesHash));
      }
      this.ctx.db.append([{ jobId, type: "queue.resolved", payload: { itemId, state: "resolved", choice, note } }]);
      this.complete(jobId, subject.nodeRunId, r.outcome, subject.filesHash, subject.filesHash, artifacts);
      if (job.state === "waiting") this.setState(jobId, "running", null);
    });
    void this.tick(jobId);
  }

  async pause(jobId: string): Promise<void> {
    const job = this.job(jobId);
    if (job.state === "waiting") {
      await this.exclusive(jobId, async () => this.setState(jobId, "paused", "user"));
      return;
    }
    if (job.state === "running") {
      this.pauseRequested.add(jobId);
      if (!this.running.has(jobId)) await this.exclusive(jobId, async () => {
        if (this.pauseRequested.delete(jobId) && this.job(jobId).state === "running") this.setState(jobId, "paused", "user");
      });
    }
  }

  async play(jobId: string): Promise<void> {
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (job.state !== "paused") return;
      const open = this.runs(jobId).find((r) => r.state === "waiting" && (r.waiting_reason === "human" || r.waiting_reason === "round_limit"));
      const roundLimit = this.ctx.db.db.prepare("SELECT 1 FROM human_queue WHERE job_id = ? AND kind = 'round-limit' AND state = 'open'").get(jobId);
      if (open) this.setState(jobId, "waiting", open.waiting_reason);
      else if (roundLimit) this.setState(jobId, "waiting", "round_limit");
      else this.setState(jobId, "running", null);
    });
    void this.tick(jobId);
  }

  async stop(jobId: string): Promise<void> {
    this.ctx.releaseMergeSlot?.(jobId);
    this.stopRequested.add(jobId);
    const proc = this.running.get(jobId);
    if (proc) await stopGroup(proc);
    await killJobProcesses(jobId);
    await this.exclusive(jobId, async () => {
      this.stopRequested.delete(jobId);
      const t = this.timers.get(jobId);
      if (t) clearTimeout(t);
      this.timers.delete(jobId);
      const job = this.job(jobId);
      if (isFinal(job.state)) return;
      for (const r of this.runs(jobId)) {
        if (r.state !== "pending" && r.state !== "waiting") continue;
        const question = this.agentQuestion(jobId, r.id);
        await this.interrupt(jobId, r.id, question?.subject.git ?? null, question?.subject.filesHash ?? null);
      }
      const open = this.ctx.db.db.prepare("SELECT id FROM human_queue WHERE job_id = ? AND state = 'open'").all(jobId) as { id: string }[];
      for (const { id } of open) this.ctx.db.append([{ jobId, type: "queue.resolved", payload: { itemId: id, state: "cancelled", choice: null, note: null } }]);
      this.setState(jobId, "stopped", null);
      this.ended(jobId);
    });
  }

  async resume(jobId: string): Promise<void> {
    const initial = this.job(jobId);
    if (initial.restart_pending === 1 && this.hasDelivery(initial)) {
      await this.followPullRequest(jobId).catch((e: unknown) => console.error(`pull request check of job ${jobId}:`, e));
      const current = this.job(jobId);
      if (current.state !== "failed" && current.state !== "stopped") return;
    }
    await this.exclusive(jobId, () => withProjectLocation(this.ctx, async () => {
      const job = this.job(jobId);
      if (job.state !== "failed" && job.state !== "stopped") throw new Error(`job ${jobId} is ${job.state}`);
      if (job.archived) throw new Error(`job ${jobId} is archived`);
      if (job.restart_pending === 1) {
        const pending = this.ctx.db.events(jobId).findLast((event) => event.type === "job.restart_requested");
        if (pending?.type === "job.restart_requested") {
          await this.restartFromStartLocked(job, pending.payload);
          return;
        }
      }
      const wd = workdirOf(this.ctx.dir, jobId);
      const exists: string = await gitWork(this.ctx.dir, [`--git-dir=${repositoryDir(this.ctx.dir, job.repository_id)}`, "worktree", "list", "--porcelain"]);
      if (!exists.includes(`worktree ${wd}\n`)) await recreateWorktree(this.ctx.dir, job.repository_id, jobId);
      await this.copyAttachments(jobId, wd);
      this.setState(jobId, "running", null, "resume");
    }));
    void this.tick(jobId);
  }

  async restart(jobId: string): Promise<void> {
    await this.exclusive(jobId, () => withProjectLocation(this.ctx, async () => {
      const job = this.job(jobId);
      if (!isFinal(job.state)) throw new Error(`job ${jobId} is ${job.state}; only a final job can restart`);
      this.ctx.releaseMergeSlot?.(jobId);
      const { workflow, definitions } = await prepareJob(this.ctx, this.workflow(job).name, this.repository(job));
      const knowledge = this.ctx.project.workflowKnowledge;
      if (knowledge && Object.hasOwn(knowledge, workflow.name)) definitions.knowledgeByStep = knowledge[workflow.name];
      const wd: string = workdirOf(this.ctx.dir, jobId);
      await removeWorktree(this.ctx.dir, job.repository_id, wd);
      await gitWork(this.ctx.dir, [`--git-dir=${repositoryDir(this.ctx.dir, job.repository_id)}`, "update-ref", `refs/heads/${jobBranch(jobId)}`, job.base]);
      await recreateWorktree(this.ctx.dir, job.repository_id, jobId);
      await this.copyAttachments(jobId, wd);
      await this.services.down(jobId);
      const open = this.ctx.db.db.prepare("SELECT id FROM human_queue WHERE job_id = ? AND state = 'open'").all(jobId) as { id: string }[];
      for (const { id } of open) {
        this.ctx.db.append([{ jobId, type: "queue.resolved", payload: { itemId: id, state: "cancelled", choice: null, note: "the job restarted" } }]);
      }
      const db = this.ctx.db.db;
      db.transaction(() => {
        db.prepare("DELETE FROM artifacts WHERE job_id = ? AND type <> 'attachment'").run(jobId);
        db.prepare("DELETE FROM attempts WHERE node_run_id IN (SELECT id FROM node_runs WHERE job_id = ?)").run(jobId);
        db.prepare("DELETE FROM node_runs WHERE job_id = ?").run(jobId);
        db.prepare("DELETE FROM events WHERE job_id = ? AND type <> 'job.created' AND type NOT LIKE 'queue.%'").run(jobId);
      })();
      this.ctx.db.append([{ jobId, type: "job.recreated", payload: { workflow, definitions } }]);
      this.setState(jobId, "running", null, "restart");
    }));
    void this.tick(jobId);
  }

  async recoverAfterRestart(): Promise<void> {
    for (const job of this.jobs()) {
      const runs: NodeRunRow[] = this.runs(job.id);
      const open: NodeRunRow[] = runs.filter((r) => r.state === "running");
      for (const r of open) {
        if (r.pgid !== null) await signalGroup(r.pgid, "KILL");
        const git = r.git_before ? (JSON.parse(r.git_before) as GitRecord) : null;
        const question = this.agentQuestion(job.id, r.id);
        if (question?.answer != null && git) {
          await undoInterrupted(workdirOf(this.ctx.dir, job.id), job.id, git, question.subject.questionTree).then(
            () => this.setRun(job.id, r.id, "waiting", "concurrency"),
            () => this.setRun(job.id, r.id, "interrupted", null),
          );
          continue;
        }
        const before = r.files_hash_before;
        await this.interrupt(job.id, r.id, git, before).catch(() => this.setRun(job.id, r.id, "interrupted", null));
      }
      if ((job.state === "running" || job.state === "waiting") &&
        runs.some((r) => r.state === "waiting" && r.waiting_reason === "node_wait")) {
        this.setState(job.id, "waiting", "node_wait");
        continue;
      }
      if (job.state === "running" || job.state === "waiting") this.setState(job.id, "paused", "quit");
    }
  }

  async archive(jobId: string): Promise<void> {
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (!isFinal(job.state)) throw new Error(`job ${jobId} is ${job.state}`);
      await removeWorktree(this.ctx.dir, job.repository_id, workdirOf(this.ctx.dir, jobId));
      this.ctx.db.append([{ jobId, type: "job.archived", payload: {} }]);
      this.ctx.changed(jobId);
    });
  }

  async remove(jobId: string): Promise<void> {
    await this.exclusive(jobId, async () => {
      const job = this.job(jobId);
      if (!isFinal(job.state)) throw new Error(`job ${jobId} is ${job.state}; stop it first`);
      const live = this.children(jobId).filter((c) => !isFinal(c.state));
      if (live.length > 0) throw new Error(`job ${jobId} has children that are not finished: ${live.map((c) => c.id).join(", ")}`);
      this.ctx.releaseMergeSlot?.(jobId);
      await removeWorktree(this.ctx.dir, job.repository_id, workdirOf(this.ctx.dir, jobId));
      await gitWork(this.ctx.dir, [`--git-dir=${repositoryDir(this.ctx.dir, job.repository_id)}`, "update-ref", "-d", `refs/heads/${jobBranch(jobId)}`]).catch(() => "");
      await this.services.down(jobId);
      const db = this.ctx.db.db;
      db.transaction(() => {
        db.prepare("DELETE FROM attempts WHERE node_run_id IN (SELECT id FROM node_runs WHERE job_id = ?)").run(jobId);
        db.prepare("DELETE FROM node_runs WHERE job_id = ?").run(jobId);
        db.prepare("DELETE FROM human_queue WHERE job_id = ?").run(jobId);
        db.prepare("DELETE FROM events WHERE job_id = ?").run(jobId);
        db.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
      })();
      this.ctx.changed(jobId);
    });
  }

  async kick(): Promise<void> {
    if (this.closing) return;
    for (const job of this.jobs()) await this.retryBaseChange(job.id);
    await this.applyPendingRestarts();
    for (const job of this.jobs()) {
      if (this.closing) return;
      if (job.state === "queued" || (job.state === "waiting" && job.waiting_reason === "concurrency")) {
        await this.exclusive(job.id, async () => {
          const j = this.job(job.id);
          if (j.state === "waiting" && j.waiting_reason === "concurrency") this.setState(job.id, "running", null);
        });
        void this.tick(job.id);
      }
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const procs = [...this.running.values()].filter((p): p is number => p !== null);
    await Promise.all(procs.map((pgid) => stopGroup(pgid)));
    await Promise.all([...this.locks.values()]);
    await this.services.stopAll().catch((e: unknown) => console.error("services:", e));
  }
}
