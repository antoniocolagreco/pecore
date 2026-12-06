import { call } from "../api/client";
import { useData } from "../api/hooks";

export type DefinitionType = "node" | "workflow";
type IconLibrary = ReadonlyMap<string, string>;

export function useDefinitionIcons() {
  return useData(async (): Promise<IconLibrary> => {
    const entries = await call("listDefinitions", { query: { dir: "templates/icons" } });
    const icons = new Map<string, string>();
    for (const { path, value, errors } of entries) {
      if (typeof value !== "string" || errors.length) continue;
      const name: string = path.slice("templates/icons/".length, -".svg".length);
      icons.set(name, `url("data:image/svg+xml,${encodeURIComponent(value.trim())}")`);
    }
    return icons;
  }, [], (event) => event.type === "definition.changed" && event.path.startsWith("templates/icons/"));
}
