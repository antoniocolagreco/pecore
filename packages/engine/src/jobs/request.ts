import { JobRequest } from "@pecore/schemas";
import { definitionHash } from "../definitions/snapshot";

export type JobRequestFields = {
  key?: string;
  title: string;
  workflow?: string;
  repositoryId?: string;
  request: string;
  ticketId?: string;
  dependsOn?: string[];
  baseBranch?: string;
  attachmentIds?: string[];
};

export type JobRequestRow = {
  id: string;
  title: string;
  request: string;
  workflow: string;
  ticket_id: string | null;
  order_key: string | null;
  base_branch: string;
  job_request: string | null;
  request_hash: string | null;
};

export function canonicalJobRequest(value: JobRequest): JobRequest {
  const request: JobRequest = JobRequest.parse(value);
  return {
    ...(request.attachmentIds !== undefined ? { attachmentIds: request.attachmentIds } : {}),
    ...(request.baseBranch !== undefined ? { baseBranch: request.baseBranch } : {}),
    dependsOn: request.dependsOn,
    key: request.key,
    ...(request.repositoryId !== undefined ? { repositoryId: request.repositoryId } : {}),
    request: request.request,
    ...(request.ticketId !== undefined ? { ticketId: request.ticketId } : {}),
    title: request.title,
    ...(request.workflow !== undefined ? { workflow: request.workflow } : {}),
  };
}

export function jobRequest(fields: JobRequestFields): JobRequest {
  return canonicalJobRequest(JobRequest.parse({
    key: fields.key ?? "job",
    title: fields.title,
    ...(fields.workflow !== undefined ? { workflow: fields.workflow } : {}),
    ...(fields.repositoryId !== undefined ? { repositoryId: fields.repositoryId } : {}),
    request: fields.request,
    ...(fields.ticketId !== undefined ? { ticketId: fields.ticketId } : {}),
    dependsOn: fields.dependsOn ?? [],
    ...(fields.baseBranch !== undefined ? { baseBranch: fields.baseBranch } : {}),
    ...(fields.attachmentIds !== undefined ? { attachmentIds: fields.attachmentIds } : {}),
  }));
}

export function jobRequestHash(request: JobRequest): string {
  return definitionHash(canonicalJobRequest(request));
}

function stored(row: JobRequestRow, column: "job_request" | "request_hash"): string {
  const value: string | null = row[column];
  if (value === null) throw new Error(`job ${row.id} has no stored ${column}`);
  return value;
}

export function storedJobRequest(row: JobRequestRow): JobRequest {
  return canonicalJobRequest(JobRequest.parse(JSON.parse(stored(row, "job_request"))));
}

export function storedRequestHash(row: JobRequestRow): string {
  return stored(row, "request_hash");
}
