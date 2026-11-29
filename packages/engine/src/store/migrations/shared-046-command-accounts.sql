UPDATE catalog_commands
SET script = (SELECT repository_script FROM catalog_nodes WHERE name = node)
WHERE action = 'command' AND node IN (SELECT name FROM catalog_nodes WHERE kind = 'repository' AND repository_script IS NOT NULL);

ALTER TABLE catalog_nodes ADD COLUMN next_kind TEXT NOT NULL DEFAULT 'command' CHECK (next_kind IN ('command', 'agent', 'human'));
UPDATE catalog_nodes SET next_kind = CASE kind WHEN 'repository' THEN 'command' ELSE kind END;
ALTER TABLE catalog_nodes DROP COLUMN kind;
ALTER TABLE catalog_nodes RENAME COLUMN next_kind TO kind;
ALTER TABLE catalog_nodes RENAME COLUMN repository_account TO account;
ALTER TABLE catalog_nodes DROP COLUMN repository_script;

DELETE FROM catalog_recipe_lists WHERE field = 'ciChecks';
ALTER TABLE catalog_recipes DROP COLUMN ci_after;
ALTER TABLE catalog_recipes DROP COLUMN ci_on;
ALTER TABLE catalog_recipes DROP COLUMN ci_interval_sec;
ALTER TABLE catalog_recipes DROP COLUMN ci_timeout_sec;
ALTER TABLE catalog_recipes DROP COLUMN ci_max_corrections;
