import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { z } from "zod";
import { hasCommandAccount, Node, Project, Workflow, unknownPlaceholders } from "@pecore/schemas";
import type { Accounts, AgentDefinitions, Profiles, Settings, Tiers } from "@pecore/schemas";
import { checkWorkflow } from "./workflow-check";
import type { Catalog } from "../store/catalog";

export type DefinitionError = { file: string; path: string; message: string; line?: number; column?: number; length?: number };

export type Loaded<T> = { value: T | null; errors: DefinitionError[] };

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function readJson(file: string): Promise<{ value: unknown; error: DefinitionError | null }> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return { value: null, error: { file, path: "", message: (e as NodeJS.ErrnoException).code === "ENOENT" ? "file not found" : String(e) } };
  }
  try {
    return { value: JSON.parse(text), error: null };
  } catch (e) {
    return { value: null, error: { file, path: "", message: `invalid JSON: ${(e as Error).message}` } };
  }
}

export function zodErrors(file: string, error: z.ZodError): DefinitionError[] {
  return error.issues.map((i) => ({ file, path: i.path.join("."), message: i.message }));
}

async function parseFile<S extends z.ZodType>(file: string, schema: S): Promise<Loaded<z.infer<S>>> {
  const { value, error } = await readJson(file);
  if (error) return { value: null, errors: [error] };
  const r = schema.safeParse(value);
  return r.success ? { value: r.data, errors: [] } : { value: null, errors: zodErrors(file, r.error) };
}

export function nodeSidecars(node: Node): [string, string][] {
  const sidecars: [string, string][] = [];
  if (node.kind === "agent") sidecars.push(["prompt", node.prompt]);
  if (hasCommandAccount(node)) {
    if (node.probe && !Array.isArray(node.probe)) sidecars.push(["repeat check", node.probe.script]);
    if (node.mergedCheck && !Array.isArray(node.mergedCheck)) sidecars.push(["merge check", node.mergedCheck.script]);
  }
  return sidecars;
}

export async function loadNodeFile(file: string): Promise<Loaded<Node>> {
  const { value, error } = await readJson(file);
  if (error) return { value: null, errors: [error] };
  const result = Node.safeParse(value);
  const loaded: Loaded<Node> = result.success ? { value: result.data, errors: [] } : { value: null, errors: zodErrors(file, result.error) };
  const node = loaded.value;
  if (!node) return loaded;
  const errors: DefinitionError[] = [];
  const dir = dirname(file);
  if (node.name !== basename(file, ".json")) errors.push({ file, path: "name", message: `name must match the file name ${basename(file, ".json")}` });
  for (const [path, name] of nodeSidecars(node)) {
    if (!(await exists(join(dir, name)))) errors.push({ file, path, message: `${name} not found next to the node file` });
  }
  if (node.kind === "agent" && (await exists(join(dir, node.prompt)))) {
    const prompt = await readFile(join(dir, node.prompt), "utf8");
    for (const p of unknownPlaceholders(prompt)) errors.push({ file: join(dir, node.prompt), path: "", message: `unknown placeholder ${p}` });
  }
  return { value: errors.length ? null : node, errors };
}

export async function loadWorkflowFile(file: string): Promise<Loaded<Workflow>> {
  const loaded = await parseFile(file, Workflow);
  if (loaded.value && loaded.value.name !== basename(file, ".json")) {
    return { value: null, errors: [{ file, path: "name", message: `name must match the file name ${basename(file, ".json")}` }] };
  }
  return loaded;
}

async function jsonFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir).catch(() => [] as string[]);
  return entries.filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f));
}

export type Definitions = {
  nodeDir: string;
  nodes: Map<string, Node>;
  workflows: Map<string, Workflow>;
  sidecars?: Readonly<Record<string, string>>;
  errors: DefinitionError[];
};

function catalogDefinitions(dir: string, catalog: Catalog, opts: { checkWorkflows: boolean; remote: boolean }): Definitions {
  const nodeDir: string = join(dir, "nodes");
  const errors: DefinitionError[] = [];
  const nodes: Map<string, Node> = new Map();
  const workflows: Map<string, Workflow> = new Map();
  const sidecars: Record<string, string> = Object.fromEntries(catalog.names("node_content").map((name) => [name, catalog.content(name)!]));
  for (const name of catalog.names("nodes")) {
    const node: Node = catalog.node(name)!;
    const file: string = join(nodeDir, `${name}.json`);
    const issues: DefinitionError[] = nodeSidecars(node).filter(([, name]) => !Object.hasOwn(sidecars, name))
      .map(([path, name]) => ({ file, path, message: `${name} has no saved content` }));
    if (node.kind === "agent" && Object.hasOwn(sidecars, node.prompt)) {
      for (const p of unknownPlaceholders(sidecars[node.prompt]!)) issues.push({ file, path: "prompt", message: `unknown placeholder ${p}` });
    }
    if (issues.length) errors.push(...issues);
    else nodes.set(name, node);
  }
  for (const name of catalog.names("workflows")) {
    const workflow: Workflow = catalog.workflow(name)!;
    if (opts.checkWorkflows) {
      const file: string = join(dir, "workflows", `${name}.json`);
      errors.push(...checkWorkflow(workflow, nodes, opts.remote).map((issue) => ({ file, ...issue })));
    }
    workflows.set(name, workflow);
  }
  return { nodeDir, nodes, workflows, sidecars, errors };
}

export async function loadDefinitions(dir: string, opts: { checkWorkflows: boolean; remote: boolean }): Promise<Definitions> {
  const nodes = new Map<string, Node>();
  const workflows = new Map<string, Workflow>();
  const errors: DefinitionError[] = [];
  for (const file of await jsonFiles(join(dir, "nodes"))) {
    const r = await loadNodeFile(file);
    errors.push(...r.errors);
    if (r.value) nodes.set(r.value.name, r.value);
  }
  const workflowFiles = await jsonFiles(join(dir, "workflows"));
  for (const file of workflowFiles) {
    const r = await loadWorkflowFile(file);
    errors.push(...r.errors);
    if (r.value) workflows.set(r.value.name, r.value);
  }
  if (opts.checkWorkflows) {
    for (const file of workflowFiles) {
      const workflow = workflows.get(basename(file, ".json"));
      if (workflow) errors.push(...checkWorkflow(workflow, nodes, opts.remote).map((e) => ({ file, ...e })));
    }
  }
  return { nodeDir: join(dir, "nodes"), nodes, workflows, errors };
}

export async function loadTemplates(templatesDir: string, catalog?: Catalog): Promise<Definitions> {
  const options = { checkWorkflows: true, remote: true };
  return catalog ? catalogDefinitions(templatesDir, catalog, options) : loadDefinitions(templatesDir, options);
}

export type LoadedProject = Definitions & { project: Project | null };

export async function loadProject(projectDir: string, templatesDir?: string, stored?: Project | null, catalogs?: { global: Catalog; project: Catalog }): Promise<LoadedProject> {
  const file = join(projectDir, "project.json");
  const p: Loaded<Project> = stored === undefined ? await parseFile(file, Project) :
    { value: stored, errors: stored === null ? [{ file, path: "", message: "project definition not found in pecore.db" }] : [] };
  const shared: boolean = templatesDir !== undefined && p.value?.workflows !== undefined;
  const root: string = shared ? templatesDir! : projectDir;
  const options = { checkWorkflows: !shared, remote: p.value?.repositories.some(({ remote }) => remote !== null) ?? false };
  const defs: Definitions = catalogs
    ? catalogDefinitions(root, shared ? catalogs.global : catalogs.project, options)
    : await loadDefinitions(root, options);
  const errors = shared ? [...p.errors] : [...p.errors, ...defs.errors];
  const project = p.value;
  if (project) {
    if (shared) {
      const available: Map<string, Workflow> = new Map(defs.workflows);
      defs.workflows.clear();
      for (const name of project.workflows ?? []) {
        const workflow: Workflow | undefined = available.get(name);
        if (workflow) {
          defs.workflows.set(name, workflow);
          errors.push(...checkWorkflow(workflow, defs.nodes, project.repositories.some(({ remote }) => remote !== null)).map((issue) => ({ file: join(templatesDir!, "workflows", `${name}.json`), ...issue })));
        } else errors.push({ file, path: "workflows", message: `workflow template ${name} not found` });
      }
    }
    if (project.id !== basename(projectDir)) errors.push({ file, path: "id", message: `id must match the directory name ${basename(projectDir)}` });
    for (const [index, { createRepo }] of project.repositories.entries()) {
      if (createRepo !== null && createRepo !== "create-repo" && !defs.nodes.has(createRepo)) {
        errors.push({ file, path: `repositories.${index}.createRepo`, message: `node ${createRepo} not found in the project` });
      }
    }
  }
  return { ...defs, project, errors };
}

export type Global = { settings: Settings; agents: AgentDefinitions; accounts: Accounts; profiles: Profiles; tiers: Tiers };

export function validateGlobal(g: Global): DefinitionError[] {
  const errors: DefinitionError[] = [];
  const accountIds = new Set(g.accounts.accounts.map((a) => a.id));
  const profileIds = new Set(g.profiles.profiles.map((p) => p.id));
  for (const [i, p] of g.profiles.profiles.entries()) {
    const acc = g.accounts.accounts.find((a) => a.id === p.account);
    if (!accountIds.has(p.account)) errors.push({ file: "profiles", path: `profiles.${i}.account`, message: `account ${p.account} not found` });
    else if (acc?.kind !== "model") errors.push({ file: "profiles", path: `profiles.${i}.account`, message: `account ${p.account} is not a model account` });
  }
  for (const [i, agent] of g.agents.agents.entries()) {
    if (agent.kind === "agent" && agent.model && !g.accounts.accounts.some(({ id, kind }) => id === agent.model?.account && kind === "model")) {
      errors.push({ file: "agents", path: `agents.${i}.model.account`, message: `model account ${agent.model.account} not found` });
    }
  }
  for (const [tier, list] of Object.entries(g.tiers.tiers)) {
    for (const [i, id] of list.entries()) {
      if (!profileIds.has(id)) errors.push({ file: "tiers", path: `tiers.${tier}.${i}`, message: `profile ${id} not found` });
    }
  }
  return errors;
}
