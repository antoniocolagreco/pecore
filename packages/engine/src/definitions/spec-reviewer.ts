import type { Recipe } from "@pecore/schemas";
import { migrateRenamedNodeSteps } from "./renamed-node";

export const previousSpecWriter = "spec-writer";
export const currentSpecReviewer = "spec-reviewer";

export function migrateSpecWriterSteps(recipe: Recipe): boolean {
  return migrateRenamedNodeSteps(recipe, previousSpecWriter, currentSpecReviewer);
}
