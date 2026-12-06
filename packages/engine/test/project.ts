import type { ProjectInput } from "@pecore/schemas";
import type { Engine } from "../src/main";

export async function createProjectWithWorkflows(engine: Engine, input: ProjectInput, workflows: string[]): Promise<void> {
  await engine.createProject({ ...input, workflows });
  const errors = await engine.reloadProject(input.id);
  if (errors.length) throw new Error(errors.map((error) => `${error.file} ${error.path}: ${error.message}`).join("\n"));
}
