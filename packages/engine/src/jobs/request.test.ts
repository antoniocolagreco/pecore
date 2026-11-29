import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JobRequest } from "@pecore/schemas";
import { tempDir } from "../../test/tmp";
import { definitionHash } from "../definitions/snapshot";
import { ProjectDb } from "../store/project-db";
import { jobRequest, jobRequestHash, storedJobRequest, storedRequestHash } from "./request";
import type { JobRequestRow } from "./request";

describe("JobRequest", () => {
  it("canonicalizes the request and hashes exactly what is stored", () => {
    const request = jobRequest({ key: "job", title: "Fix login", request: "Keep the workspace.", recipe: "reviewed" });
    const reordered = JobRequest.parse({ dependsOn: [], request: "Keep the workspace.", title: "Fix login", recipe: "reviewed", key: "job" });
    expect(request).toEqual({ key: "job", title: "Fix login", recipe: "reviewed", request: "Keep the workspace.", dependsOn: [] });
    expect(jobRequestHash(reordered)).toBe(definitionHash(request));
    expect(jobRequestHash(request)).toBe(createHash("sha256").update(JSON.stringify(request)).digest("hex"));
  });

  it("loads a job created before JobRequest storage", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const jobId: string = "01LEGACYJOB000000000000000";
    const created = new ProjectDb(path);
    created.append([{
      jobId,
      type: "job.created",
      payload: { title: "Legacy work", recipe: { name: "reviewed" }, request: "Old request", ticketId: "42", parentJobId: null, baseBranch: "main", base: null, target: "main", branch: `factory/${jobId}` },
    }]);
    created.close();
    const reopened = new ProjectDb(path);
    try {
      const row = reopened.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRequestRow;
      expect(storedJobRequest(row)).toEqual({ key: jobId, title: "Legacy work", recipe: "reviewed", request: "Old request", ticketId: "42", dependsOn: [], baseBranch: "main" });
      expect(storedRequestHash(row)).toBe(jobRequestHash(storedJobRequest(row)));
    } finally {
      reopened.close();
    }
  });

  it("migrates a version-47 job to a stored request and hash", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const jobId: string = "01LEGACYJOB000000000000000";
    const old = new ProjectDb(path);
    old.append([{
      jobId,
      type: "job.created",
      payload: { title: "Legacy work", recipe: { name: "reviewed" }, request: "Old request", ticketId: "42", parentJobId: null, baseBranch: "main", base: null, target: "main", branch: `factory/${jobId}` },
    }]);
    old.db.exec("ALTER TABLE jobs DROP COLUMN job_request; ALTER TABLE jobs DROP COLUMN request_hash; UPDATE schema_version SET version = 47");
    old.close();
    const migrated = new ProjectDb(path);
    try {
      expect(migrated.version()).toBeGreaterThanOrEqual(48);
      const row = migrated.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as JobRequestRow;
      const request = storedJobRequest(row);
      expect(request).toEqual({ key: jobId, title: "Legacy work", recipe: "reviewed", request: "Old request", ticketId: "42", dependsOn: [], baseBranch: "main" });
      expect(row.job_request).toBe(JSON.stringify(request));
      expect(row.request_hash).toBe(jobRequestHash(request));
      expect(storedRequestHash(row)).toBe(jobRequestHash(request));
    } finally {
      migrated.close();
    }
  });

  it("opens a database whose legacy job cannot form a request", async () => {
    const path: string = join(await tempDir(), "pecore.db");
    const jobId: string = "01BROKENJOB00000000000000";
    const old = new ProjectDb(path);
    old.append([{
      jobId,
      type: "job.created",
      payload: { title: "", recipe: { name: "reviewed" }, request: "", parentJobId: null, baseBranch: "main", base: null, target: "main", branch: `factory/${jobId}` },
    }]);
    old.db.exec("ALTER TABLE jobs DROP COLUMN job_request; ALTER TABLE jobs DROP COLUMN request_hash; UPDATE schema_version SET version = 47");
    old.close();
    const migrated = new ProjectDb(path);
    try {
      const row = migrated.db.prepare("SELECT job_request, request_hash FROM jobs WHERE id = ?").get(jobId) as { job_request: string | null; request_hash: string | null };
      expect(row).toEqual({ job_request: null, request_hash: null });
    } finally {
      migrated.close();
    }
  });
});
