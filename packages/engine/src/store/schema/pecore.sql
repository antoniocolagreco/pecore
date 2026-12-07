CREATE TABLE events (
  id TEXT PRIMARY KEY,
  job_id TEXT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX events_job ON events (job_id);
CREATE INDEX events_order ON events (json_extract(payload, '$.orderId'), id) WHERE type LIKE 'order.%';

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  repository_id TEXT NOT NULL,
  title TEXT NOT NULL,
  workflow TEXT NOT NULL,
  state TEXT NOT NULL,
  waiting_reason TEXT,
  failure_reason TEXT,
  parent_job_id TEXT,
  base_branch TEXT NOT NULL,
  base TEXT,
  old_base TEXT,
  target TEXT NOT NULL,
  branch TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  merged_at INTEGER,
  pull_request_url TEXT,
  pull_request_state TEXT,
  restart_count INTEGER NOT NULL DEFAULT 0,
  restart_pending INTEGER NOT NULL DEFAULT 0,
  completion_pending INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  order_id TEXT,
  order_key TEXT,
  request TEXT NOT NULL DEFAULT '',
  ticket_id TEXT,
  job_request TEXT,
  request_hash TEXT
);
CREATE INDEX jobs_state ON jobs (state);
CREATE INDEX jobs_parent ON jobs (parent_job_id);
CREATE UNIQUE INDEX jobs_order_key ON jobs (order_id, order_key);

CREATE TABLE node_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  node TEXT NOT NULL,
  round INTEGER NOT NULL,
  via_edge INTEGER,
  restart INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  outcome TEXT,
  waiting_reason TEXT,
  reset_at INTEGER,
  queue_item_id TEXT,
  auth_account TEXT,
  auth_kind TEXT,
  failure_reason TEXT,
  files_hash_before TEXT,
  files_hash_after TEXT,
  git_before TEXT,
  pgid INTEGER,
  started_at INTEGER,
  ended_at INTEGER,
  wait_deadline_at INTEGER
);
CREATE INDEX node_runs_job ON node_runs (job_id);

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  node_run_id TEXT NOT NULL,
  profile TEXT,
  connector TEXT,
  harness_version TEXT,
  connector_version TEXT,
  model TEXT,
  account TEXT,
  session_id TEXT,
  resumed INTEGER,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0,
  cost REAL,
  end_reason TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  log_omitted INTEGER NOT NULL DEFAULT 0 CHECK (log_omitted IN (0, 1)),
  agent_id TEXT,
  agent_session TEXT CHECK (agent_session IN ('job', 'node', 'new'))
);
CREATE INDEX attempts_node_run ON attempts (node_run_id);

CREATE TABLE attempt_logs (
  attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'err', 'cmd')),
  at INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (direction IN ('err', 'cmd') OR json_valid(payload)),
  PRIMARY KEY (attempt_id, sequence)
) STRICT;

CREATE TABLE human_queue (
  id TEXT PRIMARY KEY,
  job_id TEXT,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  choices TEXT NOT NULL,
  choice TEXT,
  note TEXT,
  escalated_at INTEGER,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX human_queue_state ON human_queue (state);

CREATE TABLE tickets_seen (
  source TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  order_id TEXT,
  state TEXT NOT NULL DEFAULT 'received'
    CHECK (state IN ('received', 'confirming', 'handed', 'asking', 'planned', 'done', 'dropped')),
  PRIMARY KEY (source, ticket_id)
);
CREATE UNIQUE INDEX tickets_seen_order ON tickets_seen (order_id);

CREATE TABLE artifacts (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  run TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  files_hash TEXT,
  content BLOB NOT NULL,
  PRIMARY KEY (job_id, run, name, type)
);

CREATE TABLE project_definition (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pm_name TEXT,
  pm_color TEXT,
  pm_agent_id TEXT,
  tracker_provider TEXT,
  tracker_account TEXT,
  uses_templates INTEGER NOT NULL CHECK (uses_templates IN (0, 1)),
  has_variables INTEGER NOT NULL CHECK (has_variables IN (0, 1)),
  has_credentials INTEGER NOT NULL CHECK (has_credentials IN (0, 1)),
  has_workflow_knowledge INTEGER NOT NULL CHECK (has_workflow_knowledge IN (0, 1))
) STRICT;

CREATE TABLE project_repositories (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  remote_url TEXT,
  remote_account TEXT,
  folder TEXT,
  base_branch TEXT NOT NULL,
  update_branches TEXT NOT NULL CHECK (update_branches IN ('rebase', 'merge')),
  create_repo TEXT,
  services TEXT,
  CHECK ((remote_url IS NULL) = (remote_account IS NULL))
) STRICT;

CREATE TABLE project_workflows (
  position INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE project_variables (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;

CREATE TABLE project_credentials (
  name TEXT PRIMARY KEY,
  account TEXT NOT NULL
) STRICT;

CREATE TABLE project_knowledge_workflows (
  workflow TEXT PRIMARY KEY
) STRICT;

CREATE TABLE project_knowledge_steps (
  workflow TEXT NOT NULL REFERENCES project_knowledge_workflows(workflow) ON DELETE CASCADE,
  step TEXT NOT NULL,
  PRIMARY KEY (workflow, step)
) STRICT;

CREATE TABLE project_knowledge_reads (
  workflow TEXT NOT NULL,
  step TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (workflow, step, position),
  FOREIGN KEY (workflow, step) REFERENCES project_knowledge_steps(workflow, step) ON DELETE CASCADE
) STRICT;

CREATE TABLE project_creation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step INTEGER NOT NULL CHECK (step IN (1, 3, 4, 5, 6))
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
