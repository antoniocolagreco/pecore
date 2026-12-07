import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { appName, JsonSchemaObject, Name, Project, ProjectId, ProjectManagerIdentity, TrackerProvider } from "@pecore/schemas";
import type { ChatConfirmationRow, ProjectRepository } from "@pecore/schemas";
import { definitionOperations } from "../api/routes/definitions";
import { globalFileHandlers } from "../api/routes/settings";
import type { Engine } from "../main";
import { validateBaseBranch } from "./project-creation";

const text = z.string().trim().min(1);
export const ProjectSelection = z.strictObject({ project: ProjectId });
export const ProjectUpdate = ProjectSelection.extend({
  repositoryId: Name.optional(),
  changes: z.strictObject({
    name: text.optional(),
    baseBranch: text.optional(),
    services: text.refine((path) => !isAbsolute(path) && !path.split("/").some((part) => part === "." || part === "..") && !path.includes("\0"),
      "Enter a Compose path relative to the repository root.").nullable().optional(),
    pm: ProjectManagerIdentity.optional(),
    workflows: z.array(Name).optional(),
    variables: JsonSchemaObject.optional(),
    credentials: z.record(z.string(), text).optional(),
    tracker: z.strictObject({ provider: TrackerProvider, account: text.optional() }).nullable().optional(),
  }).refine((changes) => Object.keys(changes).length > 0, "Provide at least one setting to change."),
});

function repositoryForChanges(project: Project, update: z.infer<typeof ProjectUpdate>): ProjectRepository | undefined {
  if (update.changes.baseBranch === undefined && update.changes.services === undefined) return undefined;
  const repository: ProjectRepository | undefined = update.repositoryId === undefined && project.repositories.length === 1
    ? project.repositories[0] : project.repositories.find(({ id }) => id === update.repositoryId);
  if (!repository) throw new Error("Choose a repository for these settings.");
  return repository;
}

function updatedProject(project: Project, update: z.infer<typeof ProjectUpdate>): Project {
  const { baseBranch, services, pm, ...changes } = update.changes;
  const repository: ProjectRepository | undefined = repositoryForChanges(project, update);
  return Project.parse({
    ...project, ...changes,
    repositories: project.repositories.map((item) => item === repository ? {
      ...item, baseBranch: baseBranch ?? item.baseBranch, services: services === undefined ? item.services : services,
    } : item),
    pm: pm && project.pm ? { ...pm, agentId: project.pm.agentId } : project.pm,
  });
}

export async function projectUpdateRows(engine: Engine, update: z.infer<typeof ProjectUpdate>): Promise<ChatConfirmationRow[]> {
  const { project, changes } = update;
  const loaded = engine.project(project);
  if (engine.creating.has(project) || loaded.deleting) throw new Error("Wait for project setup or deletion to finish.");
  if (changes.baseBranch !== undefined) await validateBaseBranch(engine.opts.home, changes.baseBranch);
  const current: Project = loaded.ctx.project;
  const repository: ProjectRepository | undefined = repositoryForChanges(current, update);
  updatedProject(current, update);
  const nextManager = changes.pm && engine.projectManagerFor(changes.pm, project);
  const compose = (path: string | null): string => path ?? "Detected automatically";
  const manager = (pm: ProjectManagerIdentity | null): string => pm ? `${pm.name} (${pm.color})` : "None";
  return [
    { label: "Project", value: current.name },
    { label: "Project ID", value: project },
    ...(changes.name !== undefined ? [{ label: "Name", value: `${current.name} → ${changes.name}` }] : []),
    ...(repository ? [{ label: "Repository", value: repository.id }] : []),
    ...(repository && changes.baseBranch !== undefined ? [{ label: "Base branch", value: `${repository.baseBranch} → ${changes.baseBranch}` }] : []),
    ...(repository && changes.services !== undefined ? [{ label: "Compose file", value: `${compose(repository.services)} → ${compose(changes.services)}` }] : []),
    ...(nextManager ? [{ label: "Project Manager", value: `${manager(engine.projectManagerIdentity(project))} → ${manager(nextManager)}` }] : []),
    ...(changes.workflows !== undefined ? [{ label: "Workflows", value: changes.workflows.join(", ") || "None" }] : []),
    ...(changes.variables !== undefined ? [{ label: "Variables", value: JSON.stringify(changes.variables) }] : []),
    ...(changes.credentials !== undefined ? [{ label: "Account bindings", value: JSON.stringify(changes.credentials) }] : []),
    ...(changes.tracker !== undefined ? [{ label: "Tracker", value: changes.tracker?.provider ?? "None" }] : []),
  ];
}

export async function updateProject(engine: Engine, update: z.infer<typeof ProjectUpdate>): Promise<void> {
  const { project, changes } = update;
  const loaded = engine.project(project);
  if (engine.creating.has(project) || loaded.deleting) throw new Error("Wait for project setup or deletion to finish.");
  const definitions = definitionOperations(engine).handlers;
  const path: string = `projects/${project}/project.json`;
  const file = await definitions.getDefinition({ params: { path }, body: undefined, query: undefined });
  if (changes.baseBranch !== undefined) await validateBaseBranch(engine.opts.home, changes.baseBranch);
  const current: Project = Project.parse(JSON.parse(file.content));
  const next: Project = updatedProject(current, changes.pm ? { ...update, changes: { ...changes, pm: engine.projectManagerFor(changes.pm, project) } } : update);
  if (engine.project(project) !== loaded || loaded.deleting) throw new Error("The project changed. Try again with its current settings.");
  if (changes.pm) {
    const { getChatAgentSettings, putChatAgentSettings } = globalFileHandlers(engine);
    const query = { role: "pm" as const, project };
    const file = await getChatAgentSettings({ query, params: undefined, body: undefined });
    const pm: ProjectManagerIdentity = engine.projectManagerFor(changes.pm, project);
    await putChatAgentSettings({ query, params: undefined, body: { value: { id: file.value.id, kind: "pm", name: pm.name, color: pm.color }, baseSha256: file.sha256 } });
  }
  if (JSON.stringify(current) !== JSON.stringify(next)) {
    const latest = await definitions.getDefinition({ params: { path }, body: undefined, query: undefined });
    await definitions.saveDefinition({ params: { path }, query: undefined, body: { content: JSON.stringify(next, null, 2) + "\n", baseSha256: latest.sha256 } });
  }
}

export const ProjectDeletion = ProjectSelection.extend({ identity: z.string().min(1) });

export function projectDeletion(engine: Engine, project: string): { identity: string; rows: ChatConfirmationRow[]; projectName: string; requiresName: boolean } {
  const loaded = engine.project(project);
  if (engine.creating.has(project) || loaded.deleting) throw new Error("Wait for project setup or deletion to finish.");
  if (loaded.executor.jobs().some(({ state }) => state === "running")) throw new Error("Stop the running jobs first.");
  const { dev, ino, birthtimeNs } = statSync(loaded.ctx.dir, { bigint: true });
  const { name, repositories } = loaded.ctx.project;
  const rows: ChatConfirmationRow[] = [
    { label: "Project", value: name },
    { label: "Project ID", value: project },
    { label: "Data to delete", value: `${appName}’s repository copy, work folders, artifacts, logs, database, definitions and service containers.` },
    ...repositories.flatMap(({ id, remote, folder }) => [
      ...(folder ? [{ label: "Repository folder deleted", value: folder }] : []),
      { label: id, value: remote ? remote.url : "Local code will be lost." },
    ]),
  ];
  const identity: string = createHash("sha256").update(JSON.stringify([String(dev), String(ino), String(birthtimeNs), rows])).digest("hex");
  return { identity, rows, projectName: name, requiresName: repositories.some(({ remote }) => remote === null) };
}
