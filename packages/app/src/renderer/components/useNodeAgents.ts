import type { NodeAgent } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";

export function useNodeAgents(): NodeAgent[] | undefined {
  const catalog = useData(() => call("getAgents"), [], (event) => event.type === "configuration.changed" && event.kind === "agents");
  return catalog.data?.value.agents;
}
