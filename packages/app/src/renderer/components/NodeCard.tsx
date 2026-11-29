import { defaultAgentId } from "@pecore/schemas";
import type { NodeAgent } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";

export { BoundaryCard, NodeCard, RecipeNodeKindBadge, nodeKindLabels, nodeWait, recipeNodeKind } from "../ds/node-card";
export type { NodeAgentBadge, NodeWait, RecipeNodeKind } from "../ds/node-card";

export function useNodeAgents(): NodeAgent[] | undefined {
  const catalog = useData(() => call("getAgents"), [], (event) => event.type === "configuration.changed" && event.kind === "agents");
  return catalog.data?.value.agents;
}

export function useDefaultNodeAgent() {
  return useNodeAgents()?.find(({ id }) => id === defaultAgentId);
}
