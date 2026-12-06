import { Node as NodeDefinition, Workflow } from "@pecore/schemas";
import type { JobView } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";

export async function readWorkflow(job: JobView): Promise<Workflow> {
  const file = await call("getDefinition", { params: { path: `projects/${job.projectId}/workflows/${job.workflow}.json` } });
  return Workflow.parse(JSON.parse(file.content));
}

export function useWorkflow(job: JobView) {
  const prefix: string = `projects/${job.projectId}/`;
  return useData(async () => {
    const workflow: Workflow = await readWorkflow(job);
    const names = new Set<string>(Object.values(workflow.nodes).map((node) => node.use));
    const definitions = new Map<string, NodeDefinition>();
    await Promise.all([...names].map(async (name) => {
      try {
        const file = await call("getDefinition", { params: { path: `${prefix}nodes/${name}.json` } });
        definitions.set(name, NodeDefinition.parse(JSON.parse(file.content)));
      } catch {
        return;
      }
    }));
    return { workflow, definitions };
  }, [job.projectId, job.workflow], (m) => m.type === "definition.changed" && (m.path === `${prefix}workflows/${job.workflow}.json` || m.path.startsWith(`${prefix}nodes/`)));
}
