import { z } from "zod";
import { agentColors } from "./colors";
import { JsonSchemaObject, KnowledgeFileName, Name } from "./common";
import { TrackerProvider } from "./node";

export const ProjectId = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/, "lower case letters, digits and dashes, starting with a letter, at most 24");

export function projectIdCandidate(name: string, index: number): string {
  const base: string = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "") || "project";
  const suffix: string = index === 1 ? "" : `-${index}`;
  return base.slice(0, 24 - suffix.length).replace(/-+$/, "") + suffix;
}

export const ProjectManagerIdentity = z.strictObject({
  name: z.string().trim().min(1).max(24),
  color: z.string().regex(/^#[0-9A-F]{6}$/, "a colour like #FFDE38"),
  agentId: Name.optional(),
});
export type ProjectManagerIdentity = z.infer<typeof ProjectManagerIdentity>;
export const StoredProjectManager = ProjectManagerIdentity.extend({ agentId: Name });
export type StoredProjectManager = z.infer<typeof StoredProjectManager>;

export const projectManagers: readonly ProjectManagerIdentity[] = agentColors.map(({ agent, hex }) => ({ name: agent, color: hex }));

export function projectManagerClash(identity: ProjectManagerIdentity, others: ProjectManagerIdentity[]): "name" | "color" | null {
  if (others.some(({ name }) => name.toLowerCase() === identity.name.toLowerCase())) return "name";
  if (others.some(({ color }) => color === identity.color)) return "color";
  return null;
}

export function freeProjectManager(used: ProjectManagerIdentity[]): ProjectManagerIdentity | null {
  return projectManagers.find((identity) => projectManagerClash(identity, used) === null) ?? null;
}

const ProjectDefinition = z
  .object({
    id: ProjectId,
    name: z.string().min(1),
    repo: z
      .object({
        url: z.string().min(1),
        account: z.string().min(1),
      })
      .strict()
      .nullable(),
    folder: z.string().min(1).nullable().default(null),
    baseBranch: z.string().min(1).default("main"),
    createRepo: Name.nullable().default(null),
    recipes: z.array(Name).optional(),
    recipeKnowledge: z.record(Name, z.record(Name, z.array(KnowledgeFileName))).optional(),
    variables: JsonSchemaObject.optional(),
    credentials: z.record(z.string(), z.string().min(1)).optional(),
    services: z.string().min(1).nullable().default(null),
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
    if (p.repo === null && p.createRepo !== null) ctx.addIssue({ code: "custom", path: ["createRepo"], message: "a local-only project has no createRepo" });
  });
export const Project = ProjectDefinition;
export type Project = z.infer<typeof Project>;
export type ProjectInput = Omit<z.input<typeof ProjectDefinition>, "pm"> & { pm?: ProjectManagerIdentity | null };
