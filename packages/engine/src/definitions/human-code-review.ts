import type { Recipe } from "@pecore/schemas";
import { migrateRenamedNodeSteps } from "./renamed-node";

export const previousHumanReview = "human-review";
export const currentHumanCodeReview = "human-code-review";

export function migrateHumanReviewSteps(recipe: Recipe): boolean {
  return migrateRenamedNodeSteps(recipe, previousHumanReview, currentHumanCodeReview);
}
