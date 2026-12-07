import { artifactTypes, isForgeOperation } from "@pecore/schemas";
import { Ajv } from "ajv";
import { accountEnabled, ArtifactType, ChatForm, nodeChangesFiles } from "@pecore/schemas";
import type { ChatForm as Form, ForgeAccount, ProjectRepository, ServiceAccount } from "@pecore/schemas";
import { z } from "zod";
import { definitionHash } from "../definitions/snapshot";
import { errorText } from "../errors";
import { outputProblem } from "../graph/executor";
import type { Engine } from "../main";
import { withProjectLocation } from "../projects/location";
import { deleteScratch, restoreWorkdirOrDetail, workdirState, workdirStateChanged } from "../workdir/files-hash";
import type { WorkdirState } from "../workdir/files-hash";
import { gitWork } from "../workdir/git-as";
import { repositoryDir, workdirOf } from "../workdir/worktrees";
import { commandSecrets, outcomeOutputs, redactText, runCommandNode } from "../runners/command";
import type { CommandInput, CommandRun } from "../runners/command";
import { paramsWithDefaults } from "../runners/placeholders";
import { repositoryAccount, repositoryDefinition, repositoryEnv } from "../runners/repository";
import { bindTrackerSite, boundedText, callTracker, callTrackerReadTool as runTrackerReadTool, listTrackerReadTools, readConfluence, readForge, readTrackerAccount, searchConfluence, trackerAccount, trackerTool } from "./tracker-tools";
import type { TrackerContext, TrackerReadTool } from "./tracker-tools";
import { jobRepository } from "../jobs/create";

const Input = z.strictObject({
  jobId: z.string().min(1).optional(),
  repositoryId: z.string().min(1).optional(),
  ticketId: z.string().min(1).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  inputs: z.partialRecord(ArtifactType, z.unknown()).optional(),
});

const Invocation = z.strictObject({
  project: z.string(),
  name: z.string(),
  input: Input,
  template: z.boolean().optional(),
});
type Invocation = z.infer<typeof Invocation>;
type Output = { type: ArtifactType; content: unknown }[];

const TrackerProposal = z.object({
  invocation: z.strictObject({ project: z.string(), trackerTool: z.string(), args: z.record(z.string(), z.unknown()) }),
  fingerprint: z.string(),
});
export const NodeProposal = z.union([z.object({ invocation: Invocation, fingerprint: z.string() }), TrackerProposal]);
const validateParams = new Ajv({ strict: false });

export async function callProjectTracker(engine: Engine, project: string, name: string, input: Record<string, unknown>) {
  return withProjectLocation(engine.project(project).ctx, async () => {
    const { ctx } = engine.project(project);
    const parsed = trackerTool(name, input, "read-write");
    if (!parsed.write) throw new Error("Use the tracker read path for read tools.");
    const account = await trackerAccount(ctx, "project.account", parsed.args);
    const call = await bindTrackerSite(account, parsed);
    const form: Form = ChatForm.parse({
      title: call.name === "comment_ticket" ? "Post a ticket comment" : call.name === "change_ticket_status" ? "Change ticket status" : "Update ticket fields",
      questions: [{ id: "decision", kind: "single", prompt: "Allow this change to the ticket?", options: [{ label: "Approve" }, { label: "Reject" }] }],
    });
    const target = { ...call.args, account: account.id };
    return { value: { state: "awaiting_answer" }, target: {
      state: "awaiting_answer", form, project, details: JSON.stringify(target, null, 2),
      nodeProposal: { invocation: { project, trackerTool: name, args: call.args }, fingerprint: definitionHash({ account, repositories: ctx.project.repositories, call }) },
    } };
  });
}

function trackerReadScope(engine: Engine, project?: string | null): TrackerContext {
  const accounts = engine.global().accounts.accounts.filter(accountEnabled);
  const loaded = project ? engine.project(project).ctx : undefined;
  const globalForge = (): ForgeAccount[] => accounts.filter((account): account is ForgeAccount => account.kind === "forge");
  const globalService = (): ServiceAccount[] => accounts.filter((account): account is ServiceAccount => account.kind === "service");
  return {
    ...(loaded ? { project: loaded.project } : {}),
    forgeAccount: (id: string): ForgeAccount | undefined => loaded?.forgeAccount(id) ?? globalForge().find((account) => account.id === id),
    forgeAccounts: globalForge,
    serviceAccount: (id: string): ServiceAccount | undefined => loaded?.serviceAccount?.(id) ?? globalService().find((account) => account.id === id),
    serviceAccounts: (): ServiceAccount[] => loaded?.serviceAccounts?.() ?? globalService(),
  };
}

function readScope<T>(engine: Engine, project: string | null | undefined, run: (ctx: TrackerContext) => Promise<T>): Promise<T> {
  const ctx: TrackerContext = trackerReadScope(engine, project);
  return project ? withProjectLocation(engine.project(project).ctx, () => run(ctx)) : run(ctx);
}

export async function callTrackerRead(engine: Engine, project: string | null | undefined, name: string, input: Record<string, unknown>) {
  return readScope(engine, project, async (ctx) => {
    const call = trackerTool(name, input, "read");
    const account = await readTrackerAccount(ctx, call.args);
    return { value: await callTracker(ctx, account, call), target: { ...(project ? { project } : {}), state: "completed" } };
  });
}

export async function callForgeRead(engine: Engine, project: string | null | undefined, target: string, account?: string) {
  return readScope(engine, project, async (ctx) => ({
    value: await readForge(ctx, target, account), target: { ...(project ? { project } : {}), state: "completed" },
  }));
}

export async function callConfluenceRead(engine: Engine, project: string | null | undefined, target: string, site?: string, account?: string) {
  return readScope(engine, project, async (ctx) => ({
    value: await readConfluence(ctx, target, site, account), target: { ...(project ? { project } : {}), state: "completed" },
  }));
}

export async function callConfluenceSearch(engine: Engine, project: string | null | undefined, query: string, site?: string, account?: string) {
  return readScope(engine, project, async (ctx) => ({
    value: await searchConfluence(ctx, query, site, account), target: { ...(project ? { project } : {}), state: "completed" },
  }));
}

export async function listTrackerRead(engine: Engine, project?: string | null): Promise<TrackerReadTool[]> {
  return listTrackerReadTools(trackerReadScope(engine, project));
}

export async function callTrackerReadTool(engine: Engine, project: string | null | undefined, tool: TrackerReadTool, input: unknown) {
  return readScope(engine, project, async (ctx) => ({
    value: await runTrackerReadTool(ctx, tool, input), target: { ...(project ? { project } : {}), state: "completed" },
  }));
}

function catalogFor(engine: Engine, project: string) {
  const { ctx } = engine.project(project);
  return ctx.project.workflows === undefined ? ctx.db.catalog : engine.catalog;
}

export const nodeToolPrefix: string = "node_";

type NodeTool = { name: string; description: string; inputSchema: z.core.JSONSchema.BaseSchema };

export async function listNodeTools(engine: Engine, project: string): Promise<NodeTool[]> {
  const catalog = catalogFor(engine, project);
  const { ctx } = engine.project(project);
  const tools = await Promise.all(catalog.names("nodes").map(async (name): Promise<NodeTool[]> => {
    if (name === "create-repo" || name === "git-merge") return [];
    const entry = catalog.chatNode(name);
    if (!entry) return [];
    let { node } = entry;
    if (isForgeOperation(name) && !node.script) {
      try {
        const repository: ProjectRepository | undefined = ctx.project.repositories.find(({ remote }) => remote !== null);
        const implementation = await repositoryDefinition(ctx, node, repositoryAccount(ctx, node, repository));
        node = implementation.definition;
      } catch {
        return [];
      }
    }
    const fields: ArtifactType[] = [...node.inputs, ...node.optionalInputs];
    const defaults: Record<string, unknown> = paramsWithDefaults(node.params, undefined);
    const required: string[] = [
      ...(node.inputs.length ? ["inputs"] : []),
      ...(Array.isArray(node.params.required) && node.params.required.some((key) => typeof key === "string" && !Object.hasOwn(defaults, key)) ? ["params"] : []),
    ];
    return [{
      name: nodeToolPrefix + name,
      description: node.description + " Requires user confirmation before it runs.",
      inputSchema: {
        type: "object", additionalProperties: false, required,
        properties: {
          jobId: { type: "string", description: "Use the branch, commit and ticket of a job in this project when the node needs them." },
          repositoryId: { type: "string", description: "Choose a project repository when no job ID is supplied." },
          ticketId: { type: "string", description: "Ticket ID or link for a tracker action." },
          params: { ...node.params, type: "object" },
          ...(fields.length ? { inputs: {
            type: "object", additionalProperties: false, required: node.inputs,
            properties: Object.fromEntries(fields.map((type) => [type, { type: artifactTypes[type].plain ? "string" : "object" }])),
          } } : {}),
        },
      },
    }];
  }));
  return tools.flat();
}

async function prepare(engine: Engine, invocation: Invocation) {
  if (invocation.name === "create-repo") throw new Error("Create the repository from project setup.");
  if (invocation.name === "git-merge") throw new Error("Run Git Merge in a workflow job.");
  const { ctx, executor } = engine.project(invocation.project);
  const { input } = invocation;
  const catalog = invocation.template ? engine.catalog : catalogFor(engine, invocation.project);
  const entry = catalog.chatNode(invocation.name);
  if (!entry) throw new Error("This node is not available in the project.");
  const { hash } = entry;
  const job = input.jobId ? executor.job(input.jobId) : null;
  if (job && input.repositoryId && job.repository_id !== input.repositoryId) throw new Error("The job belongs to another repository.");
  const repository: ProjectRepository = jobRepository(ctx, job?.repository_id ?? input.repositoryId);
  const forge = repositoryAccount(ctx, entry.node, repository);
  const { definition: node, sidecars: checks, hash: resolvedHash } = await repositoryDefinition(ctx, entry.node, forge, entry.checks);
  if (node.filesAccess !== "none" && !job) throw new Error("Pass a jobId to run a command that uses the job's files.");
  const params: Record<string, unknown> = paramsWithDefaults(node.params, input.params);
  if (!validateParams.validate(node.params, params)) throw new Error(validateParams.errorsText());
  const supplied = input.inputs ?? {};
  if (node.inputs.some((type) => !Object.hasOwn(supplied, type))) throw new Error("Supply the required inputs listed for this node.");
  const inputs: CommandInput[] = [];
  for (const [key, value] of Object.entries(supplied)) {
    const type: ArtifactType = ArtifactType.parse(key);
    if (![...node.inputs, ...node.optionalInputs].includes(type)) throw new Error("This node does not accept the " + type + " input.");
    const content: string = typeof value === "string" && (artifactTypes[type].plain) ? value : JSON.stringify(value);
    if ((artifactTypes[type].plain) && typeof value !== "string" || outputProblem(type, content)) throw new Error("Invalid " + type + " input.");
    inputs.push({ type, content });
  }
  const context: CommandRun["context"] = job ? executor.placeholderContext(job) : {
    ticketId: null, project: { repoDir: repositoryDir(ctx.dir, repository.id), repoUrl: repository.remote?.url ?? null, baseBranch: repository.baseBranch },
  };
  if (input.ticketId) context.ticketId = input.ticketId;
  const options: Omit<CommandRun, "node" | "outputs"> = {
    params, inputs, context, sidecars: checks, nodeDir: ctx.defs.nodeDir,
    workdir: job ? workdirOf(ctx.dir, job.id) : ctx.dir, isolated: node.filesAccess === "none",
  };
  return { node, forge, repository, options, catalog, hash,
    fingerprint: definitionHash({ hash, resolvedHash, account: forge, params, inputs, context }) };
}

async function runPrepared(engine: Engine, project: string, prepared: Awaited<ReturnType<typeof prepare>>): Promise<{ output: Output; diff?: string; diffTruncated?: boolean }> {
  const { ctx } = engine.project(project);
  const { node, forge, repository, options, catalog, hash } = prepared;
  const latest = catalog.chatNode(node.name);
  if (latest?.hash !== hash) {
    throw new Error("The node changed. Review the saved node before trying again.");
  }
  const shared: boolean = node.filesAccess !== "none";
  const before: WorkdirState | null = shared ? await workdirState(options.workdir) : null;
  let env: Record<string, string>;
  let result: Awaited<ReturnType<typeof runCommandNode>>;
  try {
    env = await repositoryEnv(ctx, forge, repository);
    result = await runCommandNode({
      ...options, node, outputs: outcomeOutputs(node), inlineScript: node.script, remote: true, extraEnv: env,
    });
  } catch (error) {
    const restoreDetail: string = before === null ? "" : await restoreWorkdirOrDetail(options.workdir, before);
    throw new Error(`${node.name} could not run. Check the account and node settings.${restoreDetail ? ` ${restoreDetail}` : ""}`, { cause: error });
  }
  let after: WorkdirState;
  let diff: string | undefined;
  let diffTruncated: boolean = false;
  if (before !== null) {
    try {
      await deleteScratch(options.workdir, node.scratchPaths, before.tree);
      after = await workdirState(options.workdir);
    } catch (error) {
      const restoreDetail: string = await restoreWorkdirOrDetail(options.workdir, before);
      throw new Error(`READ_ONLY_VIOLATION: ${node.name} files could not be checked; its changes were not confirmed as restored.${restoreDetail ? ` ${restoreDetail}` : ""} ${errorText(error)}`, { cause: error });
    }
    if (!nodeChangesFiles(node) && workdirStateChanged(before, after)) {
      const restoreDetail: string = await restoreWorkdirOrDetail(options.workdir, before);
      if (restoreDetail) throw new Error(`READ_ONLY_VIOLATION: ${node.name} changed files but is marked read-only. ${restoreDetail}`);
      throw new Error(`READ_ONLY_VIOLATION: ${node.name} changed files but is marked read-only; its changes were restored.`);
    }
    if (nodeChangesFiles(node) && options.context.job) {
      try {
        const secrets: string[] = commandSecrets({ remote: true, extraEnv: env });
        const bounded = boundedText(redactText(await gitWork(options.workdir, ["diff", options.context.job.base, after.tree]), secrets));
        diff = bounded.text;
        diffTruncated = bounded.truncated;
      } catch (error) {
        const restoreDetail: string = await restoreWorkdirOrDetail(options.workdir, before);
        throw new Error(`The diff could not be read.${restoreDetail ? ` ${restoreDetail}` : ` ${node.name} changes were restored.`} ${errorText(error)}`, { cause: error });
      }
    }
  }
  const failed = async (message: string): Promise<never> => {
    const restoreDetail: string = before === null ? "" : await restoreWorkdirOrDetail(options.workdir, before);
    const error = new Error(message + (restoreDetail ? ` ${restoreDetail}` : "") + (diff !== undefined ? `\n\n${diff}` : ""));
    throw Object.assign(error, { diffTruncated });
  };
  if (result.kind === "completed" && result.outcome === "pending") return failed(node.name + " is still pending. Run it again when the check finishes, or use it in a job.");
  if (result.kind !== "completed" || node.failOutcomes.includes(result.outcome)) return failed(node.name + " did not complete. Check the inputs and account.");
  let output: Output;
  try {
    output = result.outputs.map(({ type, content }) => {
      const artifactType: ArtifactType = ArtifactType.parse(type);
      if (outputProblem(artifactType, content)) throw new Error(node.name + " returned invalid output.");
      return { type: artifactType, content: artifactTypes[artifactType].plain ? content : JSON.parse(content) as unknown };
    });
  } catch (error) {
    return failed(errorText(error));
  }
  return { output, ...(diff !== undefined ? { diff } : {}), ...(diffTruncated ? { diffTruncated: true } : {}) };
}

export async function callNodeTool(engine: Engine, project: string, name: string, input: unknown) {
  const invocation: Invocation = { project, name, input: Input.parse(input) };
  return withProjectLocation(engine.project(project).ctx, async () => {
    const prepared = await prepare(engine, invocation);
    const node: string = prepared.node.name;
    const form: Form = ChatForm.parse({
      title: "Confirm " + node,
      questions: [{ id: "decision", kind: "single",
        prompt: prepared.node.filesAccess === "write" ? "Allow this node to make the change shown below?" : "Run this node with the project account?",
        options: [{ label: "Approve" }, { label: "Reject" }] }],
    });
    const { params, inputs, context } = prepared.options;
    const details: string = JSON.stringify({
      node, project, account: prepared.forge.id, filesAccess: prepared.node.filesAccess,
      repository: context.project.repoUrl, job: context.job, ticket: context.ticketId, params, inputs: Object.fromEntries(inputs.map(({ type, content }) => [type, content])),
    }, null, 2);
    return { value: { state: "awaiting_answer" }, target: {
      state: "awaiting_answer", form, details, project, node,
      nodeProposal: { invocation, fingerprint: prepared.fingerprint },
    } };
  });
}

export async function runApprovedNode(engine: Engine, proposal: z.infer<typeof NodeProposal>): Promise<unknown> {
  const { invocation, fingerprint } = proposal;
  if ("trackerTool" in invocation) return withProjectLocation(engine.project(invocation.project).ctx, async () => {
    const { ctx } = engine.project(invocation.project);
    const call = trackerTool(invocation.trackerTool, invocation.args, "read-write");
    const account = await trackerAccount(ctx, "project.account", call.args);
    if (!call.write || fingerprint !== definitionHash({ account, repositories: ctx.project.repositories, call })) {
      throw new Error("The account or ticket target changed. Ask for a new confirmation.");
    }
    return callTracker(ctx, account, call);
  });
  return withProjectLocation(engine.project(invocation.project).ctx, async () => {
    const prepared = await prepare(engine, invocation);
    if (fingerprint !== prepared.fingerprint) throw new Error("The script, account or target changed. Ask for a new confirmation.");
    return runPrepared(engine, invocation.project, prepared);
  });
}
