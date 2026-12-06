import { z } from "zod";
import { agentColors, Hue } from "./colors";
import { DefinitionName, JsonSchemaObject, KnowledgeFileName, Name, nameCandidate } from "./common";
import { TrackerProvider } from "./node";

export const ProjectId = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, "lower case letters, digits and dashes, starting with a letter, at most 24");

export function projectIdCandidate(name: string, index: number): string {
  return nameCandidate(name, index, "project");
}

export const ProjectManagerIdentity = z.strictObject({
  name: z.string().trim().min(1).max(24),
  color: Hue,
  agentId: Name.optional(),
});
export type ProjectManagerIdentity = z.infer<typeof ProjectManagerIdentity>;
export const StoredProjectManager = ProjectManagerIdentity.extend({ agentId: Name });
export type StoredProjectManager = z.infer<typeof StoredProjectManager>;

export const projectManagers: readonly ProjectManagerIdentity[] = agentColors.map(({ agent, hue }) => ({ name: agent, color: hue }));

export function projectManagerClash(identity: ProjectManagerIdentity, others: ProjectManagerIdentity[]): "name" | "color" | null {
  if (others.some(({ name }) => name.toLowerCase() === identity.name.toLowerCase())) return "name";
  if (others.some(({ color }) => color === identity.color)) return "color";
  return null;
}

export function freeProjectManager(used: ProjectManagerIdentity[]): ProjectManagerIdentity | null {
  return projectManagers.find((identity) => projectManagerClash(identity, used) === null) ?? null;
}

export const ProjectRepository = z
  .object({
    id: DefinitionName,
    remote: z
      .object({
        url: z.string().min(1),
        account: z.string().min(1),
      })
      .strict()
      .nullable(),
    folder: z.string().min(1).nullable().default(null),
    baseBranch: z.string().min(1).default("main"),
    updateBranches: z.enum(["rebase", "merge"]).default("rebase"),
    createRepo: Name.nullable().default(null),
    services: z.string().min(1).nullable().default(null),
  })
  .strict()
  .superRefine((repository, ctx) => {
    if (repository.remote === null && repository.createRepo !== null) {
      ctx.addIssue({ code: "custom", path: ["createRepo"], message: "A local repository cannot create a remote" });
    }
  });
export type ProjectRepository = z.infer<typeof ProjectRepository>;

const ProjectDefinition = z
  .object({
    id: ProjectId,
    name: z.string().min(1),
    repositories: z.array(ProjectRepository).min(1),
    workflows: z.array(Name).optional(),
    workflowKnowledge: z.record(Name, z.record(Name, z.array(KnowledgeFileName))).optional(),
    variables: JsonSchemaObject.optional(),
    credentials: z.record(z.string(), z.string().min(1)).optional(),
    pm: StoredProjectManager.nullable().default(null),
    tracker: z
      .object({
        provider: TrackerProvider,
        account: z.string().min(1).optional(),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((p, ctx) => {
    const ids: Set<string> = new Set();
    for (const [index, repository] of p.repositories.entries()) {
      if (ids.has(repository.id)) {
        ctx.addIssue({ code: "custom", path: ["repositories", index, "id"], message: "Repository IDs must be unique" });
      }
      ids.add(repository.id);
    }
  });
export const Project = ProjectDefinition;
export type Project = z.infer<typeof Project>;
export type ProjectInput = Omit<z.input<typeof ProjectDefinition>, "pm"> & { pm?: ProjectManagerIdentity | null };
