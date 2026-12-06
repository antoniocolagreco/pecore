CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  project TEXT UNIQUE,
  session_id TEXT,
  session_key TEXT,
  context_tokens INTEGER,
  last_read_message_id TEXT,
  reported_until TEXT,
  instructions TEXT
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  context TEXT NOT NULL,
  state TEXT NOT NULL,
  error TEXT,
  order_id TEXT,
  order_project TEXT,
  reply_to TEXT,
  created_at INTEGER NOT NULL,
  sender TEXT
);
CREATE INDEX messages_chat ON messages(chat_id);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL
);
CREATE INDEX attachments_chat ON attachments(chat_id);
CREATE INDEX attachments_message ON attachments(message_id);

CREATE TABLE actions (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  target TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX actions_message ON actions(message_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target TEXT,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE agent_contexts (
  agent_id TEXT PRIMARY KEY,
  markdown TEXT NOT NULL
) STRICT;

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  user_name TEXT,
  job_limit INTEGER NOT NULL,
  agent_limit INTEGER NOT NULL,
  services_runtime TEXT,
  min_free_disk_gb REAL NOT NULL,
  pull_request_check_sec INTEGER NOT NULL,
  jobs_waiting_for_merge INTEGER NOT NULL,
  projects_folder TEXT NOT NULL
) STRICT;

CREATE TABLE ui_preferences (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('model', 'forge', 'service')),
  provider TEXT,
  connector TEXT,
  login TEXT,
  email TEXT,
  max_parallel INTEGER,
  forge TEXT,
  host TEXT,
  tool TEXT,
  user TEXT,
  author_name TEXT,
  author_email TEXT,
  service TEXT,
  aws_profile TEXT,
  site TEXT,
  enabled INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  account TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT
) STRICT;

CREATE TABLE tier_profiles (
  tier TEXT NOT NULL,
  position INTEGER NOT NULL,
  profile TEXT NOT NULL,
  PRIMARY KEY (tier, position)
) STRICT;

CREATE TABLE auto_setup_profiles (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  account TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT
) STRICT;

CREATE TABLE themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE theme_tokens (
  theme_id TEXT NOT NULL REFERENCES themes(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  color TEXT NOT NULL,
  PRIMARY KEY (theme_id, token)
) STRICT;

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('pm', 'agent')),
  name TEXT NOT NULL,
  account TEXT,
  model TEXT,
  effort TEXT,
  compaction_auto INTEGER,
  compaction_max INTEGER,
  color TEXT NOT NULL DEFAULT 'gray',
  card_id TEXT
) STRICT;

CREATE TABLE catalog_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  format TEXT NOT NULL
) STRICT;

CREATE TABLE catalog_nodes (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  icon TEXT,
  shipped INTEGER NOT NULL CHECK (shipped IN (0, 1)),
  timeout_sec INTEGER,
  retry INTEGER,
  prompt TEXT,
  tier TEXT,
  human_interface TEXT,
  skip_when_no_risk_snippets INTEGER NOT NULL DEFAULT 0 CHECK (skip_when_no_risk_snippets IN (0, 1)),
  agent_session TEXT CHECK (agent_session IN ('job', 'node', 'new')),
  account TEXT,
  agent_tracker_access TEXT CHECK (agent_tracker_access IN ('read', 'read-write')),
  agent_tracker_account TEXT,
  kind TEXT NOT NULL DEFAULT 'command' CHECK (kind IN ('command', 'agent', 'human'))
) STRICT;

CREATE TABLE catalog_node_lists (
  node TEXT NOT NULL REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  field TEXT NOT NULL,
  position INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (node, field, position)
) STRICT;

CREATE TABLE catalog_node_params (
  node TEXT NOT NULL REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (node, name)
) STRICT;

CREATE TABLE catalog_node_outputs (
  node TEXT NOT NULL REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  outcome TEXT NOT NULL,
  type TEXT NOT NULL,
  PRIMARY KEY (node, outcome)
) STRICT;

CREATE TABLE catalog_node_waits (
  node TEXT PRIMARY KEY REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  interval_sec INTEGER NOT NULL,
  timeout_sec INTEGER NOT NULL
);

CREATE TABLE catalog_commands (
  node TEXT NOT NULL REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  action TEXT NOT NULL,
  script TEXT,
  rule_field TEXT,
  PRIMARY KEY (node, action)
) STRICT;

CREATE TABLE catalog_command_args (
  node TEXT NOT NULL,
  action TEXT NOT NULL,
  position INTEGER NOT NULL,
  argument TEXT NOT NULL,
  PRIMARY KEY (node, action, position),
  FOREIGN KEY (node, action) REFERENCES catalog_commands(node, action) ON DELETE CASCADE
) STRICT;

CREATE TABLE catalog_probe_values (
  node TEXT NOT NULL,
  action TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('done', 'notDone')),
  position INTEGER NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (node, action, result, position),
  FOREIGN KEY (node, action) REFERENCES catalog_commands(node, action) ON DELETE CASCADE
) STRICT;

CREATE TABLE catalog_outcome_rules (
  node TEXT NOT NULL REFERENCES catalog_nodes(name) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  exit_code INTEGER,
  json_field TEXT,
  json_value TEXT CHECK (json_valid(json_value)),
  PRIMARY KEY (node, position)
) STRICT;

CREATE TABLE catalog_output_rules (
  node TEXT NOT NULL,
  action TEXT NOT NULL,
  output TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('file', 'stdoutJson', 'stdoutLastLine')),
  target TEXT NOT NULL,
  PRIMARY KEY (node, action, output),
  FOREIGN KEY (node, action) REFERENCES catalog_commands(node, action) ON DELETE CASCADE
) STRICT;

CREATE TABLE catalog_node_content (
  name TEXT PRIMARY KEY,
  language TEXT NOT NULL CHECK (language IN ('markdown', 'shell')),
  body TEXT NOT NULL,
  shipped INTEGER NOT NULL CHECK (shipped IN (0, 1))
) STRICT;

CREATE TABLE catalog_icons (
  name TEXT PRIMARY KEY,
  svg TEXT NOT NULL,
  shipped INTEGER NOT NULL CHECK (shipped IN (0, 1))
) STRICT;

CREATE TABLE catalog_workflows (
  name TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  icon TEXT,
  shipped INTEGER NOT NULL CHECK (shipped IN (0, 1)),
  start TEXT,
  has_ends INTEGER NOT NULL,
  has_layout INTEGER NOT NULL
) STRICT;

CREATE TABLE catalog_workflow_lists (
  workflow TEXT NOT NULL REFERENCES catalog_workflows(name) ON DELETE CASCADE,
  field TEXT NOT NULL,
  position INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (workflow, field, position)
) STRICT;

CREATE TABLE catalog_workflow_steps (
  workflow TEXT NOT NULL REFERENCES catalog_workflows(name) ON DELETE CASCADE,
  step TEXT NOT NULL,
  position INTEGER NOT NULL,
  node TEXT NOT NULL,
  has_params INTEGER NOT NULL,
  has_agent INTEGER NOT NULL,
  tier TEXT,
  has_provider_not INTEGER NOT NULL,
  agent_id TEXT,
  agent_session TEXT CHECK (agent_session IN ('job', 'node', 'new')),
  unblock_child_jobs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workflow, step)
) STRICT;

CREATE TABLE catalog_step_params (
  workflow TEXT NOT NULL,
  step TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (workflow, step, name),
  FOREIGN KEY (workflow, step) REFERENCES catalog_workflow_steps(workflow, step) ON DELETE CASCADE
) STRICT;

CREATE TABLE catalog_step_lists (
  workflow TEXT NOT NULL,
  step TEXT NOT NULL,
  field TEXT NOT NULL,
  position INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (workflow, step, field, position),
  FOREIGN KEY (workflow, step) REFERENCES catalog_workflow_steps(workflow, step) ON DELETE CASCADE
) STRICT;

CREATE TABLE catalog_workflow_edges (
  workflow TEXT NOT NULL REFERENCES catalog_workflows(name) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  source TEXT NOT NULL,
  outcome TEXT NOT NULL,
  target TEXT,
  result TEXT,
  max_rounds INTEGER,
  PRIMARY KEY (workflow, position)
) STRICT;

CREATE TABLE catalog_workflow_layout (
  workflow TEXT NOT NULL REFERENCES catalog_workflows(name) ON DELETE CASCADE,
  step TEXT NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  PRIMARY KEY (workflow, step)
) STRICT;

INSERT INTO chats (id) VALUES ('assistant');
