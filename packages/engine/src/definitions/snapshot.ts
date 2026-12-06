import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { JobDefinitions } from "@pecore/schemas";
import type { Node } from "@pecore/schemas";
import type { ProjectDb } from "../store/project-db";
import { nodeSidecars } from "./load";

export function definitionHash(content: unknown): string {
  const json: string = JSON.stringify(content, (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
  return createHash("sha256").update(json).digest("hex");
}

export async function snapshotNode<T extends Node>(definition: T, dir: string, contents?: Readonly<Record<string, string>>): Promise<JobDefinitions["nodes"][string] & { definition: T }> {
  const names: Set<string> = new Set(nodeSidecars(definition).map(([, name]) => name));
  const sidecars: Record<string, string> = Object.fromEntries(
    await Promise.all([...names].map(async (name) => {
      const content: string | undefined = contents ? contents[name] : await readFile(join(dir, name), "utf8");
      if (content === undefined) throw new Error(`missing node content ${name}`);
      return [name, content] as const;
    })),
  );
  return { definition, sidecars, hash: definitionHash({ definition, sidecars }) };
}

export function jobDefinitions(db: ProjectDb, jobId: string): JobDefinitions | null {
  const row = db.db.prepare("SELECT payload -> '$.definitions' AS definitions FROM events WHERE type IN ('job.created', 'job.recreated') AND job_id = ? ORDER BY id DESC LIMIT 1")
    .get(jobId) as { definitions: string | null } | undefined;
  return row?.definitions ? JobDefinitions.parse(JSON.parse(row.definitions)) : null;
}

export function jobNodes(snapshot: JobDefinitions | null, fallback: Map<string, Node>): Map<string, Node> {
  if (!snapshot) return fallback;
  return new Map([...fallback, ...Object.entries(snapshot.nodes).map(([name, entry]) => [name, entry.definition] as const)]);
}
