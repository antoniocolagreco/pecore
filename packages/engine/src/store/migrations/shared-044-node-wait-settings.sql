CREATE TABLE IF NOT EXISTS catalog_node_waits (
  node TEXT PRIMARY KEY REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  interval_sec INTEGER NOT NULL,
  timeout_sec INTEGER NOT NULL
);
