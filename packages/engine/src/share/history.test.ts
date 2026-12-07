import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Node } from "@pecore/schemas";
import type { JobDefinitions, JobRequest } from "@pecore/schemas";
import { tempDir } from "../../test/tmp";
import { jobRequest, jobRequestHash, storedJobRequest } from "../jobs/request";
import type { JobRequestRow } from "../jobs/request";
import { ProjectDb } from "../store/project-db";
import { InvalidArchive } from "./archive";
import { resetHistory } from "./history";

const jobId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const workflow = { name: "reviewed", description: "Reviewed", nodes: {} };

function succeeded(db: ProjectDb, id: string, request: JobRequest): void {
  db.append([
    {
      jobId: id,
      type: "job.created",
      payload: { repositoryId: "repository", title: request.title, workflow, request, requestHash: jobRequestHash(request), parentJobId: null, baseBranch: "main", base: "a".repeat(40), target: "main", branch: `factory/${id}` },
    },
    { jobId: id, type: "job.state_changed", payload: { state: "succeeded", reason: null } },
  ]);
}

describe("imported history", () => {
  it("recomputes each stored request and its event hash when job ids are remapped", async () => {
    const db: ProjectDb = new ProjectDb(join(await tempDir(), "pecore.db"));
    try {
      succeeded(db, jobId, jobRequest({ key: jobId, title: "Legacy work", request: `Continue ${jobId}`, workflow: workflow.name }));
      resetHistory(db);
      const row = db.db.prepare("SELECT * FROM jobs").get() as JobRequestRow;
      const request = storedJobRequest(row);
      expect(row.id).not.toBe(jobId);
      expect(request.key).toBe(row.id);
      expect(request.request).toContain(row.id);
      expect(jobRequestHash(request)).toBe(row.request_hash);
      const event = db.events(row.id).find((event) => event.type === "job.created");
      expect(event?.payload).toMatchObject({ request, requestHash: row.request_hash });
    } finally {
      db.close();
    }
  });

  it("preserves workflow and definitions on job.recreated when job ids are remapped", async () => {
    const db: ProjectDb = new ProjectDb(join(await tempDir(), "pecore.db"));
    try {
      const request = jobRequest({ key: jobId, title: "Legacy work", request: "Old request", workflow: workflow.name });
      const definitions: JobDefinitions = {
        workflowHash: "a".repeat(64),
        nodes: {
          check: {
            definition: Node.parse({ name: "check", description: "Checks the old id", kind: "command", script: `echo ${jobId}`, outcomes: ["success"], filesAccess: "read", outcomeRules: [{ exitCode: 0, outcome: "success" }], timeoutSec: 30 }),
            sidecars: {},
            hash: "b".repeat(64),
          },
        },
      };
      const current = {
        name: workflow.name, description: "Reviewed", start: "check",
        nodes: { check: { use: "check", params: { value: jobId } } },
        edges: [], ends: [{ from: "check", on: "success", result: "succeeded" }],
      };
      db.append([
        {
          jobId,
          type: "job.created",
          payload: { repositoryId: "repository", title: request.title, workflow: current, definitions, request, requestHash: jobRequestHash(request), parentJobId: null, baseBranch: "main", base: "a".repeat(40), target: "main", branch: `factory/${jobId}` },
        },
        { jobId, type: "job.recreated", payload: { workflow: current, definitions } },
        { jobId, type: "job.state_changed", payload: { state: "succeeded", reason: null } },
      ]);
      resetHistory(db);
      const row = db.db.prepare("SELECT id FROM jobs").get() as { id: string };
      const recreated = db.events(row.id).find((event) => event.type === "job.recreated");
      expect(recreated?.type).toBe("job.recreated");
      if (recreated?.type !== "job.recreated") throw new Error("missing job.recreated");
      expect(recreated.payload.workflow).toMatchObject({ nodes: { check: { params: { value: jobId } } } });
      expect(recreated.payload.definitions.nodes.check?.definition).toMatchObject({ script: `echo ${jobId}` });
    } finally {
      db.close();
    }
  });

  it("rejects stored requests that are invalid or do not match their hash", async () => {
    const request = jobRequest({ key: jobId, title: "Legacy work", request: "Old request", workflow: workflow.name });
    const cases: [string, (db: ProjectDb) => void][] = [
      ["invalid JSON", (db) => db.db.prepare("UPDATE jobs SET job_request = ? WHERE id = ?").run("{", jobId)],
      ["invalid request", (db) => db.db.prepare("UPDATE jobs SET job_request = ? WHERE id = ?").run(JSON.stringify({ title: "" }), jobId)],
      ["wrong hash", (db) => db.db.prepare("UPDATE jobs SET request_hash = ? WHERE id = ?").run("0".repeat(64), jobId)],
      ["invalid hash", (db) => db.db.prepare("UPDATE jobs SET request_hash = ? WHERE id = ?").run("nope", jobId)],
    ];
    for (const [name, corrupt] of cases) {
      const db: ProjectDb = new ProjectDb(join(await tempDir(), `${name}.db`));
      try {
        succeeded(db, jobId, request);
        corrupt(db);
        expect(() => resetHistory(db), name).toThrow(InvalidArchive);
      } finally {
        db.close();
      }
    }
  });

  it("rejects a job whose repository ID is not a valid name or differs from its creation event", async () => {
    const request = jobRequest({ key: jobId, title: "Legacy work", request: "Old request", workflow: workflow.name });
    const cases: [string, string][] = [
      ["path", "../other"],
      ["too long", "a".repeat(25)],
      ["different repository", "other"],
    ];
    for (const [name, repositoryId] of cases) {
      const db: ProjectDb = new ProjectDb(join(await tempDir(), `${name}.db`));
      try {
        succeeded(db, jobId, request);
        db.db.prepare("UPDATE jobs SET repository_id = ? WHERE id = ?").run(repositoryId, jobId);
        expect(() => resetHistory(db), name).toThrow(InvalidArchive);
      } finally {
        db.close();
      }
    }
  });
});
