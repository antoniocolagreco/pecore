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

export function migrateLegacyTrackerNodes(db: Database.Database, sql: string): void {
  const hasNodes: boolean = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog_nodes'").get() !== undefined;
  if (hasNodes) {
    const catalog: Catalog = new Catalog(db);
    const recipes = db.prepare<[string], string>("SELECT DISTINCT recipe FROM catalog_recipe_steps WHERE node = ?").pluck();
    for (const name of legacyTrackerNodes) {
      for (const recipe of recipes.all(name)) catalog.delete("recipes", recipe);
      const node: Node | null = catalog.node(name);
      if (!node) continue;
      catalog.delete("nodes", name);
      if (node.kind !== "agent") continue;
      const used: boolean = db.prepare<[string]>("SELECT 1 FROM catalog_nodes WHERE prompt = ? LIMIT 1").get(node.prompt) !== undefined;
      if (!used) catalog.delete("node_content", node.prompt);
    }
  }
  db.exec(sql);
}
