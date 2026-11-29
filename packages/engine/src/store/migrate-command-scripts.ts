import { argvShellScript, Node, upgradeLegacyNode } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { definitionHash } from "../definitions/snapshot";

type CommandRow = { node: string; script: string | null };
type ContentRow = { body: string; shipped: number };
type NodeEntry = { definition: unknown; sidecars?: Record<string, string>; hash?: string };
type Definitions = { nodes?: Record<string, NodeEntry> };

function convertNode(entry: NodeEntry): boolean {
  if (!entry.definition || typeof entry.definition !== "object" || !("kind" in entry.definition) || entry.definition.kind !== "command") return false;
  const parsed = Node.safeParse(upgradeLegacyNode(entry.definition, entry.sidecars ?? {}));
  if (!parsed.success || JSON.stringify(parsed.data) === JSON.stringify(entry.definition)) return false;
  entry.definition = parsed.data;
  if (typeof entry.hash === "string") entry.hash = definitionHash({ definition: parsed.data, sidecars: entry.sidecars ?? {} });
  return true;
}

function convertDefinitions(definitions: unknown): boolean {
  const snapshot: Definitions | null = definitions && typeof definitions === "object" ? definitions as Definitions : null;
  if (!snapshot?.nodes) return false;
  let changed: boolean = false;
  for (const entry of Object.values(snapshot.nodes)) {
    if (convertNode(entry)) changed = true;
  }
  return changed;
}

function migrateJobs(db: Database.Database): void {
  const events = db.prepare<[], { id: string; type: string; payload: string }>(
    "SELECT id, type, payload FROM events WHERE type IN ('job.created', 'job.definitions_saved') ORDER BY id",
  ).all();
  const save = db.prepare("UPDATE events SET payload = ? WHERE id = ?");
  for (const event of events) {
    const payload = JSON.parse(event.payload) as { definitions?: unknown };
    const changed: boolean = event.type === "job.created" ? convertDefinitions(payload.definitions) : convertDefinitions(payload);
    if (changed) save.run(JSON.stringify(payload), event.id);
  }
}

function hasTable(db: Database.Database, name: string): boolean {
  return db.prepare<[string], string>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?").pluck().get(name) !== undefined;
}

export function migrateCommandScripts(db: Database.Database, sql: string, project: boolean): void {
  if (hasTable(db, "catalog_commands") && hasTable(db, "catalog_nodes")) {
    const rows = db.prepare<[], CommandRow>(`
      SELECT command.node, command.script FROM catalog_commands command
      JOIN catalog_nodes node ON node.name = command.node
      WHERE command.action = 'command' AND node.kind = 'command'
    `).all();
    const content = db.prepare<[string], ContentRow>("SELECT body, shipped FROM catalog_node_content WHERE name = ?");
    const args = db.prepare<[string], string>(
      "SELECT argument FROM catalog_command_args WHERE node = ? AND action = 'command' ORDER BY position",
    ).pluck();
    const save = db.prepare("UPDATE catalog_commands SET script = ? WHERE node = ? AND action = 'command'");
    const clear = db.prepare("DELETE FROM catalog_command_args WHERE node = ? AND action = 'command'");
    const own = db.prepare("UPDATE catalog_nodes SET shipped = 0 WHERE name = ?");
    const consumed: Set<string> = new Set();
    for (const { node, script } of rows) {
      if (script === null) {
        const argv: string[] = args.all(node);
        if (argv.length) save.run(argvShellScript(argv), node);
      } else if (/^[A-Za-z0-9._-]+\.sh$/.test(script)) {
        const body: ContentRow | undefined = content.get(script);
        if (body !== undefined) {
          save.run(body.body, node);
          consumed.add(script);
          if (body.shipped === 0) own.run(node);
        }
      }
      clear.run(node);
    }
    const referenced = db.prepare<[string], string>("SELECT node FROM catalog_commands WHERE script = ? LIMIT 1");
    const remove = db.prepare("DELETE FROM catalog_node_content WHERE name = ?");
    for (const name of consumed) if (referenced.get(name) === undefined) remove.run(name);
  }
  if (project && hasTable(db, "events")) migrateJobs(db);
  db.exec(sql);
}
