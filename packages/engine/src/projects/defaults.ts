import { join } from "node:path";
import { Name } from "@pecore/schemas";
import { z } from "zod";
import { readJson, zodErrors } from "../definitions/load";
import type { DefinitionError } from "../definitions/load";

const forgeCapabilities = z.strictObject({
  draft: z.boolean(),
  review: z.boolean(),
  ci: z.boolean(),
  retarget: z.boolean(),
});

const forgeDefaults = z.strictObject({
  forge: Name,
  tool: Name,
  credentialHelper: z.string().min(1).nullable(),
  delivery: Name,
  pullRequestCheck: z.string().regex(/^[A-Za-z0-9._-]+\.sh$/).nullable(),
  retarget: z.string().regex(/^[A-Za-z0-9._-]+\.sh$/).nullable(),
  createRepo: Name.nullable(),
  capabilities: forgeCapabilities,
});

export type ForgeDefaults = z.infer<typeof forgeDefaults>;

function definitionError(errors: DefinitionError[]): Error {
  return new Error(errors.map(({ file, path, message }) => `${file}${path ? ` at ${path}` : ""}: ${message}`).join("\n"));
}

export async function loadForgeDefaults(templatesDir: string, forge: string): Promise<ForgeDefaults> {
  const file = join(templatesDir, "forges", `${Name.parse(forge)}.json`);
  const { value, error } = await readJson(file);
  if (error) throw definitionError([error]);
  const result = forgeDefaults.safeParse(value);
  if (!result.success) throw definitionError(zodErrors(file, result.error));
  if (result.data.forge !== forge) throw new Error(`${file}: forge must be ${forge}`);
  return result.data;
}
