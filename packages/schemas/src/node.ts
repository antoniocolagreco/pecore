import { z } from "zod";
import { ArtifactType, NodeOutputType } from "./artifacts";
import { Argv, DefinitionName, JsonSchemaObject, Name, Outcome, TierName } from "./common";

const jobPlaceholders = ["job.id", "job.title", "job.branch", "job.base", "job.oldBase", "job.target", "job.commit"];
const projectPlaceholders = ["project.repoDir", "project.repo.url", "project.repo.owner", "project.repo.name"];
const fixedPlaceholders = new Set([...jobPlaceholders, ...projectPlaceholders, "ticket.id", "workdir"]);

const placeholderToken = /\{([A-Za-z][A-Za-z0-9_.-]*)\}/g;

export function unknownPlaceholders(text: string): string[] {
  const bad: string[] = [];
  for (const m of text.matchAll(placeholderToken)) {
    const name = m[1] as string;
    if (fixedPlaceholders.has(name)) continue;
    if (/^params\.[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    bad.push(`{${name}}`);
  }
  return bad;
}

export function placeholderEnvName(placeholder: string): string {
  return "PECORE_" + placeholder.replace(/[.-]/g, "_").toUpperCase();
}

const ScriptRef = z.object({ script: z.string().regex(/^[A-Za-z0-9._-]+\.sh$/) }).strict();
const CommandOrScript = z.union([Argv, ScriptRef]);

const JsonRule = z
  .object({
    stdoutJson: z.string(),
    done: z.array(z.unknown()).min(1),
    notDone: z.array(z.unknown()).default([]),
  })
  .strict();

export const OutcomeRule = z.union([
  z.object({ exitCode: z.union([z.number().int(), z.literal("other")]), outcome: Outcome }).strict(),
  z.object({ stdoutJson: z.string(), value: z.unknown(), outcome: Outcome }).strict(),
  z.object({ stdoutJson: z.string(), other: z.literal(true), outcome: Outcome }).strict(),
]);
export type OutcomeRule = z.infer<typeof OutcomeRule>;

export const OutputRule = z.union([
  z.object({ file: z.string() }).strict(),
  z.object({ stdoutJson: z.string() }).strict(),
  z.object({ stdoutLastLine: z.string() }).strict(),
]);
export type OutputRule = z.infer<typeof OutputRule>;

export function isNodeKindTag(tag: string): boolean {
  return /^(agent|human|command|run command|shell|script)$/i.test(tag.trim());
}

const Base = {
  name: DefinitionName,
  description: z.string().min(1, "Enter a description."),
  icon: Name.optional(),
  tags: z.array(z.string().trim().min(1, "Enter a tag or clear the field.")).default([]).transform((tags) => tags.filter((tag) => !isNodeKindTag(tag))),
  params: JsonSchemaObject.default({}),
};

const Runnable = {
  outcomes: z.array(Outcome).min(1),
  outputs: z.record(Outcome, NodeOutputType).default({}),
  failOutcomes: z.array(Outcome).default([]),
  scratchPaths: z.array(z.string()).default([]),
  retry: z.number().int().nonnegative().default(1),
};

const Timeout = z.number("Enter a number of seconds.").int("Use whole seconds.").positive("Enter a number of seconds.");

export const minimumWaitIntervalSec = { command: 30, agent: 600 } as const;

function waitSetting(kind: keyof typeof minimumWaitIntervalSec) {
  const minimum: number = minimumWaitIntervalSec[kind];
  const minimumMessage: string = `The minimum check interval is ${minimum} seconds.`;
  return z.strictObject({
    intervalSec: z.number("Enter a check interval in seconds.").int(`Use whole seconds. ${minimumMessage}`).min(minimum, minimumMessage),
    timeoutSec: Timeout,
  }).optional();
}

export const FilesAccess = z.enum(["none", "read", "write"]);
export type FilesAccess = z.infer<typeof FilesAccess>;
export const commandFilesAccessNote = "For security, a node cannot use an account while it reads or changes files, because those files can contain malicious code.";

export const CommandNode = z
  .object({
    ...Base,
    ...Runnable,
    timeoutSec: Timeout,
    filesAccess: FilesAccess,
    kind: z.literal("command"),
    wait: waitSetting("command"),
    inputs: z.array(ArtifactType).default([]),
    optionalInputs: z.array(ArtifactType).default([]),
    script: z.string().trim().default(""),
    account: z.string().trim().min(1, "Choose a Git hosting account.").optional(),
    readOnly: z.literal(true).optional(),
    probe: CommandOrScript.optional(),
    probeRules: JsonRule.optional(),
    mergedCheck: CommandOrScript.optional(),
    mergedCheckRules: JsonRule.optional(),
    outcomeRules: z.array(OutcomeRule).min(1),
    outputRules: z.record(Outcome, OutputRule).default({}),
  })
  .strict();

export const AgentSession = z.enum(["job", "node", "new"]);
export type AgentSession = z.infer<typeof AgentSession>;

export function legacyAgentSession(value: unknown): AgentSession | undefined {
  if (value === "shared") return "job";
  if (value === "isolated") return "new";
  return undefined;
}

export const TrackerAccess = z.enum(["read", "read-write"]);
export const AgentTracker = z.strictObject({
  access: TrackerAccess,
  account: z.string().trim().min(1, "Choose a tracker account."),
});
export type AgentTracker = z.infer<typeof AgentTracker>;

export const AgentNode = z
  .object({
    ...Base,
    ...Runnable,
    timeoutSec: Timeout,
    changesFiles: z.boolean(),
    kind: z.literal("agent"),
    wait: waitSetting("agent"),
    prompt: z.string().regex(/^[A-Za-z0-9._-]+\.md$/),
    agent: z
      .object({
        tier: TierName.optional(),
        profiles: z.array(z.string()).min(1).optional(),
        providerNot: z.array(z.string()).default([]),
      })
      .strict(),
    knowledge: z.array(z.string()).default([]),
    agentSession: AgentSession.default("job"),
    tracker: AgentTracker.optional(),
  })
  .strict();

export const HumanInterface = z.enum(["decision", "code-review", "report-review"]);
export type HumanInterface = z.infer<typeof HumanInterface>;

export const humanInterfaces: Readonly<Record<HumanInterface, { readonly label: string; readonly description: string; readonly outcomes: readonly string[] | null }>> = {
  decision: { label: "Decision", description: "Asks a question in Notifications and follows the answer you choose.", outcomes: null },
  "code-review": { label: "Code review", description: "Shows the job's code changes, with the analysis and reviews of the nodes it reads, and asks you to approve, request changes or reject.", outcomes: ["approved", "changes_requested", "rejected"] },
  "report-review": { label: "Report review", description: "Pauses the job and shows you a document from an earlier step, such as a spec or a test report. You approve it, ask for changes with a note, or reject it.", outcomes: ["approved", "changes_requested", "rejected"] },
};

export const HumanNode = z.strictObject({ ...Base, ...Runnable, kind: z.literal("human"), interface: HumanInterface });
export type HumanNode = z.infer<typeof HumanNode>;

export const TrackerProvider = z.enum(["github", "gitlab", "jira", "linear"]);
export type TrackerProvider = z.infer<typeof TrackerProvider>;

export type ForgeOperation = "open-pr" | "create-repo";

export function isForgeOperation(name: string): name is ForgeOperation {
  return name === "open-pr" || name === "create-repo";
}

export type AccountCommand = CommandNode & { account: string };

export function hasCommandAccount(node: Node | null | undefined): node is AccountCommand {
  return node?.kind === "command" && node.account !== undefined;
}

export function commandAccountFilesConflict(node: Pick<CommandNode, "account" | "filesAccess">, protectedMode: boolean): boolean {
  return protectedMode && node.account !== undefined && node.filesAccess !== "none";
}

export function argvShellScript(argv: readonly string[]): string {
  return "exec " + argv.map((arg) => "'" + arg.replaceAll("'", "'\\''").replace(placeholderToken, (whole: string, key: string) =>
    unknownPlaceholders(whole).length ? whole : "'\"${" + placeholderEnvName(key) + "}\"'",
  ) + "'").join(" ");
}

export function upgradeLegacyNode(value: unknown, sidecars: Readonly<Record<string, string>>): unknown {
  if (!value || typeof value !== "object" || !("kind" in value)) return value;
  if (value.kind === "repository") {
    const node: Record<string, unknown> = { ...value };
    delete node.changesFiles;
    return { timeoutSec: 120, ...node, kind: "command", filesAccess: "none" };
  }
  if (value.kind !== "command") return value;
  const node: Record<string, unknown> = { ...value };
  if (node.runsAs !== undefined && node.runsAs !== "project-user" && node.runsAs !== "engine") return value;
  if (node.filesAccess === undefined && typeof node.changesFiles === "boolean") node.filesAccess = node.changesFiles ? "write" : "read";
  delete node.changesFiles;
  if (node.runsAs === "engine") {
    const account: unknown = Array.isArray(node.credentials) ? node.credentials[0] : undefined;
    node.account = account ?? "project.account";
    node.filesAccess = "none";
    node.script = typeof node.script === "string" ? sidecars[node.script]
      : Array.isArray(node.command) && node.command.length > 0 && node.command.every((arg) => typeof arg === "string") ? argvShellScript(node.command) : undefined;
    delete node.command;
  } else {
    if (node.account === undefined) {
      for (const key of ["probe", "probeRules", "mergedCheck", "mergedCheckRules"]) delete node[key];
    }
    if (Array.isArray(node.command) && node.command.length > 0 && node.command.every((arg) => typeof arg === "string")) {
      node.script = argvShellScript(node.command as string[]);
    } else if (typeof node.script === "string" && /^[A-Za-z0-9._-]+\.sh$/.test(node.script) && Object.hasOwn(sidecars, node.script)) {
      node.script = sidecars[node.script];
    }
    delete node.command;
    delete node.cleanCheckout;
  }
  delete node.runsAs;
  delete node.credentials;
  return node;
}

type Issue = { path: (string | number)[]; message: string };

function checkNode(node: z.infer<typeof NodeShape>): Issue[] {
  const issues: Issue[] = [];
  const wait = "wait" in node ? node.wait : undefined;
  if (node.kind === "command") {
    if (!node.script && !(node.account && isForgeOperation(node.name))) {
      issues.push({ path: ["script"], message: "Enter a command script." });
    }
    if (!node.account) {
      for (const key of ["readOnly", "probe", "probeRules", "mergedCheck", "mergedCheckRules"] as const) {
        if (node[key] !== undefined) issues.push({ path: [key], message: "Choose a Git hosting account to use this setting." });
      }
    }
  }
  for (const [i, o] of node.failOutcomes.entries()) {
    if (wait && o === "pending") issues.push({ path: ["failOutcomes", i], message: "Pending schedules another check." });
    else if (!node.outcomes.includes(o) && !(wait && o === "timeout")) issues.push({ path: ["failOutcomes", i], message: `${o} is not in outcomes` });
  }
  for (const [i, outcome] of node.outcomes.entries()) {
    if (wait && outcome === "timeout") issues.push({ path: ["outcomes", i], message: "Timeout is set by the engine at the deadline." });
  }
  if (new Set(node.outcomes).size !== node.outcomes.length) issues.push({ path: ["outcomes"], message: "duplicate outcome" });
  for (const outcome of Object.keys(node.outputs)) {
    if (wait && (outcome === "pending" || outcome === "timeout")) issues.push({ path: ["outputs", outcome], message: "Wait outcomes do not produce artifacts." });
    else if (!node.outcomes.includes(outcome)) issues.push({ path: ["outputs", outcome], message: `${outcome} is not in outcomes` });
  }
  if (node.kind !== "agent" && node.kind !== "human") {
    for (const [i, r] of node.outcomeRules.entries()) {
      if (!node.outcomes.includes(r.outcome) && !(wait && r.outcome === "pending")) issues.push({ path: ["outcomeRules", i, "outcome"], message: `${r.outcome} is not in outcomes` });
    }
    for (const outcome of Object.keys(node.outputRules)) {
      if (node.outputs[outcome] === undefined) issues.push({ path: ["outputRules", outcome], message: `${outcome} has no output` });
    }
    for (const outcome of Object.keys(node.outputs)) {
      if (node.outputRules[outcome] === undefined) issues.push({ path: ["outputs", outcome], message: `${outcome} needs an output rule` });
    }
    for (const [i, type] of node.optionalInputs.entries()) {
      if (node.inputs.includes(type)) issues.push({ path: ["optionalInputs", i], message: `${type} is already a required input` });
    }
  }
  if (node.kind === "agent" && (node.agent.tier === undefined) === (node.agent.profiles === undefined)) {
    issues.push({ path: ["agent"], message: "exactly one of tier and profiles" });
  }
  if (node.kind === "human") {
    for (const [outcome, type] of Object.entries(node.outputs)) {
      if (type !== "feedback" && !(node.interface === "code-review" && type === "code_review")) issues.push({ path: ["outputs", outcome], message: "Choose feedback or a code review for human input." });
    }
    const outcomes: readonly string[] | null = humanInterfaces[node.interface].outcomes;
    const legacyReview: boolean = node.outcomes.length === 3 && ["approve", "changes", "reject"].every((outcome) => node.outcomes.includes(outcome));
    if (outcomes && !legacyReview && (node.outcomes.length !== outcomes.length || !outcomes.every((outcome) => node.outcomes.includes(outcome)))) {
      issues.push({ path: ["outcomes"], message: `${humanInterfaces[node.interface].label} needs ${outcomes.join(", ")}` });
    }
  }
  return issues;
}

const NodeShape = z.discriminatedUnion("kind", [CommandNode, AgentNode, HumanNode], {
  error: "Choose Agent, Command or Human.",
});
const NodeDefinition = NodeShape.superRefine((node, ctx) => {
  for (const issue of checkNode(node)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
});
export const Node = z.preprocess((input: z.input<typeof NodeDefinition> & { resume?: unknown; agentContext?: unknown; cleanCheckout?: unknown; command?: unknown }) => {
  if (!input || typeof input !== "object") return input;
  if (input.kind === "command") {
    const current: Record<string, unknown> = { ...input };
    let changed: boolean = false;
    if (Object.hasOwn(current, "cleanCheckout")) {
      delete current.cleanCheckout;
      changed = true;
    }
    if (Array.isArray(current.command) && current.command.length > 0 && current.command.every((arg) => typeof arg === "string")) {
      current.script = argvShellScript(current.command as string[]);
      delete current.command;
      changed = true;
    }
    if (changed) return current;
  }
  if (input.kind !== "agent") return input;
  const session: AgentSession | undefined = legacyAgentSession(input.agentContext);
  if (!Object.hasOwn(input, "resume") && session === undefined) return input;
  const current = { ...input };
  delete current.resume;
  if (session !== undefined) {
    current.agentSession ??= session;
    delete current.agentContext;
  }
  return current;
}, NodeDefinition);
export type Node = z.infer<typeof Node>;
export type NodeInput = z.input<typeof NodeDefinition>;
export type CommandNode = z.infer<typeof CommandNode>;
export type AgentNode = z.infer<typeof AgentNode>;

export function recipeNodeOutcomes(outcomes: readonly string[], wait: boolean): string[] {
  if (!wait) return [...outcomes];
  return [...outcomes.filter((outcome) => outcome !== "pending" && outcome !== "timeout"), "timeout"];
}

export function isHumanNode(node: Node): node is HumanNode {
  return node.kind === "human";
}

export function nodeChangesFiles(node: Node): boolean {
  return node.kind === "command" ? node.filesAccess === "write" : node.kind === "agent" ? node.changesFiles : false;
}

export function automaticOutputs(node: Node): ArtifactType[] {
  if (node.kind === "human") return [];
  return [...(nodeChangesFiles(node) ? ["diff" as const] : []), ...(node.kind === "command" && !node.account ? ["log" as const] : [])];
}
