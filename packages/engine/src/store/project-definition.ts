import { Project } from "@pecore/schemas";
import type Database from "better-sqlite3";

type RepositoryRow = {
  id: string;
  remote_url: string | null;
  remote_account: string | null;
  folder: string | null;
  base_branch: string;
  update_branches: string;
  create_repo: string | null;
  services: string | null;
};

type ProjectRow = {
  id: string;
  name: string;
  pm_name: string | null;
  pm_color: string | null;
  pm_agent_id: string | null;
  tracker_provider: string | null;
  tracker_account: string | null;
  uses_templates: number;
  has_variables: number;
  has_credentials: number;
  has_workflow_knowledge: number;
};

export class ProjectDefinition {
  constructor(private readonly db: Database.Database) {}

  read(): Project | null {
    const row: ProjectRow | undefined = this.db.prepare<[], ProjectRow>("SELECT * FROM project_definition").get();
    if (!row) return null;
    const readParams = (table: "project_variables"): Record<string, unknown> => Object.fromEntries(
      this.db.prepare<[], { name: string; value: string }>(`SELECT name, value FROM ${table} ORDER BY name`).all().map(({ name, value }) => [name, JSON.parse(value)]),
    );
    const credentials: Record<string, string> | undefined = row.has_credentials ? Object.fromEntries(
      this.db.prepare<[], { name: string; account: string }>("SELECT name, account FROM project_credentials ORDER BY name").all().map(({ name, account }) => [name, account]),
    ) : undefined;
    return Project.parse({
      id: row.id, name: row.name,
      repositories: this.db.prepare<[], RepositoryRow>("SELECT * FROM project_repositories ORDER BY position").all().map((repository) => ({
        id: repository.id,
        remote: repository.remote_url === null ? null : { url: repository.remote_url, account: repository.remote_account },
        folder: repository.folder,
        baseBranch: repository.base_branch,
        updateBranches: repository.update_branches,
        createRepo: repository.create_repo,
        services: repository.services,
      })),
      pm: row.pm_name === null ? null : { name: row.pm_name, color: row.pm_color, ...(row.pm_agent_id === null ? {} : { agentId: row.pm_agent_id }) },
      tracker: row.tracker_provider === null ? null : { provider: row.tracker_provider, account: row.tracker_account ?? undefined },
      ...(row.uses_templates ? { workflows: this.db.prepare<[], string>("SELECT name FROM project_workflows ORDER BY position").pluck().all() } : {}),
      ...(row.has_variables ? { variables: readParams("project_variables") } : {}),
      ...(credentials ? { credentials } : {}),
      ...(row.has_workflow_knowledge ? { workflowKnowledge: this.knowledge() } : {}),
    });
  }

  private knowledge(): NonNullable<Project["workflowKnowledge"]> {
    const workflows: string[] = this.db.prepare<[], string>("SELECT workflow FROM project_knowledge_workflows ORDER BY workflow").pluck().all();
    const steps: Database.Statement<[string], string> = this.db.prepare<[string], string>("SELECT step FROM project_knowledge_steps WHERE workflow = ? ORDER BY step").pluck();
    const reads: Database.Statement<[string, string], string> = this.db.prepare<[string, string], string>(
      "SELECT name FROM project_knowledge_reads WHERE workflow = ? AND step = ? ORDER BY position",
    ).pluck();
    return Object.fromEntries(workflows.map((workflow) => [workflow, Object.fromEntries(steps.all(workflow).map((step) => [step, reads.all(workflow, step)]))]));
  }

  write(input: Project): void {
    const project: Project = Project.parse(input);
    this.db.transaction(() => {
      this.db.exec(`DELETE FROM project_definition; DELETE FROM project_repositories; DELETE FROM project_workflows; DELETE FROM project_variables;
        DELETE FROM project_credentials; DELETE FROM project_knowledge_workflows`);
      this.db.prepare(`INSERT INTO project_definition
        (id, name, pm_name, pm_color, pm_agent_id, tracker_provider, tracker_account,
          uses_templates, has_variables, has_credentials, has_workflow_knowledge)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        project.id, project.name, project.pm?.name ?? null, project.pm?.color ?? null, project.pm?.agentId ?? null,
        project.tracker?.provider ?? null, project.tracker?.account ?? null, Number(project.workflows !== undefined), Number(project.variables !== undefined),
        Number(project.credentials !== undefined), Number(project.workflowKnowledge !== undefined),
      );
      const repository: Database.Statement<[string, number, string | null, string | null, string | null, string, string, string | null, string | null]> = this.db.prepare(
        `INSERT INTO project_repositories (id, position, remote_url, remote_account, folder, base_branch, update_branches, create_repo, services)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const [position, entry] of project.repositories.entries()) {
        repository.run(entry.id, position, entry.remote?.url ?? null, entry.remote?.account ?? null, entry.folder, entry.baseBranch, entry.updateBranches, entry.createRepo, entry.services);
      }
      const workflow: Database.Statement<[number, string]> = this.db.prepare("INSERT INTO project_workflows (position, name) VALUES (?, ?)");
      for (const [position, name] of (project.workflows ?? []).entries()) workflow.run(position, name);
      const params = (table: "project_variables", data: Record<string, unknown>): void => {
        const insert: Database.Statement<[string, string]> = this.db.prepare(`INSERT INTO ${table} (name, value) VALUES (?, ?)`);
        for (const [name, value] of Object.entries(data)) if (value !== undefined) insert.run(name, JSON.stringify(value));
      };
      params("project_variables", project.variables ?? {});
      const credential: Database.Statement<[string, string]> = this.db.prepare("INSERT INTO project_credentials (name, account) VALUES (?, ?)");
      for (const [name, account] of Object.entries(project.credentials ?? {})) credential.run(name, account);
      this.writeKnowledge(project.workflowKnowledge ?? {});
    })();
  }

  private writeKnowledge(knowledge: NonNullable<Project["workflowKnowledge"]>): void {
    const workflow: Database.Statement<[string]> = this.db.prepare("INSERT INTO project_knowledge_workflows (workflow) VALUES (?)");
    const step: Database.Statement<[string, string]> = this.db.prepare("INSERT INTO project_knowledge_steps (workflow, step) VALUES (?, ?)");
    const read: Database.Statement<[string, string, number, string]> =
      this.db.prepare("INSERT INTO project_knowledge_reads (workflow, step, position, name) VALUES (?, ?, ?, ?)");
    for (const [name, steps] of Object.entries(knowledge)) {
      workflow.run(name);
      for (const [id, reads] of Object.entries(steps)) {
        step.run(name, id);
        for (const [position, file] of reads.entries()) read.run(name, id, position, file);
      }
    }
  }
}
