import { z } from "zod";


export const Name = z.string().regex(/^[a-z][a-z0-9-]*$/, "lower case letters, digits and dashes, starting with a letter");

export const DefinitionName = Name.max(24, "at most 24 characters, so it fits on its card");

export const DefinitionTitle = z.string().trim().min(1, "Enter a name.");

export function nameCandidate(text: string, index: number, fallback: string): string {
  const base: string = text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "") || fallback;
  const suffix: string = index === 1 ? "" : `-${index}`;
  return base.slice(0, 24 - suffix.length).replace(/-+$/, "") + suffix;
}

export function uniqueName(text: string, taken: readonly string[], fallback: string): string {
  let index: number = 1;
  while (taken.includes(nameCandidate(text, index, fallback))) index++;
  return nameCandidate(text, index, fallback);
}

export const KnowledgeFileName = z.string().max(100, "at most 100 characters")
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/, "letters, digits, dots, hyphens and underscores, starting with a letter or digit and ending in .md");

export const Outcome =z.string().regex(/^[a-z][a-z0-9_]*$/, "lower case letters, digits and underscores, starting with a letter");

export const Argv = z.array(z.string()).min(1);

export const JsonSchemaObject = z.record(z.string(), z.unknown());

export const TierName = z.enum(["frontier", "strong", "standard", "cheap"]);
export type TierName = z.infer<typeof TierName>;

export function platformValue<T extends z.ZodType>(value: T) {
  return z.union([value, z.object({ linux: value.optional(), darwin: value.optional() }).strict()]);
}
