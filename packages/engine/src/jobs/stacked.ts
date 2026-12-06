import { join } from "node:path";
import { producedOn, PullRequestArtifact, ShaArtifact } from "@pecore/schemas";
import type { Artifact, ForgeAccount, Node, Project, PullRequestState, StoredEvent, Workflow } from "@pecore/schemas";
import { loadForgeDefaults } from "../projects/defaults";
import { forgeEnv } from "../runners/forge-env";
import type { ProjectDb } from "../store/project-db";
import { branchHead, fetchBranch } from "../workdir/repo";

export type JobArtifact = { artifact: Artifact; node: string | null };

export function nodeOfRun(nodeRunId: string): string {
  return nodeRunId.slice(nodeRunId.indexOf("/") + 1, nodeRunId.lastIndexOf("#"));
}

export function jobArtifacts(events: StoredEvent[]): JobArtifact[] {
  const out: JobArtifact[] = [];
  for (const e of events) {
    if (e.type === "job.created") {
      for (const artifact of e.payload.attachments ?? []) out.push({ artifact, node: null });
    }
    if (e.type === "node_run.completed") for (const artifact of e.payload.artifacts) out.push({ artifact, node: nodeOfRun(e.payload.nodeRunId) });
    if (e.type === "job.pull_request_state" && e.payload.artifact) out.push({ artifact: e.payload.artifact, node: nodeOfRun(e.payload.artifact.run) });
  }
  return out;
}

export function latestPullRequest(db: ProjectDb, artifacts: JobArtifact[], node: string): PullRequestArtifact | null {
  const found = artifacts.findLast(({ artifact, node: step }) => step === node && artifact.type === "pull_request");
  return found ? PullRequestArtifact.parse(JSON.parse(db.requireArtifact(found.artifact).toString("utf8"))) : null;
}

export function latestPullRequestState(events: StoredEvent[]): PullRequestState | null {
  const found = events.findLast((event) => event.type === "job.pull_request_state");
  if (found?.type !== "job.pull_request_state") return null;
  return {
    url: found.payload.url, state: found.payload.state, draft: found.payload.draft,
    mergeable: found.payload.mergeable, review: found.payload.review, base: found.payload.base,
    comments: found.payload.comments, checkedAt: found.payload.checkedAt,
  };
}

export function restartFeedback(events: StoredEvent[]): { reason: "changes_requested" | "conflict"; feedback: string } | null {
  const found = events.findLast((event) => event.type === "job.restarted");
  return found?.type === "job.restarted" ? found.payload : null;
}

export function jobCommit(db: ProjectDb, events: StoredEvent[]): string | null {
  const commit = jobArtifacts(events).findLast(({ artifact }) => artifact.type === "sha");
  return commit ? db.requireArtifact(commit.artifact).toString("utf8") : null;
}

export function unblockCommit(db: ProjectDb, events: StoredEvent[], workflow: Workflow, nodes: Map<string, Node>): string | null {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (event.type !== "node_run.completed" || event.payload.outcome !== "success") continue;
    const step = workflow.nodes[nodeOfRun(event.payload.nodeRunId)];
    if (!step?.unblockChildJobs) continue;
    const node = nodes.get(step.use);
    if (!node || !producedOn(node, "success").includes("sha")) continue;
    const artifact = event.payload.artifacts.find(({ type }) => type === "sha");
    if (!artifact) continue;
    const sha: string = db.requireArtifact(artifact).toString("utf8").trim();
    if (ShaArtifact.safeParse(sha).success) return sha;
  }
  return null;
}

export async function fetchBase(
  ctx: { dir: string; project: Project; templates: string; forgeAccount(id: string): ForgeAccount | undefined },
  branch: string,
): Promise<string> {
  const repoGit = join(ctx.dir, "repo.git");
  if (ctx.project.repo !== null) {
    const account = ctx.forgeAccount(ctx.project.repo.account);
    if (!account) throw new Error(`forge account ${ctx.project.repo.account} not found`);
    const defaults = await loadForgeDefaults(ctx.templates, account.forge);
    await fetchBranch(repoGit, branch, defaults.credentialHelper, await forgeEnv(account));
  } else if (ctx.project.folder !== null) {
    await fetchBranch(repoGit, branch, null, {}).catch(() => undefined);
  }
  const head = await branchHead(repoGit, branch);
  if (!head) throw new Error(`branch ${branch} not found`);
  return head;
}
