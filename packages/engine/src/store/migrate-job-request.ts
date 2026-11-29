import type { JobRequest } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { jobRequestHash, storedJobRequest } from "../jobs/request";
import type { JobRequestRow } from "../jobs/request";

export function migrateJobRequest(db: Database.Database, sql: string): void {
  const columns: Set<string> = new Set(db.prepare<[], string>("SELECT name FROM pragma_table_info('jobs')").pluck().all());
  if (!columns.has("job_request") && !columns.has("request_hash")) db.exec(sql);
  else {
    if (!columns.has("job_request")) db.exec("ALTER TABLE jobs ADD COLUMN job_request TEXT");
    if (!columns.has("request_hash")) db.exec("ALTER TABLE jobs ADD COLUMN request_hash TEXT");
  }
  const rows = db.prepare("SELECT id, title, request, recipe, ticket_id, order_key, base_branch, job_request, request_hash FROM jobs WHERE job_request IS NULL OR request_hash IS NULL").all() as JobRequestRow[];
  const update = db.prepare("UPDATE jobs SET job_request = @jobRequest, request_hash = @requestHash WHERE id = @id");
  for (const row of rows) {
    let request: JobRequest;
    try {
      request = storedJobRequest(row);
    } catch {
      continue;
    }
    update.run({ id: row.id, jobRequest: JSON.stringify(request), requestHash: jobRequestHash(request) });
  }
}
