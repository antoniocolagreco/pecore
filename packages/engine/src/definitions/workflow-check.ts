import { Ajv } from "ajv";
import { hasCommandAccount, nodeOutcomes, producedOn, producedTypes, workflowStart, templateTitle } from "@pecore/schemas";
import type { ArtifactType, Node, Workflow } from "@pecore/schemas";
import { paramsWithDefaults } from "../runners/placeholders";

export type WorkflowIssue = { path: string; message: string };

function stepTitle(workflow: Workflow, id: string): string {
  return id === workflowStart ? "Start" : templateTitle(workflow.nodes[id]?.use ?? id);
}

function outcomeTitle(name: string): string {
  return templateTitle(name.replaceAll("_", "-"));
}

const paramsValidator: Ajv = new Ajv({ allErrors: true, strict: false });

export function workflowParameterIssues(workflow: Workflow, nodes: Map<string, Node>): WorkflowIssue[] {
  return Object.entries(workflow.nodes).flatMap(([id, step]): WorkflowIssue[] => {
    const node: Node | undefined = nodes.get(step.use);
    if (!node) return [];
    const path: string = `nodes.${id}.params`;
    const title: string = stepTitle(workflow, id);
    try {
      const validate = paramsValidator.compile(node.params);
      return validate(paramsWithDefaults(node.params, step.params)) ? [] : (validate.errors ?? []).map((error) => {
        const missing: unknown = error.keyword === "required" ? error.params.missingProperty : undefined;
        const field: string = templateTitle((error.instancePath.split("/").at(-1) ?? "").replaceAll("_", "-"));
        const message: string = typeof missing === "string"
          ? `${title} needs a value for ${templateTitle(missing.replaceAll("_", "-"))}.`
          : field && error.message ? `The ${field} value for ${title} ${error.message}.` : `Check the input settings for ${title}.`;
        return { path, message };
      });
    } catch {
      return [{ path, message: `The input settings for ${title} are invalid. Check its node template.` }];
    }
  });
}

export { nodeOutcomes, producedOn, producedTypes } from "@pecore/schemas";

export function availableOutputs(workflow: Workflow, byId: Map<string, Node>): Map<string, Set<string>> {
  const ids = Object.keys(workflow.nodes);
  const pair = (id: string, type: ArtifactType): string => `${id}:${type}`;
  const all = new Set<string>(ids.flatMap((id) => {
    const node = byId.get(id);
    return node ? producedTypes(node).map((type) => pair(id, type)) : [];
  }));
  const incoming = new Map<string, { from: string; on: string }[]>(ids.map((id) => [id, []]));
  for (const e of workflow.edges) incoming.get(e.to)?.push({ from: e.from, on: e.on });
  const entry = new Map<string, Set<string>>();
  if (workflow.start !== undefined) entry.set(workflow.start, new Set());
  const avail = new Map<string, Set<string>>(ids.map((id) => [id, entry.has(id) && incoming.get(id)!.length === 0 ? new Set(entry.get(id)) : new Set(all)]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of ids) {
      const sources: Set<string>[] = [];
      if (entry.has(id)) sources.push(new Set(entry.get(id)));
      for (const { from, on } of incoming.get(id)!) {
        const node = byId.get(from);
        sources.push(new Set([...avail.get(from)!, ...(node ? producedOn(node, on).map((type) => pair(from, type)) : [])]));
      }
      if (sources.length === 0) continue;
      const next = new Set([...sources[0]!].filter((t) => sources.every((s) => s.has(t))));
      const cur = avail.get(id)!;
      if (next.size !== cur.size || [...next].some((t) => !cur.has(t))) {
        avail.set(id, next);
        changed = true;
      }
    }
  }
  return avail;
}

function readIssues(workflow: Workflow, resolved: Map<string, Node>, live: Set<string>): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const avail = availableOutputs(workflow, resolved);
  for (const [id, node] of resolved) {
    if (!live.has(id)) continue;
    const reads: string[] = workflow.nodes[id]!.reads;
    const title: string = stepTitle(workflow, id);
    const path: string = `nodes.${id}.reads`;
    for (const read of reads) {
      const source: Node | undefined = resolved.get(read);
      if (source && producedTypes(source).length === 0) issues.push({ path, message: `${stepTitle(workflow, read)} produces no output for ${title} to read. Remove it from Reads from.` });
    }
    if (!("inputs" in node)) continue;
    for (const type of [...node.inputs, ...node.optionalInputs]) {
      const providers: string[] = reads.filter((read) => {
        const source: Node | undefined = resolved.get(read);
        return source !== undefined && producedTypes(source).includes(type);
      });
      if (providers.length > 1) issues.push({ path, message: `${providers.map((step) => stepTitle(workflow, step)).join(" and ")} produce the same input for ${title} (${type}). Select one source in Reads from.` });
      if (!node.inputs.includes(type)) continue;
      if (providers.length === 0) issues.push({ path, message: `${title} needs a ${type} input. Select a step that produces it in Reads from.` });
      if (providers.length !== 1) continue;
      const provider: string = providers[0]!;
      const output: string = `${provider}:${type}`;
      if (avail.get(id)!.has(output)) continue;
      const source: string = stepTitle(workflow, provider);
      issues.push({ path, message: `${title} needs the ${type} from ${source}. A path reaches ${title} without that output. Route it through an outcome of ${source} that produces the ${type}.` });
    }
  }
  return issues;
}

export function reachable(workflow: Workflow): Set<string> {
  const seen = new Set<string>();
  const stack = [workflow.start].filter((x): x is string => x !== undefined);
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of workflow.edges) if (e.from === id) stack.push(e.to);
  }
  return seen;
}

export function remoteIssues(workflow: Workflow, nodes: Map<string, Node>): WorkflowIssue[] {
  return Object.entries(workflow.nodes).flatMap(([id, r]) => {
    const node = nodes.get(r.use);
    const needsRemote: boolean = node?.name === "delivery" || (hasCommandAccount(node) && node.account === "project.account");
    return needsRemote
      ? [{ path: `nodes.${id}.use`, message: `${stepTitle(workflow, id)} needs a remote repository. Add one in Project Settings or remove this step.` }]
      : [];
  });
}

export function checkWorkflow(workflow: Workflow, nodes: Map<string, Node>, remote: boolean): WorkflowIssue[] {
  const issues: WorkflowIssue[] = remote ? [] : remoteIssues(workflow, nodes);
  const resolved = new Map<string, Node>();
  for (const [id, r] of Object.entries(workflow.nodes)) {
    const node = nodes.get(r.use);
    if (!node) {
      issues.push({ path: `nodes.${id}.use`, message: `The ${stepTitle(workflow, id)} node template is missing. Choose another node.` });
      continue;
    }
    resolved.set(id, node);
    if (r.params && hasCommandAccount(node)) issues.push({ path: `nodes.${id}.params`, message: "Workflows cannot change parameters for Commands with an account." });
    const agentOnly: string = `Choose an Agent node to use agent settings. ${stepTitle(workflow, id)} is a different kind of node.`;
    if (r.agent && node.kind !== "agent") issues.push({ path: `nodes.${id}.agent`, message: agentOnly });
    if (r.agentId !== undefined && node.kind !== "agent") issues.push({ path: `nodes.${id}.agentId`, message: agentOnly });
    if (r.agentSession !== undefined && node.kind !== "agent") issues.push({ path: `nodes.${id}.agentSession`, message: agentOnly });
    if (r.unblockChildJobs && !producedOn(node, "success").includes("sha")) {
      issues.push({ path: `nodes.${id}.unblockChildJobs`, message: `${stepTitle(workflow, id)} does not produce a SHA on success. Choose a step that does.` });
    }
    for (const p of r.agent?.providerNot ?? []) {
      const target = workflow.nodes[p];
      const tn = target && nodes.get(target.use);
      if (tn && tn.kind !== "agent") issues.push({ path: `nodes.${id}.agent.providerNot`, message: `Choose an Agent node instead of ${stepTitle(workflow, p)} for the provider restriction on ${stepTitle(workflow, id)}.` });
    }
  }
  if (resolved.size !== Object.keys(workflow.nodes).length) return issues;
  const edgeKeys = new Set(workflow.edges.map((e) => `${e.from}:${e.on}`));
  const endKeys = new Set((workflow.ends ?? []).map((e) => `${e.from}:${e.on}`));
  for (const [i, e] of workflow.edges.entries()) {
    const outcomes = nodeOutcomes(resolved.get(e.from)!);
    if (!outcomes.includes(e.on)) issues.push({ path: `edges.${i}.on`, message: `${stepTitle(workflow, e.from)} has no ${outcomeTitle(e.on)} outcome. Choose another outcome for this connection.` });
  }
  const live = reachable(workflow);
  for (const id of Object.keys(workflow.nodes)) if (!live.has(id)) issues.push({ path: `nodes.${id}`, message: `Connect ${stepTitle(workflow, id)} to the flow from Start.` });
  const canEnd = new Set<string>();
  for (const [index, end] of (workflow.ends ?? []).entries()) {
    const node = resolved.get(end.from)!;
    if (nodeOutcomes(node).includes(end.on)) canEnd.add(end.from);
    else issues.push({ path: `ends.${index}.on`, message: `${stepTitle(workflow, end.from)} has no ${outcomeTitle(end.on)} outcome. Choose another outcome for this connection to End.` });
    if (end.result === "succeeded" && node.failOutcomes.includes(end.on)) {
      issues.push({ path: `ends.${index}.result`, message: `${stepTitle(workflow, end.from)} reports ${outcomeTitle(end.on)} as a failure. Choose another result for this connection to End.` });
    }
  }
  for (let changed: boolean = true; changed;) {
    changed = false;
    for (const edge of workflow.edges) {
      if (canEnd.has(edge.to) && !canEnd.has(edge.from)) {
        canEnd.add(edge.from);
        changed = true;
      }
    }
  }
  for (const id of live) {
    const outcomes: string[] = nodeOutcomes(resolved.get(id)!);
    const missing: string[] = outcomes.filter((outcome) => {
      const key: string = `${id}:${outcome}`;
      return !edgeKeys.has(key) && !endKeys.has(key);
    });
    if (missing.length) issues.push({ path: `nodes.${id}`, message: `Connect the remaining outcomes of ${stepTitle(workflow, id)} to another step or End (${missing.map(outcomeTitle).join(", ")}).` });
    if (!canEnd.has(id)) issues.push({ path: `nodes.${id}`, message: `Add a path from ${stepTitle(workflow, id)} to End.` });
  }
  issues.push(...readIssues(workflow, resolved, live));
  return issues;
}

export function hasUnblockStep(workflow: Workflow, nodes: Map<string, Node>): boolean {
  return Object.values(workflow.nodes).some((r) => {
    if (!r.unblockChildJobs) return false;
    const n = nodes.get(r.use);
    return n !== undefined && producedOn(n, "success").includes("sha");
  });
}
