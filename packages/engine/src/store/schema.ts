import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";

export type SchemaName = "chats" | "pecore";

const schemaDir: string = fileURLToPath(new URL("./schema/", import.meta.url));

export function createSchema(db: Database.Database, name: SchemaName): void {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) return;
  db.transaction(() => db.exec(readFileSync(schemaDir + name + ".sql", "utf8")))();
}
