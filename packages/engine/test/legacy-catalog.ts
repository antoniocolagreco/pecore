import type Database from "better-sqlite3";

export function restoreAccountColumns(db: Database.Database): void {
  if (db.prepare("SELECT 1 FROM pragma_table_info('catalog_nodes') WHERE name = 'repository_account'").get()) return;
  db.exec(`ALTER TABLE catalog_nodes ADD COLUMN old_kind TEXT NOT NULL DEFAULT 'command' CHECK (old_kind IN ('command', 'agent', 'human', 'repository'));
    UPDATE catalog_nodes SET old_kind = CASE WHEN account IS NOT NULL THEN 'repository' ELSE kind END;
    ALTER TABLE catalog_nodes DROP COLUMN kind;
    ALTER TABLE catalog_nodes RENAME COLUMN old_kind TO kind;
    ALTER TABLE catalog_nodes RENAME COLUMN account TO repository_account;
    ALTER TABLE catalog_nodes ADD COLUMN repository_script TEXT;
    UPDATE catalog_nodes SET repository_script = (SELECT script FROM catalog_commands WHERE node = name AND action = 'command')
      WHERE kind = 'repository';
    ALTER TABLE catalog_recipes ADD COLUMN ci_after TEXT;
    ALTER TABLE catalog_recipes ADD COLUMN ci_on TEXT;
    ALTER TABLE catalog_recipes ADD COLUMN ci_interval_sec INTEGER;
    ALTER TABLE catalog_recipes ADD COLUMN ci_timeout_sec INTEGER;
    ALTER TABLE catalog_recipes ADD COLUMN ci_max_corrections INTEGER`);
}
