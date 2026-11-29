import type { Node } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { nodeSidecars } from "../definitions/load";
import { currentSpecReviewer, previousSpecWriter } from "../definitions/spec-reviewer";
import { Catalog } from "./catalog";
import { nextStepId, renameRecipeStep } from "./rename-recipe-step";

function remove(catalog: Catalog, node: Node): void {
  catalog.delete("nodes", previousSpecWriter);
  if (node.kind !== "agent") return;
  const used: string | undefined = catalog.db.prepare<[string], string>("SELECT 1 FROM catalog_nodes WHERE prompt = ?").pluck().get(node.prompt);
  if (!used) catalog.delete("node_content", node.prompt);
}

function move(catalog: Catalog, node: Node): void {
  const oldPrompt: string | null = node.kind === "agent" ? node.prompt : null;
  const body: string | null = oldPrompt === null ? null : catalog.content(oldPrompt);
  const prompt: string | null = oldPrompt === `${previousSpecWriter}.md` ? `${currentSpecReviewer}.md` : null;
  catalog.saveNode({ ...node, name: currentSpecReviewer, ...(prompt === null ? {} : { prompt }) });
  remove(catalog, node);
  if (prompt !== null && body !== null) catalog.saveContent(prompt, body);
}

function install(catalog: Catalog, templates: Catalog): boolean {
  const node: Node | null = templates.node(currentSpecReviewer);
  if (!node) return false;
  catalog.saveNode(node);
  for (const [, key] of nodeSidecars(node)) {
    const body: string | null = templates.content(key);
    if (body !== null) catalog.saveContent(key, body);
  }
  return true;
}

export function migrateSpecReviewer(db: Database.Database, sql: string, project: boolean, inherited?: Database.Database): void {
  const hasNodes: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_nodes'").get() !== undefined;
  const hasRecipeSteps: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_recipe_steps'").get() !== undefined;
  if (!hasNodes) {
    db.exec(sql);
    return;
  }
  const catalog: Catalog = new Catalog(db);
  const templates: Catalog | undefined = inherited ? new Catalog(inherited) : undefined;
  const stored: { shipped: number } | undefined = db.prepare<[string], { shipped: number }>("SELECT shipped FROM catalog_nodes WHERE name = ?").get(previousSpecWriter);
  const node: Node | null = stored && (project || stored.shipped === 0) ? catalog.node(previousSpecWriter) : null;
  if (node) {
    const installed: boolean = catalog.node(currentSpecReviewer) === null && templates !== undefined ? install(catalog, templates) : false;
    if (installed || !project || catalog.node(currentSpecReviewer) !== null) remove(catalog, node);
    else move(catalog, node);
  }
  if (hasRecipeSteps) {
    db.pragma("defer_foreign_keys = ON");
    const legacyCi: boolean = db.prepare("SELECT 1 FROM pragma_table_info('catalog_recipes') WHERE name = 'ci_after'").get() !== undefined;
    const recipes = db.prepare<[string], { recipe: string }>("SELECT DISTINCT recipe FROM catalog_recipe_steps WHERE step = ?").all(previousSpecWriter);
    for (const { recipe } of recipes) renameRecipeStep(db, recipe, previousSpecWriter, nextStepId(db, recipe, currentSpecReviewer), legacyCi);
    db.prepare("UPDATE catalog_recipe_steps SET node = ? WHERE node = ?").run(currentSpecReviewer, previousSpecWriter);
  }
  db.exec(sql);
}
