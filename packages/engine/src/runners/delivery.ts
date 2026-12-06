import { join } from "node:path";
import { PullRequestArtifact } from "@pecore/schemas";
import type { ArtifactType, FailureReason, ForgeAccount, OutputRule, Recipe } from "@pecore/schemas";
import { loadNodeFile } from "../definitions/load";
import type { CommandInput, CommandRun } from "./command";
import { runCommandNode } from "./command";
import type { ForgeDefaults } from "../projects/defaults";
import { loadForgeDefaults } from "../projects/defaults";

export function deliveryStepId(recipe: Recipe): string | null {
  return Object.entries(recipe.nodes).find(([, step]) => step.use === "delivery")?.[0] ?? null;
}

export type DeliveryOutcome =
  | { kind: "success"; pullRequest: PullRequestArtifact; log: string }
  | { kind: "needs_rework"; feedback: string; log: string }
  | { kind: "pending"; log: string }
  | { kind: "waiting"; reason: "network" | "auth"; log: string }
  | { kind: "failed"; reason: FailureReason; log: string };

export type DeliveryRun = Pick<CommandRun, "workdir" | "context" | "params" | "inputs" | "onStart" | "stopping" | "effect"> & {
  templates: string;
  account: ForgeAccount;
  updateBranches: "rebase" | "merge";
  deadline?: number | undefined;
  extraEnv: Record<string, string>;
};

export async function deliveryForge(templates: string, account: ForgeAccount): Promise<ForgeDefaults> {
  return loadForgeDefaults(templates, account.forge);
}

export async function runDeliveryStep(c: DeliveryRun): Promise<DeliveryOutcome> {
  const forge: ForgeDefaults = await deliveryForge(c.templates, c.account);
  const dir: string = join(c.templates, "forges", "nodes");
  const { value: node, errors } = await loadNodeFile(join(dir, `${forge.delivery}.json`));
  if (!node || node.kind !== "command" || !node.script) {
    throw new Error(errors.map(({ message }) => message).join("; ") || "Delivery has no forge implementation.");
  }
  const outputs = (outcome: string): [ArtifactType, OutputRule][] => {
    if (outcome === "success") return [["pull_request", { file: ".pecore/delivery-pull-request.json" }]];
    if (outcome === "needs_rework") return [["feedback", { file: ".pecore/delivery-feedback.txt" }]];
    return [];
  };
  const result = await runCommandNode({
    node: { ...node, timeoutSec: c.deadline === undefined ? node.timeoutSec : Math.max(1, Math.ceil((c.deadline - Date.now()) / 1000)) },
    outputs,
    nodeDir: dir,
    params: c.params,
    workdir: c.workdir,
    context: c.context,
    inputs: c.inputs,
    remote: true,
    isolated: false,
    ...(c.deadline === undefined ? {} : { waitDeadline: c.deadline }),
    extraEnv: { ...c.extraEnv, PECORE_PROJECT_UPDATE_BRANCHES: c.updateBranches },
    onStart: c.onStart,
    stopping: c.stopping,
    ...(c.effect ? { effect: c.effect } : {}),
  });
  if (result.kind === "completed") {
    if (result.outcome === "pending") return { kind: "pending", log: result.log };
    if (result.outcome === "success") {
      const output = result.outputs.find(({ type }) => type === "pull_request");
      if (!output) return { kind: "failed", reason: "HARNESS_ERROR", log: result.log + "Delivery produced no pull request.\n" };
      return { kind: "success", pullRequest: PullRequestArtifact.parse(JSON.parse(output.content)), log: result.log };
    }
    if (result.outcome === "needs_rework") {
      const output = result.outputs.find(({ type }) => type === "feedback");
      return { kind: "needs_rework", feedback: output?.content.trim() || "Delivery needs another round.", log: result.log };
    }
    return { kind: "failed", reason: "HARNESS_ERROR", log: result.log + `Delivery ended with ${result.outcome}.\n` };
  }
  if (result.kind === "waiting") return { kind: "waiting", reason: result.reason, log: result.log };
  return { kind: "failed", reason: result.reason, log: result.log };
}

export function deliveryInputs(draft: PullRequestArtifact): CommandInput[] {
  return [{ type: "pull_request", content: JSON.stringify(draft) }];
}
