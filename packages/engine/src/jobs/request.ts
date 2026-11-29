import { JobRequest } from "@pecore/schemas";
import { definitionHash } from "../definitions/snapshot";

export type JobRequestFields = {
  key?: string;
  title: string;
  recipe?: string;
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
  recipe: string;
  ticket_id: string | null;
  order_key: string | null;
  base_branch: string;
  job_request?: string | null;
  request_hash?: string | null;
};

export function canonicalJobRequest(value: JobRequest): JobRequest {
  const request: JobRequest = JobRequest.parse(value);
  return {
    ...(request.attachmentIds !== undefined ? { attachmentIds: request.attachmentIds } : {}),
    ...(request.baseBranch !== undefined ? { baseBranch: request.baseBranch } : {}),
    dependsOn: request.dependsOn,
    key: request.key,
    ...(request.recipe !== undefined ? { recipe: request.recipe } : {}),
    request: request.request,
    ...(request.ticketId !== undefined ? { ticketId: request.ticketId } : {}),
    title: request.title,
  };
}

export function jobRequest(fields: JobRequestFields): JobRequest {
  return canonicalJobRequest(JobRequest.parse({
    key: fields.key ?? "job",
    title: fields.title,
    ...(fields.recipe !== undefined ? { recipe: fields.recipe } : {}),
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

function recipeName(value: string): string | null {
  try {
    const name = (JSON.parse(value) as { name?: unknown }).name;
    return typeof name === "string" && name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

export function storedJobRequest(row: JobRequestRow): JobRequest {
  if (row.job_request) return canonicalJobRequest(JobRequest.parse(JSON.parse(row.job_request)));
  const recipe = recipeName(row.recipe);
  return jobRequest({
    key: row.order_key ?? row.id,
    title: row.title,
    request: row.request.trim() ? row.request : row.title,
    ...(recipe !== null ? { recipe } : {}),
    ...(row.ticket_id !== null ? { ticketId: row.ticket_id } : {}),
    baseBranch: row.base_branch,
  });
}

export function storedRequestHash(row: JobRequestRow): string {
  return row.request_hash ?? jobRequestHash(storedJobRequest(row));
}
