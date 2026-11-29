import type { Recipe } from "@pecore/schemas";

export const previousSpecWriter = "spec-writer";
export const currentSpecReviewer = "spec-reviewer";

export function migrateSpecWriterSteps(recipe: Recipe): boolean {
  const renames: Map<string, string> = new Map();
  for (const id of Object.keys(recipe.nodes)) {
    if (id !== previousSpecWriter) continue;
    let next: string = currentSpecReviewer;
    for (let index: number = 2; Object.hasOwn(recipe.nodes, next); index++) next = `${currentSpecReviewer}-${index}`;
    renames.set(id, next);
  }
  const rename = (id: string): string => renames.get(id) ?? id;
  let changed: boolean = false;
  if (renames.size) {
    const nodes: Recipe["nodes"] = {};
    for (const [id, step] of Object.entries(recipe.nodes)) {
      const node = { ...step, reads: step.reads.map(rename), requires: step.requires.map(rename) };
      if (step.agent) node.agent = { ...step.agent, ...(step.agent.providerNot ? { providerNot: step.agent.providerNot.map(rename) } : {}) };
      nodes[rename(id)] = node;
    }
    recipe.nodes = nodes;
    recipe.edges = recipe.edges.map((edge) => ({ ...edge, from: rename(edge.from), to: rename(edge.to) }));
    if (recipe.ends) recipe.ends = recipe.ends.map((end) => ({ ...end, from: rename(end.from) }));
    if (recipe.start) recipe.start = rename(recipe.start);
    if (recipe.onBaseChanged) recipe.onBaseChanged = rename(recipe.onBaseChanged);
    if (recipe.ci) recipe.ci.after = rename(recipe.ci.after);
    if (recipe.layout) recipe.layout = Object.fromEntries(Object.entries(recipe.layout).map(([id, point]) => [rename(id), point]));
    recipe.successOutcomes = recipe.successOutcomes.map((value) => {
      const separator: number = value.indexOf(":");
      return separator < 0 ? value : `${rename(value.slice(0, separator))}${value.slice(separator)}`;
    });
    changed = true;
  }
  for (const step of Object.values(recipe.nodes)) {
    if (step.use !== previousSpecWriter) continue;
    step.use = currentSpecReviewer;
    changed = true;
  }
  return changed;
}
