import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { JobRequest } from "@pecore/schemas";
import { definitionHash } from "../definitions/snapshot";
import { jobRequest, jobRequestHash } from "./request";

describe("JobRequest", () => {
  it("canonicalizes the request and hashes exactly what is stored", () => {
    const request = jobRequest({ key: "job", title: "Fix login", request: "Keep the workspace.", workflow: "reviewed" });
    const reordered = JobRequest.parse({ dependsOn: [], request: "Keep the workspace.", title: "Fix login", workflow: "reviewed", key: "job" });
    expect(request).toEqual({ key: "job", title: "Fix login", workflow: "reviewed", request: "Keep the workspace.", dependsOn: [] });
    expect(jobRequestHash(reordered)).toBe(definitionHash(request));
    expect(jobRequestHash(request)).toBe(createHash("sha256").update(JSON.stringify(request)).digest("hex"));
  });
});
