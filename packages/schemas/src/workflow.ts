import { z } from "zod";
import { assistantAgentId } from "./agent";
import { DefinitionName, DefinitionTitle, JsonSchemaObject, Name, Outcome, TierName } from "./common";
import { AgentSession } from "./node";
import { templateTitle } from "./template-title";

const NodeId = z.string().regex(/^[a-z][a-z0-9-]*$/);
export const workflowStart = "@start";

const WorkflowStep = z
  .object({
    use: Name,
    params: JsonSchemaObject.optional(),
    agent: z
      .object({
        tier: TierName.optional(),
        profiles: z.array(z.string()).min(1).optional(),
        providerNot: z.array(NodeId).optional(),
      })
      .strict()
      .optional(),
    reads: z.array(NodeId).default([]),
    agentId: Name.refine((id) => id !== assistantAgentId, "Choose an agent other than Assistant").optional(),
    agentSession: AgentSession.optional(),
    unblockChildJobs: z.boolean().optional(),
  })
  .strict();
export const WorkflowNode = WorkflowStep;
export type WorkflowNode = z.infer<typeof WorkflowNode>;

export const Edge = z
  .object({
    from: NodeId,
    on: Outcome,
    to: NodeId,
    maxRounds: z.number().int().positive().optional(),
  })
  .strict();
export type Edge = z.infer<typeof Edge>;

export const WorkflowEndResult = z.enum(["succeeded", "failed", "not_delivered"]);
export type WorkflowEndResult = z.infer<typeof WorkflowEndResult>;

export const WorkflowEnd = z.object({
  from: NodeId,
  on: Outcome,
  result: WorkflowEndResult,
}).strict();
export type WorkflowEnd = z.infer<typeof WorkflowEnd>;

const WorkflowDefinition = z
  .object({
    name: DefinitionName,
    title: DefinitionTitle.optional(),
    description: z.string().min(1),
    icon: Name.optional(),
    start: NodeId.optional(),
    ends: z.array(WorkflowEnd).optional(),
    layout: z.record(z.union([NodeId, z.literal(workflowStart), z.literal("@end")]), z.object({ x: z.number(), y: z.number() }).strict()).optional(),
    nodes: z.record(NodeId, WorkflowNode).default({}),
    edges: z.array(Edge).default([]),
  })
  .strict()
  .superRefine((r, ctx) => {
    const ids = new Set(Object.keys(r.nodes));
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const title = (id: string): string => id === workflowStart ? "Start" : templateTitle(r.nodes[id]?.use ?? id);
    const outcome = (name: string): string => templateTitle(name.replaceAll("_", "-"));
    if (ids.size === 0) {
      if (r.start !== undefined) issue(["start"], "Connect Start directly to End when the workflow has no steps.");
      if (r.edges.length > 0) issue(["edges"], "Remove the connections to steps that are no longer in the workflow.");
      if (r.ends?.length) issue(["ends"], "A workflow with no steps goes directly from Start to End.");
      return;
    }
    if (r.start === undefined) issue(["start"], "Connect Start to the first step.");
    else if (!ids.has(r.start)) issue(["start"], `Start points to ${title(r.start)}, which is missing. Connect Start to an existing step.`);
    if (r.ends === undefined || r.ends.length === 0) issue(["ends"], "Connect at least one outcome to End.");
    const seen = new Set<string>();
    for (const [i, e] of r.edges.entries()) {
      if (!ids.has(e.from)) issue(["edges", i, "from"], `A connection starts at ${title(e.from)}, which is missing. Remove or replace that connection.`);
      if (!ids.has(e.to)) issue(["edges", i, "to"], `${title(e.from)} connects to ${title(e.to)}, which is missing. Choose another destination.`);
      const key = `${e.from}:${e.on}`;
      if (seen.has(key)) issue(["edges", i], `${title(e.from)} has two connections for ${outcome(e.on)}. Keep only one.`);
      seen.add(key);
    }
    for (const [i, end] of (r.ends ?? []).entries()) {
      if (!ids.has(end.from)) issue(["ends", i, "from"], `A connection to End comes from ${title(end.from)}, which is missing. Remove or replace that connection.`);
      const key: string = `${end.from}:${end.on}`;
      if (seen.has(key)) issue(["ends", i], `${title(end.from)} already has a connection for ${outcome(end.on)}. Keep only one.`);
      seen.add(key);
    }
    for (const [id, n] of Object.entries(r.nodes)) {
      for (const [i, read] of n.reads.entries()) if (!ids.has(read)) issue(["nodes", id, "reads", i], `${title(id)} reads from ${title(read)}, which is missing. Choose an existing step in Reads from.`);
      if (new Set(n.reads).size !== n.reads.length) issue(["nodes", id, "reads"], `${title(id)} reads the same step twice. Select it once in Reads from.`);
      for (const [i, p] of (n.agent?.providerNot ?? []).entries()) if (!ids.has(p)) issue(["nodes", id, "agent", "providerNot", i], `The provider restriction on ${title(id)} refers to ${title(p)}, which is missing. Choose an existing Agent step.`);
      if (n.agent && n.agent.tier !== undefined && n.agent.profiles !== undefined) issue(["nodes", id, "agent"], `Choose a tier or specific profiles for ${title(id)}.`);
    }
  });
export const Workflow = WorkflowDefinition;
export type Workflow = z.infer<typeof Workflow>;
export type WorkflowInput = z.input<typeof WorkflowDefinition>;
