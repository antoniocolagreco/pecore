import type Database from "better-sqlite3";

export function nextStepId(db: Database.Database, recipe: string, name: string): string {
  let step: string = name;
  const used = db.prepare<[string, string], string>("SELECT 1 FROM catalog_recipe_steps WHERE recipe = ? AND step = ?").pluck();
  for (let index: number = 2; used.get(recipe, step); index++) step = `${name}-${index}`;
  return step;
}

export function renameRecipeStep(db: Database.Database, recipe: string, step: string, replacement: string, legacyCi: boolean): void {
  const update = (table: string, column: string, key: string = "recipe"): void => {
    db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND ${column} = ?`).run(replacement, recipe, step);
  };
  update("catalog_recipe_steps", "step");
  update("catalog_step_params", "step");
  update("catalog_step_lists", "step");
  update("catalog_recipe_edges", "source");
  update("catalog_recipe_edges", "target");
  update("catalog_recipe_layout", "step");
  update("catalog_recipes", "start", "name");
  update("catalog_recipes", "on_base_changed", "name");
  if (legacyCi) update("catalog_recipes", "ci_after", "name");
  db.prepare("UPDATE catalog_step_lists SET value = ? WHERE recipe = ? AND value = ? AND field IN ('reads', 'requires', 'providerNot')").run(replacement, recipe, step);
  const list = db.prepare<[string], { position: number; value: string }>(
    "SELECT position, value FROM catalog_recipe_lists WHERE recipe = ? AND field = 'successOutcomes'",
  ).all(recipe);
  const set = db.prepare("UPDATE catalog_recipe_lists SET value = ? WHERE recipe = ? AND field = 'successOutcomes' AND position = ?");
  for (const { position, value } of list) {
    if (!value.startsWith(step + ":")) continue;
    set.run(replacement + value.slice(step.length), recipe, position);
  }
}
