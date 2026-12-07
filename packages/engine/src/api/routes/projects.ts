import type { CreationView, JobState, Project, ProjectView } from "@pecore/schemas";
import type { Engine } from "../../main";
import { NotFoundError } from "../../main";
import { ProjectCreateError } from "../../projects/create";
import { InvalidArchive, ShareConflict } from "../../share/archive";
import { analyzeProjectSource } from "../../share/review";
import { HttpError } from "../server";
import type { Handlers } from "../server";
import { definitionOperations } from "./definitions";

function creationView(engine: Engine, id: string): CreationView | null {
  const c = engine.creating.get(id);
  if (!c) return null;
  const p = engine.projects.get(id);
  const job = p?.ctx.db.db.prepare<[], { state: JobState; waiting_reason: string | null }>(
    "SELECT state, waiting_reason FROM jobs WHERE id GLOB 'project-setup-*' AND state <> 'succeeded' ORDER BY created_at DESC LIMIT 1",
  ).get();
  return { step: c.step, error: c.error, setupJob: job ? { state: job.state, waitingReason: job.waiting_reason } : null };
}

async function projectView(engine: Engine, id: string): Promise<ProjectView> {
  const p = engine.projects.get(id);
  const project: Project | null = p ? { ...p.ctx.project, pm: engine.projectManagerIdentity(id) } : null;
  const views = await Promise.all((project?.repositories ?? []).map(async (repository) => ({ id: repository.id, forge: await engine.forgeView(repository) })));
  const forges: ProjectView["forges"] = Object.fromEntries(views.flatMap(({ id: repositoryId, forge }) => forge === null ? [] : [[repositoryId, forge]]));
  return { id, project, forges, creating: creationView(engine, id), errors: engine.projectErrors.get(id) ?? [] };
}

function known(engine: Engine, id: string): void {
  if (!engine.projects.has(id) && !engine.projectErrors.has(id) && !engine.creating.has(id)) throw new NotFoundError(`project ${id} not found`);
}

export function projectHandlers(engine: Engine) {
  return {
    listProjects: async () => Promise.all([...new Set([...engine.projects.keys(), ...engine.projectErrors.keys(), ...engine.creating.keys()])].sort().map((id) => projectView(engine, id))),
    getProject: async ({ params }) => {
      known(engine, params.id);
      return await projectView(engine, params.id);
    },
    createProject: async ({ body }) => {
      try {
        await engine.createProject(body.project);
      } catch (e) {
        if (e instanceof ProjectCreateError) throw new HttpError("bad_request", e.message);
        throw e;
      }
      return { id: body.project.id };
    },
    exportProject: async ({ params, body }) => {
      try {
        return await engine.exportProject(params.id, body);
      } catch (error) {
        if (error instanceof ShareConflict) throw new HttpError("conflict", error.message);
        throw error;
      }
    },
    importProject: async ({ body }) => {
      try {
        return await engine.importProject(body);
      } catch (error) {
        if (error instanceof ShareConflict) throw new HttpError("conflict", error.message);
        if (error instanceof InvalidArchive || error instanceof ProjectCreateError) throw new HttpError("bad_request", error.message);
        throw error;
      }
    },
    analyzeArchive: async ({ body }) => {
      try {
        return await analyzeProjectSource(engine, body.path);
      } catch (error) {
        if (error instanceof InvalidArchive) throw new HttpError("bad_request", error.message);
        throw error;
      }
    },
    previewProjectImport: async ({ body }) => {
      try {
        return await engine.previewProjectImport(body.path);
      } catch (error) {
        if (error instanceof InvalidArchive) throw new HttpError("bad_request", error.message);
        throw error;
      }
    },
    completeProjectImport: async ({ body }) => {
      try {
        return await engine.completeProjectImport(body);
      } catch (error) {
        if (error instanceof ShareConflict) throw new HttpError("conflict", error.message);
        if (error instanceof InvalidArchive || error instanceof ProjectCreateError) throw new HttpError("bad_request", error.message);
        throw error;
      }
    },
    deleteProject: async ({ params, body }) => {
      if (!engine.projects.has(params.id)) throw new NotFoundError(`project ${params.id} not found`);
      try {
        await definitionOperations(engine).removeProject(params.id, body.confirmName);
      } catch (e) {
        throw new HttpError("conflict", (e as Error).message);
      }
      return { ok: true };
    },
    getCreation: async ({ params }) => {
      known(engine, params.id);
      return creationView(engine, params.id) ?? { step: 6, error: null, setupJob: null };
    },
    retryCreation: async ({ params }) => {
      if (!engine.creating.has(params.id)) throw new HttpError("conflict", `project ${params.id} is not being created`);
      await engine.continueCreation(params.id);
      return { ok: true };
    },
    cancelCreation: async ({ params }) => {
      if (!engine.creating.has(params.id)) throw new HttpError("conflict", `project ${params.id} is not being created`);
      await engine.cancelCreation(params.id);
      return { ok: true };
    },
  } satisfies Partial<Handlers>;
}
