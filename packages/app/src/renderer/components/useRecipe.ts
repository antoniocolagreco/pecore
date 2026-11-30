import { Node as NodeDefinition, Recipe } from "@pecore/schemas";
import type { JobView } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";

export async function readRecipe(job: JobView): Promise<Recipe> {
  const file = await call("getDefinition", { params: { path: `projects/${job.projectId}/recipes/${job.recipe}.json` } });
  return Recipe.parse(JSON.parse(file.content));
}

export function useRecipe(job: JobView) {
  const prefix: string = `projects/${job.projectId}/`;
  return useData(async () => {
    const recipe: Recipe = await readRecipe(job);
    const names = new Set<string>(Object.values(recipe.nodes).map((node) => node.use));
    const definitions = new Map<string, NodeDefinition>();
    await Promise.all([...names].map(async (name) => {
      try {
        const file = await call("getDefinition", { params: { path: `${prefix}nodes/${name}.json` } });
        definitions.set(name, NodeDefinition.parse(JSON.parse(file.content)));
      } catch {
        return;
      }
    }));
    return { recipe, definitions };
  }, [job.projectId, job.recipe], (m) => m.type === "definition.changed" && (m.path === `${prefix}recipes/${job.recipe}.json` || m.path.startsWith(`${prefix}nodes/`)));
}
