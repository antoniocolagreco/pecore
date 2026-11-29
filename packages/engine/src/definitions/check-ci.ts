import { z } from "zod";
import { minimumWaitIntervalSec, Node, Recipe } from "@pecore/schemas";
import type { AccountCommand, Edge, RecipeEnd } from "@pecore/schemas";
import checkCi from "../../../app/resources/templates/nodes/check-ci.json";
import { reachable } from "./recipe-check";
import { definitionHash } from "./snapshot";

export const legacyCiSetting = z.strictObject({
  after: z.string(),
  on: z.string(),
  intervalSec: z.number().int().positive().default(30),
  timeoutSec: z.number().int().positive(),
  maxCorrections: z.number().int().nonnegative(),
  checks: z.array(z.string().trim().min(1)),
});
export type LegacyCiSetting = z.infer<typeof legacyCiSetting>;

export function checkCiCommand(name: string, ci?: LegacyCiSetting): AccountCommand {
  const wait: NonNullable<AccountCommand["wait"]> = ci ? {
    intervalSec: Math.max(ci.intervalSec, minimumWaitIntervalSec.command),
    timeoutSec: ci.timeoutSec,
  } : checkCi.wait;
  const checks: string[] = ci?.checks ?? checkCi.params.properties.checks.default;
  const node = Node.parse({
    ...checkCi, name, wait,
    params: { ...checkCi.params, properties: { checks: { ...checkCi.params.properties.checks, default: checks } } },
  });
  if (node.kind !== "command" || !node.account) throw new Error("Check CI needs a project account.");
  return { ...node, account: node.account };
}

export function chooseCheckCi(find: (name: string) => Node | null | undefined, ci?: LegacyCiSetting): AccountCommand {
  for (let index: number = 1; ; index++) {
    const name: string = index === 1 && !ci ? "check-ci" : `check-ci-${index}`;
    const node: AccountCommand = checkCiCommand(name, ci);
    const saved: Node | null | undefined = find(name);
    if (!saved || definitionHash(saved) === definitionHash(node)) return node;
  }
}

const ciRoutes: Readonly<Record<string, string>> = { ci_passed: "success", ci_failed: "failure", ci_timeout: "timeout" };
type Route = Pick<Edge, "from" | "on">;

export function migrateCiRecipe(
  recipe: Recipe, install: (ci?: LegacyCiSetting) => string, ci?: LegacyCiSetting, keepDisconnected: boolean = false,
): { recipe: Recipe; changed: boolean; checkStep: string | undefined; edgeMap: Map<number, number | null> } {
  const before: Set<string> = reachable(recipe);
  const edgeIndices: Map<number, Edge> = new Map(recipe.edges.map((edge, i) => [i, edge]));
  let checkStep: string | undefined;
  let changed: boolean = false;
  for (const [id, step] of Object.entries(recipe.nodes)) {
    if (step.use !== "wait-for-ci") continue;
    step.use = install();
    const failure: Edge | undefined = recipe.edges.find(({ from, on }) => from === id && on === "failure");
    if (failure) recipe.edges.push({ ...failure, on: "timeout" });
    else if (recipe.ends) recipe.ends.push({ from: id, on: "timeout", result: recipe.ends.find(({ from, on }) => from === id && on === "failure")?.result ?? "failed" });
    changed = true;
  }
  if (ci && recipe.nodes[ci.after]) {
    let id: string = "check-ci";
    for (let index: number = 2; Object.hasOwn(recipe.nodes, id); index++) id = `check-ci-${index}`;
    checkStep = id;
    recipe.nodes[id] = { use: install(ci), reads: [ci.after], requires: [], skipWhenUnchanged: false };
    const route = <T extends Route>(edge: T): T[] => {
      if (edge.from !== ci.after) return [edge];
      if (edge.on === "ci_exhausted" || edge.on === ci.on) return [];
      return Object.hasOwn(ciRoutes, edge.on) ? [Object.assign(edge, { from: id, on: ciRoutes[edge.on]! })] : [edge];
    };
    recipe.edges = recipe.edges.flatMap(route);
    recipe.edges.push({ from: ci.after, on: ci.on, to: id });
    if (recipe.ends) {
      recipe.ends = recipe.ends.flatMap(route);
      for (const on of ["success", "failure", "timeout"]) {
        if (recipe.edges.some((edge) => edge.from === id && edge.on === on) || recipe.ends.some((end) => end.from === id && end.on === on)) continue;
        const result: RecipeEnd["result"] = on === "success" ? "not_delivered" : "failed";
        recipe.ends.push({ from: id, on, result });
      }
    }
    recipe.successOutcomes = recipe.successOutcomes.flatMap((entry) => {
      const [from, on] = entry.split(":") as [string, string];
      return route({ from, on }).map((result) => `${result.from}:${result.on}`);
    });
    const after: Set<string> = reachable(recipe);
    for (const step of before) {
      if (after.has(step) || keepDisconnected) continue;
      delete recipe.nodes[step];
      if (recipe.layout) delete recipe.layout[step];
    }
    recipe.edges = recipe.edges.filter(({ from, to }) => Object.hasOwn(recipe.nodes, from) && Object.hasOwn(recipe.nodes, to));
    if (recipe.ends) recipe.ends = recipe.ends.filter(({ from }) => Object.hasOwn(recipe.nodes, from));
    recipe.successOutcomes = recipe.successOutcomes.filter((entry) => Object.hasOwn(recipe.nodes, entry.split(":")[0]!));
    for (const [stepId, step] of Object.entries(recipe.nodes)) {
      if (stepId === id) continue;
      step.requires = step.requires.filter((required) => Object.hasOwn(recipe.nodes, required));
      step.reads = step.reads.filter((read) => Object.hasOwn(recipe.nodes, read));
      if (step.reads.includes(ci.after)) step.reads.push(id);
      if (step.agent?.providerNot) step.agent.providerNot = step.agent.providerNot.filter((required) => Object.hasOwn(recipe.nodes, required));
    }
    const deliveryPosition = recipe.layout?.[ci.after];
    if (recipe.layout && deliveryPosition) recipe.layout[id] = { x: deliveryPosition.x + 220, y: deliveryPosition.y + 100 };
    changed = true;
  }
  const edgeMap: Map<number, number | null> = new Map([...edgeIndices].map(([index, edge]) => {
    const next: number = recipe.edges.indexOf(edge);
    return [index, next < 0 ? null : next];
  }));
  return { recipe: changed ? Recipe.parse(recipe) : recipe, changed, checkStep, edgeMap };
}
