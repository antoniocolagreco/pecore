import { monotonicFactory } from "ulid";
import { hasCommandAccount, minimumWaitIntervalSec, Node, Recipe, upgradeLegacyNode } from "@pecore/schemas";
import type { JobDefinitions, RecipeInput, StoredEvent } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { chooseCheckCi, migrateCiRecipe } from "../definitions/check-ci";
import type { LegacyCiSetting } from "../definitions/check-ci";
import { definitionHash } from "../definitions/snapshot";
import { subjectHash } from "../runners/human";
import { Catalog } from "./catalog";

type Job = { id: string; recipe: string; state: string; waiting_reason: string | null; failure_reason: string | null };
type Snapshot = JobDefinitions;
type LegacyRecipe = RecipeInput & { ci?: LegacyCiSetting };
type LegacyCheck = Extract<StoredEvent, { type: "job.ci_check" }>["payload"];
type EventRow = { id: string; type: string; payload: string; at: number };
type MigratedRecipe = ReturnType<typeof migrateCiRecipe>;
const ulid = monotonicFactory();

function migrateSnapshot(snapshot: Snapshot, recipeHash: string, installed: Snapshot["nodes"], replace: boolean): void {
  for (const [name, entry] of Object.entries(snapshot.nodes)) {
    const legacy = entry.definition as { kind?: string };
    if (legacy.kind !== "repository") continue;
    const definition = Node.parse(upgradeLegacyNode(entry.definition, entry.sidecars));
    snapshot.nodes[name] = { ...entry, definition, hash: definitionHash({ definition, sidecars: entry.sidecars }) };
  }
  Object.assign(snapshot.nodes, installed);
  if (replace) {
    delete snapshot.nodes["wait-for-ci"];
    snapshot.recipeHash = recipeHash;
  }
}

function migrateHistory(db: Database.Database, job: Job, migrated: MigratedRecipe, old: LegacyRecipe): void {
  const update = db.prepare("UPDATE events SET payload = ? WHERE id = ?");
  const jobEvents = db.prepare<[string], EventRow>(
    "SELECT id, type, payload, at FROM events WHERE job_id = ? AND type IN ('node_run.created', 'queue.added', 'job.ci_check') ORDER BY id",
  ).all(job.id);
  const saveRun = db.prepare("UPDATE node_runs SET via_edge = ? WHERE id = ?");
  const saveQueue = db.prepare("UPDATE human_queue SET subject = ?, subject_hash = ? WHERE id = ?");
  let lastCheck: (LegacyCheck & { at: number }) | undefined;
  for (const event of jobEvents) {
    if (event.type === "node_run.created") {
      const payload = JSON.parse(event.payload) as { nodeRunId: string; viaEdge: number | null };
      if (payload.viaEdge === null) continue;
      const index: number | null = migrated.edgeMap.get(payload.viaEdge) ?? null;
      if (index === payload.viaEdge) continue;
      saveRun.run(index, payload.nodeRunId);
      update.run(JSON.stringify({ ...payload, viaEdge: index }), event.id);
    } else if (event.type === "queue.added") {
      const payload = JSON.parse(event.payload) as { itemId: string; kind: string; subject: { edge?: number; cap?: string }; subjectHash: string };
      if (payload.kind !== "round-limit" || payload.subject.cap !== "maxRounds" || payload.subject.edge === undefined) continue;
      const index: number | null = migrated.edgeMap.get(payload.subject.edge) ?? null;
      if (index === payload.subject.edge) continue;
      const subject = { ...payload.subject, edge: index };
      const hash: string = subjectHash(subject);
      saveQueue.run(JSON.stringify(subject), hash, payload.itemId);
      update.run(JSON.stringify({ ...payload, subject, subjectHash: hash }), event.id);
    } else if (migrated.checkStep) {
      const check = JSON.parse(event.payload) as LegacyCheck;
      lastCheck = { ...check, at: event.at };
      if (check.log) update.run(JSON.stringify({ ...check, step: migrated.checkStep }), event.id);
    }
  }
  if (!migrated.checkStep || !old.ci) return;
  const step: string = migrated.checkStep;
  const ci = old.ci;
  const now: number = Date.now();
  const insertEvent = db.prepare("INSERT INTO events (id, job_id, type, payload, at) VALUES (?, ?, ?, ?, ?)");
  const append = (type: string, payload: unknown): void => { insertEvent.run(ulid(now), job.id, type, JSON.stringify(payload), now); };
  for (const itemId of db.prepare<[string], string>(
    "SELECT id FROM human_queue WHERE job_id = ? AND kind = 'ci-head' AND state = 'open'",
  ).pluck().all(job.id)) {
    db.prepare("UPDATE human_queue SET state = 'cancelled', resolved_at = ? WHERE id = ?").run(now, itemId);
    append("queue.resolved", { itemId, state: "cancelled", choice: null, note: null });
  }
  const wasWaiting: boolean = job.state === "waiting" && (job.waiting_reason === "ci" || job.waiting_reason === "ci_head");
  if (!wasWaiting && job.state !== "paused") return;
  const latest = db.prepare<[string], { id: string; node: string; outcome: string | null }>(
    "SELECT id, node, outcome FROM node_runs WHERE job_id = ? ORDER BY rowid DESC LIMIT 1",
  ).get(job.id);
  if (!lastCheck || latest?.id !== lastCheck.runId || latest.node !== ci.after || latest.outcome !== ci.on) {
    if (wasWaiting) {
      db.prepare("UPDATE jobs SET state = 'paused', waiting_reason = 'quit' WHERE id = ?").run(job.id);
      append("job.state_changed", { state: "paused", reason: "quit" });
    }
    return;
  }
  const viaEdge: number = migrated.recipe.edges.findIndex(({ from, on }) => from === ci.after && on === ci.on);
  const nodeRunId: string = `${job.id}/${step}#0`;
  const deadline: number = lastCheck.deadline;
  const outcome: string | null = lastCheck.result === "pending" ? null : migratedCiOutcome(lastCheck.result);
  const interval: number = Math.max(minimumWaitIntervalSec.command, ci.intervalSec) * 1000;
  const resetAt: number = Math.min(deadline, Math.max(lastCheck.nextCheck, lastCheck.at + interval));
  append("node_run.created", { nodeRunId, node: step, round: 0, viaEdge });
  append("node_run.wait_started", { nodeRunId, deadline });
  if (outcome === null) {
    db.prepare(`INSERT INTO node_runs (id, job_id, node, round, via_edge, state, waiting_reason, reset_at, wait_deadline_at)
      VALUES (?, ?, ?, 0, ?, 'waiting', 'node_wait', ?, ?)`).run(nodeRunId, job.id, step, viaEdge, resetAt, deadline);
    append("node_run.state_changed", { nodeRunId, state: "waiting", waitingReason: "node_wait", resetAt });
  } else {
    db.prepare(`INSERT INTO node_runs (id, job_id, node, round, via_edge, state, outcome, ended_at, wait_deadline_at)
      VALUES (?, ?, ?, 0, ?, 'completed', ?, ?, ?)`).run(nodeRunId, job.id, step, viaEdge, outcome, lastCheck.at, deadline);
    append("node_run.completed", { nodeRunId, outcome, filesHashBefore: null, filesHashAfter: null, artifacts: [] });
  }
  if (wasWaiting) {
    const state: string = outcome === null ? "waiting" : "paused";
    const reason: string = outcome === null ? "node_wait" : "quit";
    db.prepare("UPDATE jobs SET state = ?, waiting_reason = ? WHERE id = ?").run(state, reason, job.id);
    append("job.state_changed", { state, reason });
  }
}

function migratedCiOutcome(outcome: string): string {
  if (outcome === "ci_passed") return "success";
  return outcome === "ci_timeout" ? "timeout" : "failure";
}

function migrateJobs(db: Database.Database, catalog: Catalog): void {
  const snapshots = db.prepare<[string], EventRow>(
    "SELECT id, type, payload, at FROM events WHERE job_id = ? AND type IN ('job.created', 'job.definitions_saved') ORDER BY id",
  );
  const saveEvent = db.prepare("UPDATE events SET payload = ? WHERE id = ?");
  const saveJob = db.prepare("UPDATE jobs SET recipe = ?, failure_reason = ? WHERE id = ?");
  for (const job of db.prepare<[], Job>("SELECT id, recipe, state, waiting_reason, failure_reason FROM jobs").all()) {
    const old = JSON.parse(job.recipe) as LegacyRecipe;
    const { ci, ...recipe } = old;
    const events = snapshots.all(job.id).map((event) => {
      const payload = JSON.parse(event.payload) as Snapshot | { recipe: LegacyRecipe; definitions?: Snapshot };
      const snapshot: Snapshot | undefined = "recipe" in payload ? payload.definitions : payload;
      return { id: event.id, payloadText: event.payload, payload, snapshot };
    });
    const installed: Snapshot["nodes"] = {};
    const used: Snapshot["nodes"] = Object.assign({}, ...events.map(({ snapshot }) => snapshot?.nodes ?? {}));
    const hasSnapshot: boolean = events.some(({ snapshot }) => snapshot !== undefined);
    const needsRewrite: boolean = ci !== undefined || Object.values(recipe.nodes ?? {}).some(({ use }) => use === "wait-for-ci");
    const migrated: MigratedRecipe | undefined = !needsRewrite ? undefined : migrateCiRecipe(Recipe.parse(recipe), (config) => {
      const definition = chooseCheckCi((name) => installed[name]?.definition ?? used[name]?.definition ?? catalog.node(name), config);
      const sidecars: Record<string, string> = {};
      installed[definition.name] = { definition, sidecars, hash: definitionHash({ definition, sidecars }) };
      if (Object.keys(used).length === 0 && !catalog.node(definition.name)) catalog.saveNode(definition);
      return definition.name;
    }, ci, true);
    const hash: string = migrated ? definitionHash(migrated.recipe) : "";
    if (migrated?.changed) {
      const reason: string | null = job.failure_reason;
      const mapped: string | null = ci && migrated.checkStep && reason?.startsWith(`${ci.after}:ci_`)
        ? `${migrated.checkStep}:${migratedCiOutcome(reason.split(":")[1]!)}`
        : reason;
      saveJob.run(JSON.stringify(migrated.recipe), mapped, job.id);
      migrateHistory(db, job, migrated, old);
    }
    for (const { id, payloadText, payload, snapshot } of events) {
      if ("recipe" in payload && migrated?.changed) payload.recipe = migrated.recipe;
      if (snapshot) migrateSnapshot(snapshot, hash, installed, migrated?.changed ?? false);
      const updated: string = JSON.stringify(payload);
      if (updated !== payloadText) saveEvent.run(updated, id);
    }
    if (!hasSnapshot && migrated?.changed && Object.keys(installed).length > 0) {
      const now: number = Date.now();
      db.prepare("INSERT INTO events (id, job_id, type, payload, at) VALUES (?, ?, 'job.definitions_saved', ?, ?)")
        .run(ulid(now), job.id, JSON.stringify({ recipeHash: hash, nodes: installed }), now);
    }
  }
}

export function migrateAccountCommands(db: Database.Database, sql: string, project: boolean): void {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'catalog_nodes' AND type = 'table'").get()) return;
  const legacySchema: boolean = db.prepare("SELECT 1 FROM pragma_table_info('catalog_nodes') WHERE name = 'repository_script'").get() !== undefined;
  const legacy = new Catalog(db);
  const approved: string[] = db.prepare<[], string>(
    "SELECT name FROM catalog_nodes WHERE kind = 'repository' AND chat_approved_hash IS NOT NULL",
  ).pluck().all().filter((name) => legacy.chatNode(name)?.approved);
  const recipes = legacy.names("recipes").map((name) => ({
    recipe: legacy.recipe(name)!, ci: legacy.legacyRecipeCi(name),
    shipped: db.prepare<[string], number>("SELECT shipped FROM catalog_recipes WHERE name = ?").pluck().get(name) === 1,
  }));
  if (legacySchema) db.exec(sql);
  const catalog = new Catalog(db);
  const wait = catalog.node("wait-for-ci");
  const install = (ci?: LegacyCiSetting): string => {
    const node = chooseCheckCi((name) => catalog.node(name), ci);
    if (!catalog.node(node.name)) catalog.saveNode(node, !ci && node.name === "check-ci");
    return node.name;
  };
  if (hasCommandAccount(wait)) {
    install();
    catalog.delete("nodes", wait.name);
  }
  for (const { recipe, ci, shipped } of recipes) {
    const migrated: MigratedRecipe = migrateCiRecipe(recipe, install, ci);
    if (migrated.changed) catalog.saveRecipe(migrated.recipe, shipped);
  }
  for (const name of approved) {
    const entry = catalog.chatNode(name);
    if (entry) catalog.approveChatNode(name, entry.hash);
  }
  if (project) migrateJobs(db, catalog);
}
