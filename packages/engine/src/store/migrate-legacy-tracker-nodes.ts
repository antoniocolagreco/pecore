import type { Node } from "@pecore/schemas";
import type Database from "better-sqlite3";
import { Catalog } from "./catalog";

const legacyTrackerNodes: readonly string[] = [
  "github-ticket-search",
  "github-ticket-read",
  "github-issue-comment",
  "gitlab-ticket-search",
  "gitlab-ticket-read",
  "gitlab-issue-comment",
  "jira-ticket-search",
  "jira-ticket-read",
  "jira-issue-comment",
  "jira-mcp-ticket-search",
  "jira-mcp-ticket-read",
  "jira-mcp-issue-comment",
];

function remove(catalog: Catalog, node: Node): void {
  catalog.delete("nodes", node.name);
  if (node.kind !== "agent") return;
  const used: string | undefined = catalog.db.prepare<[string], string>("SELECT name FROM catalog_nodes WHERE prompt = ? LIMIT 1").pluck().get(node.prompt);
  if (used === undefined) catalog.delete("node_content", node.prompt);
}

export function migrateLegacyTrackerNodes(db: Database.Database, sql: string): void {
  const hasNodes: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_nodes'").get() !== undefined;
  if (!hasNodes) {
    db.exec(sql);
    return;
  }
  const catalog: Catalog = new Catalog(db);
  const unused = db.prepare<[string], string>("SELECT 1 FROM catalog_recipe_steps WHERE node = ? LIMIT 1").pluck();
  for (const name of legacyTrackerNodes) {
    if (unused.get(name) !== undefined) continue;
    const node: Node | null = catalog.node(name);
    if (node) remove(catalog, node);
  }
  db.exec(sql);
}
