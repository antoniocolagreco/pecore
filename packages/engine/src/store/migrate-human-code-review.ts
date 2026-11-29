import type { Node } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { currentHumanCodeReview, previousHumanReview } from "../definitions/human-code-review";
import { Catalog } from "./catalog";
import { nextStepId, renameRecipeStep } from "./rename-recipe-step";

function install(catalog: Catalog, templates: Catalog): boolean {
  const node: Node | null = templates.node(currentHumanCodeReview);
  if (!node) return false;
  catalog.saveNode(node);
  return true;
}

export function migrateHumanCodeReview(db: Database.Database, sql: string, project: boolean, inherited?: Database.Database): void {
  const hasNodes: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_nodes'").get() !== undefined;
  const hasRecipeSteps: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_recipe_steps'").get() !== undefined;
  if (!hasNodes) {
    db.exec(sql);
    return;
  }
  const catalog: Catalog = new Catalog(db);
  const templates: Catalog | undefined = inherited ? new Catalog(inherited) : undefined;
  const stored: { shipped: number } | undefined = db.prepare<[string], { shipped: number }>("SELECT shipped FROM catalog_nodes WHERE name = ?").get(previousHumanReview);
  const node: Node | null = stored && (project || stored.shipped === 0) ? catalog.node(previousHumanReview) : null;
  if (node) {
    const installed: boolean = catalog.node(currentHumanCodeReview) === null && templates !== undefined ? install(catalog, templates) : false;
    if (installed || !project || catalog.node(currentHumanCodeReview) !== null) catalog.delete("nodes", previousHumanReview);
    else {
      catalog.saveNode({ ...node, name: currentHumanCodeReview });
      catalog.delete("nodes", previousHumanReview);
    }
  }
  if (hasRecipeSteps) {
    db.pragma("defer_foreign_keys = ON");
    const legacyCi: boolean = db.prepare("SELECT 1 FROM pragma_table_info('catalog_recipes') WHERE name = 'ci_after'").get() !== undefined;
    const recipes = db.prepare<[string], { recipe: string }>("SELECT DISTINCT recipe FROM catalog_recipe_steps WHERE step = ?").all(previousHumanReview);
    for (const { recipe } of recipes) renameRecipeStep(db, recipe, previousHumanReview, nextStepId(db, recipe, currentHumanCodeReview), legacyCi);
    db.prepare("UPDATE catalog_recipe_steps SET node = ? WHERE node = ?").run(currentHumanCodeReview, previousHumanReview);
  }
  db.exec(sql);
}
