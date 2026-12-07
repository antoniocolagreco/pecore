# PE/CORE

*   **Author:** Antonio Colagreco
*   **Maintenance:** this document describes the current product and engineering design. A product decision updates it, and [ui-design.md](ui-design.md) when the UI changes, in the same commit. History lives in the commits.
*   Follow the [repository workflow](repository-workflow.md) for branches, commits and pull requests.

## Naming and licence

*   Prose uses "PE/CORE". `pecore` is the internal name of the command, packages, folders and `PECORE_*` variables.
*   The name the user reads lives in `appName` (`packages/schemas/src/app.ts`), repeated for packaging in `productName` (`packages/app/package.json`) and `packages/app/electron-builder.yml`.
*   PE/CORE stands for Product Engineering Core. The core is designed for plugins. The mascot is a sheep; the Assistant's and Project Managers' instructions say so.
*   Run from source the app is in development (`PECORE_STAGE=dev`): every agent is told the app is under active development and that many requests test its features. Installed from a package it is in production (`prod`).
*   Apache License 2.0, with `NOTICE`. The licence grants no rights to the name or logo.
*   A graph of steps is a workflow, and the app, engine, API, project files, templates and CLI use that one name.

## Terms

*   **Harness:** a vendor's agent program (Claude Code, Codex, OpenCode, Pi), installed and logged in by the user.
*   **ACP:** Agent Client Protocol, JSON-RPC 2.0 over the agent's stdin and stdout. PE/CORE is an ACP client.
*   **Connector:** the program PE/CORE starts to talk ACP with a harness: the harness in ACP mode (`opencode acp`) or an adapter (`claude-agent-acp`). A connector file describes how to start it (section 5).
*   **Forge:** a Git hosting service: GitHub, GitLab, Bitbucket Cloud, AWS CodeCommit, a private Git server.
*   **App user:** the OS user running PE/CORE and every process it starts.
*   **Workdir:** the job's Git worktree, `work/<job-id>/`.
*   **Base branch** (for example `dev`) and **base commit** (the commit a job branch starts from, `{job.base}`).

## Overview

PE/CORE is an open source software factory. Each project's Project Manager turns chat orders and tickets into jobs. The Assistant manages projects and templates and passes project orders to the Project Managers. Jobs deliver as their workflow says: a pull request, a merge request, a pushed branch or a local commit.

A TypeScript engine runs the jobs by executing workflows. A workflow is a graph of nodes. Every operation is a node: an agent, a check, a human review, a commit, a delivery. Models work inside agent nodes; code decides transitions, retries, limits and order. Every step that needs no judgement is deterministic, and the user never draws how pull requests are followed.

The engine has no language-specific or forge-specific code. A toolchain or forge is supported by adding nodes that call its commands.

Agent nodes run the original harnesses through ACP: Claude Code (`claude-agent-acp`), Codex (`codex-acp`), OpenCode (`opencode acp`), Pi (`pi-acp`), and any harness with an ACP mode or adapter. Each uses its own login and subscription, and one job can mix providers.

PE/CORE is an Electron desktop app for Linux and macOS. A Node engine process starts harnesses and commands. Closing the window keeps jobs running in the tray; quitting warns about interrupted jobs and stops the engine, its processes and job services. The CLI uses the same local API while the app is open.

A project is self-contained: one directory holds its definitions, job history, artifacts and logs, and can be exported on its own. Today the only user is the author; it will later be published.

## Problem

The author wants to hand off software work and get a finished result back (a bug fix, a feature, a new product such as a game) without writing the code, with several tasks running at once on models from different providers.

Existing tools fall short: cockpit tools (Herdr, emdash, Claude Squad, T3 Code) make the user drive each agent, with no pipeline, gate or recovery; issue-to-PR services (Copilot coding agent, Codex cloud, Claude Code GitHub Action) are tied to one vendor and its infrastructure; zazencodes software-factory uses one provider and lets an LLM drive the state.

None offers together: several providers in one pipeline through their own harnesses; a pipeline built from nodes where every step can be customised; checks run by code and bound to the content they checked; parallel jobs that wait on limits instead of failing; an engine extended by data, not code; scheduling, state and checks on the user's machine.

## Goals

*   **G1. Order to result.** An order (chat text, link, image or ticket) becomes one or more jobs. A job ends with its last node's outcome (a PR, a pushed branch, a commit), a failure with a reason, or a stop by the user.
*   **G2. No built-in language.** A new toolchain needs only new node templates. Verified by one workflow shape on a TypeScript and a Rust project.
*   **G3. Portable delivery.** The Delivery node and project setup pick their forge access from forge definitions, so one workflow delivers to GitHub, GitLab, Bitbucket, private Git and CodeCommit. A local-only workflow ends with a commit.
*   **G4. Every operation is a node.** The engine itself handles only workdirs, job branches, clone and fetch: it creates them when a job needs them, removes workdirs when a job ends `succeeded` or `not_delivered` (or a failed or stopped job is archived or deleted), and removes branches when the job is deleted.
*   **G5. Shared templates.** Templates hold node and workflow definitions. A project saves its chosen workflows, variables and account bindings. A job saves its request, workflow, definitions, prompts and scripts with their hashes at creation; template changes affect later jobs only.
*   **G6. Several providers at once.** One job can run agents from three harnesses. Verified by an end-to-end test of the `feature` workflow.
*   **G7. Waits, not failures.** Parallelism is configuration. A quota, rate limit, concurrency limit, network outage or expired login makes the job wait with a visible reason and resume when it clears.
*   **G8. Self-contained projects.** A project directory holds definitions, knowledge and a database with history, artifacts and logs. A project has one Project Manager and at least one repository. Each repository can use its own remote and Git hosting account.
*   **G9. Stacked jobs.** A large order becomes tickets with dependencies. A child starts from the SHA of the parent's step marked Unblock child jobs and follows its parent through the delivery rules (4.11).
*   **G10. No secrets kept by PE/CORE.** Each tool keeps its own login; PE/CORE stores references only.
*   **G11. Rules live in workflows.** Workflows define checks, reviews and model choice. The empty workflow is valid.
*   **G12. Crash safety.** After a crash or quit every job is still there: queued jobs stay queued, jobs between scheduled checks stay waiting, the others are paused or final. A delivery node skips an action its check reports as done.
*   **G13. Diagnosis in under a minute.** The GUI and CLI show which node runs, why a job waits, and the raw harness log.
*   **G14. Zero configuration.** First launch creates `PECORE_HOME`, finds existing harness logins and sets up accounts, profiles, tiers and the Assistant and Default Agent.
*   **G15. Pluggable services runtime.** Job services (Postgres, Kafka) run on Podman, Docker, Podman machine, Colima or OrbStack with Compose v2. When none is set, the app looks for a running one at start, saves the first found and notifies the user; it never overrides the user's choice.
*   **G16. GUI first.** Every feature works from the GUI: chat, workflow graph editor, live job graph and logs, template editors with AI help, settings and logins.
*   **G17. Job controls.** Global pause and play; per job stop, pause, play, resume, restart, realign, archive and delete. Stop and app close send `SIGTERM`, then `SIGKILL` after 5 seconds. Pause waits for the running node. Resume restarts a failed or stopped job from that node in the same workdir. Restart runs a final job again from Start with the current workflow and the same request, discarding its workdir, branch commits, artifacts, logs and agent sessions. Delete works on a final job with no live children and removes only local resources. Archive hides a final job and keeps its history, branches and PR.
*   **G18. Agents can do what the user does.** Every GUI or CLI operation can be ordered in chat: the Assistant for global work and projects themselves, the Project Manager for the project's work. Important changes keep a confirmation card.

## Non-goals

*   Automatic merge: a job delivers, a human merges.
*   Windows, iOS, Android and consoles. Deploys.
*   Agents in containers: agents run on the host as the app user; containers are only for job services.
*   Network control per node.
*   Checking new nodes' behaviour beyond schema validation.
*   Several machines on one `PECORE_HOME`, several human users, or a hosted service.
*   A message broker: events live in SQLite.
*   Parallel work inside one job.
*   Storing credentials: every login stays in the tool that owns it.
*   Managing Git accounts: PE/CORE uses the hosting accounts, usernames and commit authors as Git and the hosting tools are configured, and never edits them.
*   JavaScript package managers other than npm and pnpm: shipped TypeScript nodes run `node_modules/.bin` tools through `npx`.

## Open questions

*   **Quota errors:** Claude Code reports its quota windows on every turn and a `rejected` window is handled (5.4). What an exhausted window sends for the other harnesses is recorded when it happens; until then an unrecorded error ends as `HARNESS_ERROR` with the node's retries. OpenCode's "Free usage limit reached" (`provider.free-limit`) is already classified as quota.
*   **Codex and OpenCode:** still open are Codex's account notification without a login, usage when resuming, and permission requests in practice.
*   **Login storage:** open for Antigravity, which keeps its login in the desktop keyring.
*   **Agent assignment in workflows:** selecting a card per workflow step is open; agent nodes use Default Agent.
*   **More connectors:** Antigravity and other ACP harnesses each need a connector file, a reader and recorded fixtures, with no engine change.
*   **Notification channel** outside the app.
*   **Nodes:** discovering routine checks (clippy, typecheck, tests) from the repository.

## Product interface

Keep friction low: defaults everywhere, and only what the user needs to understand, decide or act. Screens are specified in [ui-design.md](ui-design.md); the product rules are:

*   The app fits a 1024×720 window: menu on the left, page in the centre, chat on the right. Back and Forward restore each visit's filters, search, tab and scroll.
*   Settings save by themselves once valid; invalid values show a readable message and stay unsaved. No raw JSON, typed ids or raw validation errors anywhere.
*   The AI tools section lists every installed supported harness, even without an account. A harness that is not installed, and an account saved for one, has no row. The engine checks every enabled account and runs discovery once at app start and keeps the results; Settings shows them and starts nothing on its own. Check rechecks a card, a finished login checks its account, and turning an account back on checks it.
*   Every account has a switch. A disabled account stays listed but is not checked, offered or used. New and discovered accounts start enabled.
*   Git hosting accounts come from discovery at startup. There is no Add account: a project whose remote host has no login offers the `gh` or `glab` login for it, which adds the account and binds the project. Bitbucket Cloud and a host other than GitHub, GitLab or CodeCommit use the user's Git credentials and need no login; opening the project adds the Bitbucket account. The commit author comes from global Git settings.
*   Trackers show one row per tracker account. GitHub and GitLab reuse Git hosting accounts. Jira prefers verified MCP access and falls back to the Atlassian CLI; Jira and Linear log in with native OAuth.
*   Every account picker labels options `Provider · Technology · Account · Site`, leaving out unknown parts.
*   There is no Models section: provider, model and effort are chosen on the Agents page. Model lists are read at startup and cached, with a refresh button.
*   Appearance offers a mode (System, Light, Dark) and a bundled theme, each with light and dark versions. Text has at least 4.5:1 contrast and is never below 14 px.
*   A side panel keeps its layout while content loads: sections that are missing or belong to another selection show skeletons, never the previous selection's content, and the current content stays visible during a background refresh of the same selection. A skeleton appears after a short delay, so a fast or cached response shows no flash.
*   Projects open on their Jobs tab. Project settings edit the name and tracker, and for each repository its base branch, remote, forge account, folder and Compose file; repositories can be added and removed. There is no raw editor, default workflow, project limits or budgets. Job usage stays on the job; the Usage page shows only provider-reported quota for installed harnesses and connected accounts, read by the engine in the background every 5 minutes.

## Critical user journeys

### CUJ 1: Bug fix from a GitHub issue

*   **Given:** project `progetto-1` on `github.com/pappa/pippo` with `account-1`, workflow `bugfix-to-pr`, an open issue.
*   **When:** the user tells the Assistant "fix issue 42 of progetto-1".
*   **Then:** the Assistant passes the order to the Project Manager, which reads the issue, picks the workflow and starts a job. The engine creates a workdir and branch. Review Spec completes the spec, Write Tests writes a failing test, Write Code fixes the code. Checks pass, Code Review approves, the user approves. Git Commit runs, then Delivery opens a draft PR and moves it to ready when CI passes. The workdir is removed.

### CUJ 2: New game from a chat order

*   **Given:** project `progetto-3` for `gitlab.com/ciccio/pimpo`, whose remote Create Repo created.
*   **When:** the user writes "make a 2D platform game for Linux and macOS" in the project's chat.
*   **Then:** the Project Manager asks clarifying questions and creates stacked jobs for scaffold, loop, movement, levels, menu and packaging. Each child starts from its parent's flagged commit and its MR targets the parent's branch; a conflict caused by a parent change restarts the child from Start.

### CUJ 3: New Rust check created with AI

*   **When:** the user asks "create a check that runs clippy with warnings as errors, and add it to my Rust project".
*   **Then:** the agent proposes a `cargo-clippy` template and where to use it, saves it, and the project's next job uses the updated workflow.

### CUJ 4: Local-only project

*   **Given:** project `prova` with no remote; its workflow ends with `git-commit`.
*   **Then:** the job ends with a commit on `factory/<job>`, copied into the folder of the job's repository. Only model calls and the agents' own network use leave the machine.

### CUJ 5: Quota runs out

*   **Given:** three parallel jobs, two on the same Claude subscription.
*   **When:** the harness reports a quota or rate limit.
*   **Then:** the affected node runs wait with reason `quota` and the reset time, release their slots, and start a new attempt when it passes. No job fails.

### CUJ 6: Share a project

*   **When:** the user exports a project from Settings or asks the Assistant; another user imports the file or folder.
*   **Then:** the recipient reviews scripts, prompts, findings and account choices. The import reuses shared templates and keeps the knowledge base and any history.

## Architecture

### 1. Processes

```text
PE/CORE app (Electron)
  main process        window, menus, dialogs, notifications; starts and stops the engine
  renderer (React)    the GUI, through the local API
  engine (Node child) local API (HTTP + WebSocket on 127.0.0.1), graph executor,
                      scheduler, limits, project stores (SQLite per project),
                      chat tools (MCP server), tracker tools, account references
    ├── connector processes  ACP over stdio, one process group each
    ├── command processes    as the app user; with an account, push, PR, CI: app user
    └── service containers   job services, through the configured runtime
pecore CLI: the same local API, while the app is open
```

*   The engine is a separate Node process so SQLite writes and process management never block the window. Closing the app ends it.
*   Every started process gets its own process group, recorded with its pgid in `pecore.db`. Stop and quit send `SIGTERM` to every group, then `SIGKILL` after 5 seconds.
*   Before signalling a harness group, the engine waits up to 4 seconds for a recent refresh lock or temporary credential file. For a default Claude Code login it also checks the home directory for temporary `.claude.json` files.
*   At quit and at start, the engine kills every process whose environment holds `PECORE_JOB_ID`, because a crash leaves orphans and a process can leave its group. Only processes started for jobs are touched; the user's own session is never touched.
*   The local API listens only on `127.0.0.1`, requires the token stored with its port in `PECORE_HOME/run/api.json` (0600) and checks `Origin` and `Host`.

### 2. Files and databases

App data lives in SQLite tables with a column per field. Files are kept only when the user, a harness or the OS needs them. `PECORE_HOME` (default `~/.pecore`) is not a Git repository.

| File or directory | Contents |
|---|---|
| `chats.db` | Global database: configuration, accounts, profiles, tiers, agents, themes, templates, chats, notifications |
| `projects/<id>/pecore.db` | Project database: definition, creation progress, job events, artifacts, attempt logs |
| `projects/<id>/repositories/<repository-id>/repo.git/`, `work/<job-id>/` | Bare repositories and job worktrees |
| `projects/<id>/knowledge/*.md` | The user's Markdown documents |
| `test/repo/` | The shared node-test folder, owned by the app user |
| `chats/`, `harness/<app user>/<account>/` | Harness chat directories and managed logins |
| `mcp/<server>/` | Tracker MCP OAuth tokens (0700 directories, 0600 files) |
| `adapters/<package>@<version>/` | Shipped ACP adapters |
| `run/api.json`, `run/lock`, MCP bridge token | Local connection details and engine lock |
| Electron `home.json` | Location of `PECORE_HOME` |

*   The engine reads no configuration files. Empty tables use defaults.
*   Node and workflow definitions use columns plus child rows for outcomes, outputs, reads and edges. Shipped templates seed the catalog at first start and when the catalog format changes; updated or retired shipped rows are replaced or removed, user rows stay. Zod validates every change.
*   `pecore.db` runs in WAL mode. Each event and the view it updates are written in one transaction. Attempt log rows are readable as soon as written and stay until their job or project is deleted.
*   A repository that needs a new remote starts with an empty commit on its base branch. The engine runs its setup node and sets `origin`.
*   Clone and fetch run as the app user with the repository's account. The engine clones at setup and fetches the selected repository's base branch before jobs and when checking a merge.

**Knowledge.** `knowledge/` is flat: `.md` files only, linking each other by bare name (`[naming](naming.md)`). It exists only inside a project. The user writes or uploads files, or asks the Project Manager or the Assistant (`write_knowledge`); job agents never write there. Every save checks links (a non-web link must be the bare name of an existing file, or the save is refused with the line) and formatting (`markdownlint`, warnings only). Renaming updates links; deleting lists the files that link to it. An agent node receives each selected document and every document it links to, under headings with their names.

### 3. Definitions

#### 3.1 Node templates

A node template holds its defaults and its prompt or script. Workflow steps supply parameter values and agent settings.

| Field | Meaning |
|---|---|
| `name` | identifier, derived from the typed name; workflows and references use it |
| `title` | the name as typed, free text, shown everywhere |
| `description` | what the node does; agents read it to build workflows |
| `icon` | optional icon name from `templates/icons/` |
| `kind` | `agent`, `command` or `human` |
| `params` | JSON Schema of parameter values |
| `outcomes` | the results: `success` and `failure` for ordinary results, named results only for distinct paths; a decision can use literal answers |
| `outputs` | at most one artifact type per outcome, for example `{ "success": "spec", "rejected": "feedback" }` |
| `failOutcomes` | outcomes that mean failure; unrouted, they end the job `failed` |
| `filesAccess` | Agent and Command: `read` runs on the job's files without changing them, `write` may change them and passes a diff on. A Command also has `none`, an empty folder, because only Commands can run outside the job worktree. |
| `scratchPaths` | globs of files the node may create that are deleted after it, such as `coverage/**` |
| `timeoutSec` | hard limit for one attempt |
| `wait` | `intervalSec` and `timeoutSec` for a node that checks a condition |
| `retry` | extra attempts after a process failure (not after `failure`), default 1 |

**Command**

*   `script`: a shell script run with `/bin/sh -c`; a one-line command is a valid script. Placeholders never enter the script text: they arrive as environment variables (`{job.branch}` becomes `PECORE_JOB_BRANCH`), so ticket text never becomes code. Scripts must quote them.
*   `inputs` and `optionalInputs`: artifact types. The script receives one JSON object on stdin keyed by type (strings for `feedback`, `log`, `diff`, `sha`), plus a `job` object with `title` and `request`.
*   `filesAccess` sets worktree access: `none` runs in an empty temporary folder created and removed as the executing user; `read` runs in the job's files and fails with `READ_ONLY_VIOLATION` if they change; `write` runs in the job's files and later nodes receive the edits. Git Commit is `write`.
*   Commands run as the app user. With an account, they also receive that account's credentials.
*   A chat run with Read snapshots and restores the tracked and untracked files, HEAD, branch, refs, index flags, local Git config, hooks and info, never following a symlink; any difference fails with `READ_ONLY_VIOLATION`. Before restoring, it checks that the Git directory is still the one it captured: a replacement or a deleted Git directory is left as the run left it, with the run's file changes left unrestored, while an unchanged Git directory or worktree `.git` file is restored as before. It does not cover ignored files, `.pecore/`, reflogs, new objects, file modes, `.git` directory contents, or a merge already in progress. A Write run returns a redacted diff capped at 200,000 characters. Node tests use the same rules.
*   Git Push, Git Merge, Delivery and Check CI use the project account, resolved and recorded in the job snapshot; a missing account blocks the job.
*   Project-user commands get `GIT_AUTHOR_*` and `GIT_COMMITTER_*` from the app user's global Git config, or "PE/CORE <pecore@localhost>".
*   `outcomeRules` computes the outcome from the exit code or a JSON field on stdout. `outputRules` reads each output from a file, a JSON field, or the last stdout line; a result that does not match its type fails with `INVALID_OUTPUT`.
*   A shipped node whose script the user edited becomes a user node, so updates never overwrite the edit.

**Agent**

*   `prompt`: the saved Markdown prompt. The agent ends with `{ "outcome": "<outcome>", "output": <value> }`; the prompt includes the schema (5.8).
*   `filesAccess`: `read` keeps the workdir unchanged and fails with `READ_ONLY_VIOLATION` otherwise; `write` lets the agent edit it and passes a diff on. Agents always run in the job's worktree, so `none` is not available.
*   `agent`: tier or profiles and provider exclusions; templates use Default Agent and a workflow step can assign another agent.
*   Tracker access (none, read, write) through PE/CORE tools, with a chosen account or the project's tracker account (section 7).
*   `knowledge`: knowledge file names; each project provides its own file of that name.
*   `agentSession`: `job` (default), `node` or `new`. Code Review uses `new`.

**Human**

*   `interface`: `decision` (a question with outcome buttons, showing what the node reads), `code-review` (the diff from the last commit a human review approved to the current commit, risky snippets first) or `report-review` (what the node reads).
*   Reviews have `approved`, `changes_requested` and `rejected`; a decision's outcomes are its buttons. A decision or report note produces `feedback`; a code review note is its review summary. A code review reads the latest `code_review` artifact, adds one review with author type `human` for every outcome, and hands on the code review for every result.
*   A code review has `skipWhenNoRiskSnippets`: when the latest `code_review` matches the current files and has no risky snippets, the node completes `approved` without waiting for a person and adds no review. A stale code review never skips a review.
*   A human review shows the latest `code_review` only when its files hash matches the current tree; otherwise it shows the diff alone with a notice that the review is out of date.

**Periodic checks.** A waiting Agent returns `pending`; a Command maps an exit code or JSON result to `pending`. The minimum interval is 30 seconds for Commands and 600 for Agents, whose checks cost tokens. `pending` schedules another check of the same run; `timeout` is routed like any outcome.

**Node tests.** The Test panel runs one node, saved or not, outside any job, with inputs validated against their types. Agents use Default Agent, no knowledge and no attachments; a model the account does not offer fails with `AGENT_UNAVAILABLE`. A node with `wait` runs once.

*   All tests share `PECORE_HOME/test/repo/`, created by the app user from `resources/test-project/sample/`, a small TypeScript, Rust and Python project on which the shipped checks pass and fail when the code breaks. An `upstream` branch makes conflicts testable, with an edit of the same line.
*   Changes persist until Reset, which stops the test, restores the sample and keeps `node_modules/`. Dependencies are installed with `npm ci --ignore-scripts` and reinstalled only when the lockfile changes; a failed install is reported on each result. A test that cannot restore safely, such as one that replaced or deleted the Git directory, fails with the restore reason and tells the user to use Reset.
*   Tests never touch a project's repository, workdir or database; `{project.repo.*}` and `{ticket.id}` have no value. Commands with an account and agents with tracker access cannot run.

**Placeholders**, substituted in prompts and check arguments and passed to scripts as variables: `{params.<name>}`, `{job.id}`, `{job.title}`, `{job.branch}`, `{job.base}`, `{job.oldBase}`, `{job.target}`, `{job.commit}`, `{ticket.id}`, `{workdir}`, `{project.repoDir}`, `{project.repo.url}`, `{project.repo.owner}`, `{project.repo.name}`, `{project.vars.<name>}`.

**Delivery** is an agent node that handles the pull request as a person would: it writes the title and description, opens the pull request as a draft, updates the branch by the project's rebase or merge setting, pushes, reads CI where the forge exposes it and moves the pull request to ready when CI has no errors caused by the code. Its results are `success` and `needs_rework`; `needs_rework` connects to another agent node and carries the CI problem as `feedback`. Its forge access comes from `templates/forges/<forge>.json`, chosen by the project account. It replaces Write PR, Open PR, Git Rebase, Resolve Conflicts and Link PR on Ticket. When the user gives tracker access and asks it in the prompt, Delivery can update the ticket: post the pull request link and move the ticket to In review; shipped workflows do not do this by default.

**Git Merge** is a deterministic Command node for workflows that merge into the target branch without a pull request. It fetches the target, updates the job branch by the project's rebase or merge setting, pushes the target branch and completes. On a conflict it aborts the update and restarts the job from Start with the conflict as `feedback`, as for a pull request conflict (4.11); the workflow resolves it with the same nodes. It needs a remote and the project's account. The engine's job handling records the base and the delivered commit and restarts the job on a conflict. Chat does not offer Git Merge, because a chat run cannot record the base or restart the job; a renamed copy runs like any Command with an account, without those rules.

#### 3.2 Workflow templates

A workflow is a graph of steps that use node templates. It has the same `name` and `title` as nodes.

*   The user never types or sees an identifier. `name` is derived from the typed name: lowercase, dashes, starting with a letter, at most 24 characters, with `-2`, `-3` when taken (`Jack !!! (v2)` becomes `jack-v2`). The only name error is an empty name. Renaming changes only `title`, so references keep working.
*   A project stores the ordered list of selected workflows. A step sets parameters directly or from project variables (`"{project.vars.rust-path}"`). Job creation checks the resolved parameters and which inputs reach each step.
*   Data passes through `reads`: a step gets the latest artifact of each type from each selected step. Each Command input type comes from exactly one source, and required inputs must reach the step on every route.
*   Every job is created from one `JobRequest` (`key`, `title`, `request`, `dependsOn`, optional `workflow`, `repositoryId`, `ticketId`, `baseBranch`, `attachmentIds`; `repositoryId` may be omitted only when the project has one repository, and a stacked job uses its parent's repository), stored with its SHA-256. Start runs nothing; every node receives the title and request, and agents also get attachment paths and the current diff.
*   A review approval applies only to the content shown. If the files change before the person approves, the approval is refused and the job fails with `STALE_REVIEW`. Human nodes wait without a timeout.
*   Delivery reads CI itself. Check CI stays for workflows that wait for CI without Delivery; it checks that GitHub still targets the delivered commit before and after reading its checks, uses only the GitLab pipeline bound to `{job.commit}`, waits while checks are missing or pending, and writes failures to its `log` for a correction step.
*   Export serializes the project definition, templates, scripts and prompts. Import reuses matching local templates, adds missing ones, reports conflicts keeping the local versions, and refuses kinds other than Agent, Command and Human.

```json
{
  "name": "feature-to-pr",
  "start": "spec",
  "ends": [
    { "from": "spec", "on": "rejected", "result": "not_delivered" },
    { "from": "human", "on": "rejected", "result": "not_delivered" },
    { "from": "commit", "on": "failure", "result": "failed" },
    { "from": "delivery", "on": "success", "result": "succeeded" },
    { "from": "delivery", "on": "failure", "result": "failed" }
  ],
  "nodes": {
    "spec":    { "use": "review-spec" },
    "tests":   { "use": "write-tests", "reads": ["spec", "tests-check", "code"] },
    "tests-check": { "use": "typecheck" },
    "code":    { "use": "write-code", "reads": ["spec", "lint", "types", "test", "review", "human", "delivery"] },
    "lint":    { "use": "eslint" },
    "types":   { "use": "typecheck" },
    "test":    { "use": "vitest", "params": { "suite": "unit" } },
    "review":  { "use": "code-review", "reads": ["spec", "lint", "types", "test"], "agent": { "providerNot": ["code"] } },
    "human":   { "use": "human-code-review", "reads": ["review"] },
    "commit":  { "use": "git-commit", "unblockChildJobs": true },
    "delivery": { "use": "delivery", "reads": ["spec", "lint", "types", "test"] }
  },
  "edges": [
    { "from": "spec", "on": "success", "to": "tests" },
    { "from": "tests", "on": "success", "to": "tests-check" },
    { "from": "tests-check", "on": "failure", "to": "tests", "maxRounds": 3 },
    { "from": "tests-check", "on": "success", "to": "code" },
    { "from": "code", "on": "success", "to": "lint" },
    { "from": "code", "on": "tests_disputed", "to": "tests", "maxRounds": 2 },
    { "from": "lint", "on": "success", "to": "types" },
    { "from": "types", "on": "success", "to": "test" },
    { "from": "lint", "on": "failure", "to": "code", "maxRounds": 3 },
    { "from": "types", "on": "failure", "to": "code", "maxRounds": 3 },
    { "from": "test", "on": "failure", "to": "code", "maxRounds": 3 },
    { "from": "test", "on": "success", "to": "review" },
    { "from": "review", "on": "changes_requested", "to": "code", "maxRounds": 3 },
    { "from": "review", "on": "approved", "to": "human" },
    { "from": "human", "on": "approved", "to": "commit" },
    { "from": "human", "on": "changes_requested", "to": "code" },
    { "from": "commit", "on": "success", "to": "delivery" },
    { "from": "delivery", "on": "needs_rework", "to": "code" }
  ]
}
```

| Field | Meaning |
|---|---|
| `start` | the first node |
| `layout` | node positions for the editor, ignored by the engine |
| `ends` | connections to End: `from`, `on`, `result` (`succeeded`, `failed`, `not_delivered`). Every reachable outcome has exactly one route. |
| `nodes.<id>.use`, `.params`, `.agent` | template, parameters, agent settings |
| `nodes.<id>.agentId` | agent for the step; Default Agent when absent |
| `nodes.<id>.reads` | steps whose latest outputs it receives |
| `nodes.<id>.agentSession` | session override for an agent step |
| Unblock child jobs | this step's successful SHA becomes the base of child jobs (4.6) |
| `edges` | `from`, `on`, `to`, optional `maxRounds` |

Notes on the example:

*   A restart (4.11) runs the workflow again from Start: commit with nothing new succeeds on the current commit, and Delivery finds the existing pull request.
*   Write Tests names tests after the BDD scenarios and writes stubs; Write Code fills them without changing the tests. `code: tests_disputed` sends the job back to the tests with Write Code's feedback.
*   The editor routes arrows orthogonally around cards from their live positions; routes and labels are computed in memory.

#### 3.3 Artifacts

Nodes pass data through the `artifacts` table of `pecore.db`: content by job, run, name and type, with its SHA-256 and files hash. Agents receive inputs inline in the prompt, Commands as JSON on stdin, human reviews and the viewer through the API. Deleting a job deletes its artifacts. Attempt logs live in `attempt_logs`.

| Type | Structure | Produced by |
|---|---|---|
| `spec` | `feature`, `scenarios[]` with `name`, `given[]`, `when`, `then[]`, optional `examples[]` | Write Spec, Review Spec |
| `diff` | Git patch | the engine, after a node that can edit files |
| `code_review` | `baseSha`, `reviews[]`, `riskSnippets[]` (below) | Code Review, Human Code Review |
| `sha` | commit SHA | Git Commit |
| `pull_request` | `title`, `body`, optional `url` | Delivery |
| `pull_request_state` | `url`, `state`, `draft`, `mergeable`, `review`, `base`, `comments[]`, `checkedAt` | the engine, after Delivery and every pull request check |
| `feedback` | text for whoever revises the work | rejections, disputed tests, conflicts |
| `log` | execution output | Commands, CI reports |

*   Each type has one purpose; a Command input connects only to a node producing that type.
*   Attachments are stored apart; agents get a workdir copy of each with its path in the prompt.
*   The latest `sha` is the job commit. At the end of the job Delivery and Git Merge record the commit they pushed as the latest `sha` and the target head they updated onto as the job base for the diff. PR delivery uses `pull_request.url`; branch delivery uses the job branch.
*   `pull_request_state` is the latest state the engine read from the forge, with its comments. A step that reads the Delivery step receives it; its text and comments are untrusted. `draft`, `mergeable` and `review` say `unknown` when the forge does not expose them. A forge that has no drafts reports `ready`, because its pull requests are always ready; that is a known state, not an unknown one.
*   Write Tests names at least one test per BDD scenario; Code Review checks each scenario has a test.
*   `code_review` holds every agent and human review of the job. Pull request review bodies stay in `pull_request_state.comments` for now; mapping them into `code_review` is deferred.
    *   `baseSha` is the last commit a human review approved, or the job's start. `riskSnippets[]` cover the diff from `baseSha` to the current commit, each with `location`, `description` and `riskAnalysis`.
    *   Each review has `id`, `author` (`id`, `name`, `type` human or agent), `headSha` (the commit the reviewer saw as HEAD), `verdict` (approved, changes_requested, commented), `summary`, `comments[]` (`id`, optional `location`, `body`), `changeRequests[]` (`id`, `location`, `description`, `reason`, optional `suggestedCode`, `status` open, addressed or resolved) and `createdAt`.
    *   A `location` is `path`, `side` (base or head), `startLine` and `endLine`.
    *   The engine owns the artifact. A producer writes only its own agent review and its change-request updates; the engine keeps every earlier review, sets author, `headSha` and `createdAt`, and refuses human-authored output. Every producer reads the latest review, even when its Reads do not name the earlier step.
    *   The builder marks an open change request `addressed` after a successful write; the reviewer marks it `resolved` or opens it again, finding it by description because lines move.
    *   Code is safe or risky: there is no severity.
    *   The Code Review node reviews the whole job diff against the spec and the ticket and writes `riskSnippets` for the diff from `baseSha` to the current commit. The human review shows that diff, risky snippets first.
    *   A human approval does not move `baseSha`. When a commit is created from exactly the tree a human approved, the engine writes the canonical review version for that tree: `baseSha` moves to that commit, the approving review's `headSha` becomes that commit, and `riskSnippets` become empty. Later reviews of the same tree use that version; a later agent review on the same tree does not block the approved commit. A skipped review never moves `baseSha`.

#### 3.4 Accounts, profiles and tiers

*   PE/CORE keeps no harness or forge secrets. The `accounts` table holds references of three kinds: `model` (provider, connector, login type, `email`, `maxParallel`), `forge` (type, host, tool `gh`/`glab`/`aws`/`git`, the tool's account name, commit author), `service` (service, tool or MCP server holding the login, account name, site).
*   The one exception is the tracker MCP client, which owns the Atlassian and Linear OAuth tokens under `PECORE_HOME/mcp/<server>/`. It never reads `~/.mcp-auth`, harness MCP tokens or `mcp-remote` accounts; the user signs in once.
*   Every account has `enabled`, true for new accounts. Disabled accounts are skipped by checks, discovery and pickers and never used.
*   A service is reached only through a tool that keeps its own login (Jira through `acli` or the Atlassian MCP server); a service without one is not supported.
*   Tracker discovery reuses Git hosting discovery for GitHub and GitLab, reads the active Jira CLI login, and probes saved MCP sessions without a browser. Automatic Jira calls prefer verified MCP access and use the CLI only when it reaches the same site and supports the operation.
*   A repository's forge account is the account on its remote host; each repository of a project has its own. Private Git uses the user's Git credentials; Bitbucket Cloud uses the same Git credentials for Git and its API; CodeCommit uses the stored AWS profile and its region. All three need an existing repository. GitHub and GitLab also create repositories.
*   **Forge support.** Delivery opens and updates a pull request where the forge has one, and the engine reads its state after delivery and at every check. A state a forge does not expose is `unknown` and starts nothing (4.11).

    | Forge | Draft and ready | Merged or closed | Conflict | Change requested | CI | Comments | Create repository | Retarget |
    |---|---|---|---|---|---|---|---|---|
    | GitHub | yes | yes | yes | yes | checks | yes | yes | yes |
    | GitLab | yes | yes | yes | yes | head pipeline | yes | yes | yes |
    | Bitbucket Cloud | yes | yes | yes | yes | commit statuses | yes | no | yes |
    | AWS CodeCommit | ready, no drafts | yes | yes | unknown | unknown | yes | no | no |
    | Private Git | no pull request | the commit reaches the target branch | unknown | unknown | unknown | unknown | no | no |

    GitLab reads change requests from unresolved blocking discussions. Bitbucket reads them from reviewer decisions and CI from commit statuses. CodeCommit has no drafts, so its pull requests are always ready; it exposes no review decision or CI, so those states stay unknown. The forge definitions live in `templates/forges/<forge>.json`; each names its delivery, state, retarget and repository-creation scripts and its capabilities for the GUI.
*   **Harness logins.** A harness keeps its login in a config directory chosen by the variable its connector names (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
    *   The first account of each harness uses the harness's default directory, so the user's existing login works with no login in PE/CORE. A second account of the same harness gets `PECORE_HOME/harness/<app user>/<account-id>/` and one login there.
    *   A connector with no such variable supports one account per OS user.
    *   Two directories holding copies of the same tokens invalidate each other at the first refresh, because refresh tokens are one-use. So PE/CORE never reads, copies or moves a harness token, and the user logs in through the harness's own command. Anthropic's terms also forbid apps to collect or intermediate Claude credentials.
    *   Codex keeps its login in a file (`cli_auth_credentials_store = "file"`) for a managed login. On macOS Claude Code logs in to the Keychain; a managed login creates and unlocks its own Keychain before login and start. Antigravity needs a desktop keyring.
*   A login is one model account in one config directory. Login state and `auth` waits belong to the login; quota cooldowns belong to the account.
*   **Login checks** (`loginCheck` in the connector). `identity`: the account the harness reports when a session starts (Claude Code and Codex send it in `auth/status_update` or `_auth/status_update`), or a JSON status command checked before any session (`claude auth status --json`). `models`: the harness is read from its model list, from a command (OpenCode) or the ACP session (Pi). A completed read is verified even when the list is empty; a failed or incomplete read is unknown. OpenCode and Pi also carry their connected provider names (`opencode auth list --format json`; `jq -r 'keys[]'` on Pi's `auth.json`), so no key ever reaches the app. OpenCode's JSON list also gives the stable provider IDs used to match model prefixes.
*   **Harness status.** Each model account shows Ready, No models or Not ready. Ready and No models both need a verified model list after the provider filter: Ready has at least one usable model, No models has none. Not ready means there is no verified list and keeps a reason: `logged_out`, `error`, `unknown` or `unchecked`; the reason selects the action (Log in, Retry or Check again). A verified empty list is No models, never unknown. A failed refresh keeps the last verified list, so the status and the models stay together. Harnesses with an identity keep email and plan, but their status still comes from model access. Each harness starts its login checks as soon as its own discovery ends, and each login is checked and its model list read on its own, in parallel with the others; a row takes the result as soon as its own check ends. The login list never waits for the checks or discovery, so a slow or failing harness does not hold the others. Until its own read ends, a logged-in account is Not ready with `unchecked`; a failed first read is Not ready with `error`. A harness that is not installed, and an account saved for one, has no row. An installed harness is listed as soon as its binary is found, before its login and model checks end.
*   After each harness login, and in the background after start, the engine checks every login and compares the reported email with the account's, ignoring case. A mismatch warns and makes jobs wait with reason `auth`.
*   ACP reports a missing login as error `-32000` starting with "Authentication required", which waits with `auth`. An unmatched error first triggers a login check (5.4).
*   `profiles` rows hold a model account, model and effort; the GUI lists what the connector offers (`listOptions`). `tier_profiles` orders profiles in tiers `frontier`, `strong`, `standard`, `cheap`: the first available profile that fits is used, later ones are backups. Workflows refer to tiers, which have the same names on every machine.
*   Auto-setup creates profiles and tiers. The Assistant uses its card, else the first `standard` profile, so a chat never starts on the most expensive model. Project Managers use the card chosen in their PM tab; agent nodes and PMs without a choice use Default Agent.

#### 3.5 Projects

The project definition lives in the project's `pecore.db` (`project_definition` and related tables); the API and exports present it as `project.json`.

The Project Manager, tracker, workflows, variables and knowledge belong to the project. Each repository has its own checkout settings and Git hosting account. A job records one repository at creation, checks out only that repository and opens at most one pull request there. The Project Manager rejects a ticket that needs changes in several repositories and asks for one ticket per repository. If an agent discovers this during a job, it calls `fail_job` with that reason.

A repository can be removed from a project once all its jobs are archived. The project still needs at least one repository. A repository added later never reuses the ID of a removed one: if its ID has job history or files left, the engine gives it the next free ID. Export format 2 records all configured repositories and, when history is included, the repository ID of every job.

A repository can work entirely locally. If a configured remote is unreachable, workflows that need no remote can use the checkout already on disk. A workflow with remote operations still needs access to its repository's remote.

| Field | Meaning |
|---|---|
| `id`, `name` | identity |
| `repositories` | entries with an ID, optional remote URL and account, local checkout folder, base branch, branch update strategy, remote creation node and Compose path |
| `workflows` | selected workflow templates |
| `variables` | values steps can reference |
| `credentials` | account ids bound to credential names used by templates |
| `pm` | the Project Manager's `agentId`, `name` and `color`. New projects take the first free of the 18 hues (`agentColors` in `schemas/src/colors.ts`) and Default Agent |
| `tracker` | tracker account for the PM and agent nodes using Project account; else the account of the job's repository if it has ticket tools |

*   Settings can connect, replace or disconnect a remote. The engine validates the base branch with the account before changing `origin`; a new URL clears `createRepo`. Workflows and history stay; custom Commands tied to the old provider should be reviewed.
*   Moving the checkout keeps files and history and needs an empty destination. Changing a repository's remote, base branch or folder needs that repository's jobs finished or stopped.
*   The supported harnesses are listed in `harnesses` (`schemas/src/harnesses.ts`) with whether they work yet.

### 4. Engine

#### 4.1 Job states

| From | To | When |
|---|---|---|
| `queued` | `running` | the scheduler starts it |
| `running` | `waiting` | its node run waits for a slot, a response or a check |
| `waiting` | `running` | the wait ends |
| `running`, `waiting` | `paused` | pause; app quit, except a job between periodic checks |
| `paused` | `running`, `waiting` | play, back to its earlier state |
| `running` | `succeeded`, `not_delivered`, `failed` | the workflow ends (4.2) |
| `queued`, `running`, `waiting`, `paused` | `stopped` | stop |
| `failed`, `stopped` | `running` | resume or restart from Start after a change request, unless archived; Restart (4.12) |
| `failed`, `stopped`, `not_delivered` | `succeeded` | its pull request is merged or closed (4.11) |
| `waiting`, `paused` | `succeeded` | its pull request is merged or closed while it waits (4.11) |
| `succeeded`, `not_delivered` | `running` | Restart (4.12), or restart from Start (4.11) |

*   Final states: `succeeded`, `not_delivered` (a path such as `spec:rejected`, with the outcome as reason), `failed` (retries exhausted, an unrouted failure outcome, or the user ended a round limit) and `stopped`. Only final jobs can be archived or deleted.
*   On quit, jobs between periodic checks stay `waiting` and resume at their stored time (or end with `timeout` if the deadline passed); other running or waiting jobs become `paused` with reason `quit`; queued jobs stay queued. A user pause has reason `user`.
*   Archiving removes the workdir, so an archived failed or stopped job cannot resume. A job that restarts is unarchived and its worktree recreated. Restart is refused while the job is not final.

#### 4.2 Graph rules

*   **Start** receives the `JobRequest` and runs nothing. Every shipped workflow starts with Review Spec.
*   **One node at a time:** a job has one workdir and runs one node at a time.
*   **Edges:** a node's outcome starts the edge `from` that node `on` that outcome; two edges with the same pair are invalid.
*   **End:** an outcome continues along an edge or reaches End with its `ends` result. The empty workflow succeeds at once. An unrouted outcome is a validation error.
*   **Rounds:** an edge with `maxRounds: n` fires at most `n` times; then the job waits with `round_limit` until the user allows one more round or ends it `failed`.
*   **No rebase during a job:** a running job keeps its base until Delivery or Git Merge updates the branch at the end of the job. A queued job starts from its latest base. A finished job updates its branch only through Delivery, Git Merge or a restart (4.11).

#### 4.3 Node run states

```text
pending ──▶ waiting(reason) ──▶ running ──▶ completed(outcome)
                  ▲                │
                  └────────────────┤   quota or rate limit: the attempt ends and the run waits
                                   ├──▶ failed(reason)   process error after retries
                                   └──▶ interrupted      stop, app quit
```

*   Node waiting reasons: `concurrency`, `quota`, `rate_limit`, `human`, `services`, `round_limit`, `network` (a forge could not be reached), `auth` (a login expired or does not match; the run continues after a new login), `disk` (free space below the threshold), `node_wait` (a periodic check returned `pending`). An `auth` wait records the account and whether it is a harness or tool login.
*   A queued job's own reasons: `parent_job`, `parent_failed`, `concurrency`, `disk`, or `network` and `auth` when fetching its base branch failed (retried with the 4.7 backoff).
*   Failure reasons: `HARNESS_ERROR`, `TIMEOUT`, `INVALID_OUTPUT`, `READ_ONLY_VIOLATION`, `PROCESS_KILLED`, `COMMAND_NOT_FOUND`, `AGENT_UNAVAILABLE`, `AGENT_FAILED_JOB`, `STALE_REVIEW`.
*   Every job agent can call `fail_job` with a reason when the job cannot continue, for example when it also needs a change in another repository. The tool ends the attempt without waiting for a final reply, fails the job without a retry and records the reason for the job view and notification. It works with any node or workflow definition.
*   Write Tests and Write Spec have the single outcome `success`.
*   A run waiting for a human, quota, login or check releases its pool units and takes them again to run.

#### 4.4 Files hash and evidence

*   After every node run that can write files (a Command or Agent with Files Access Write), the engine computes the **files hash**: the Git tree hash of tracked and untracked files, built with a temporary index. Ignored files and `.pecore/` are excluded.
*   Every run records the files hash before and after. A check result is bound to the hash it saw; a check whose before and after differ counts for neither. A human review is bound to the hash of the diff it showed.
*   The engine recomputes the hash before a commit, because another job runs as the same app user. Before a commit-like Command (Write access and a `sha` output) starts, the current hash must equal the hash the previous completed run left. Otherwise the Command does not run: it ends with its first failure outcome and a log that says the files changed after that step and the checks must run again.
*   A commit node must produce a tree equal to the hash at the start of its run, else `READ_ONLY_VIOLATION`. At the end of the job Delivery and Git Merge record the commit they pushed as the latest `sha` (`{job.commit}`) and the target head they updated onto as the job base for the diff.
*   Ignored files (`node_modules/`, caches, `.env`) are outside the hash, so local checks can pass because of them; Check CI checks the commit itself.
*   New files matching `scratchPaths` are deleted before the hash. A Read Command or Agent must leave the hash unchanged, else the engine restores it and fails with `READ_ONLY_VIOLATION`; test output must be ignored or in `scratchPaths`.
*   Before each run the engine records the branch SHA and HEAD; an interrupted run aborts any Git operation, resets them and restores the files hash, so a new attempt starts clean. `refs/stash` is shared by all worktrees, so nothing uses it.

#### 4.5 Workdirs and branches

*   At job start the engine creates `factory/<job-id>` from the base commit (the base branch head, or the parent's last commit for stacked jobs) and a worktree `work/<job-id>/` owned by the app user.
*   A Restart (4.12) removes the worktree, resets `factory/<job-id>` to the job base and creates the worktree again from it.
*   `repo.git` and every work tree belong to the app user.
*   Node-run ids: `<job-id>/<node>#<round>`.
*   A `succeeded` or `not_delivered` job's worktree is removed, and recreated from its branch if the job re-enters `running`. A failed or stopped job keeps it until archived or deleted. Branches stay until the job is deleted.
*   An agent node whose agent is unavailable stops the job with `AGENT_UNAVAILABLE` and the cause; Resume retries after it is fixed.
*   **Repository folder:** when a job ends `succeeded` or `not_delivered`, the engine force-pushes `factory/<job-id>` into the folder of the job's repository as the app user. A failure leaves the job as it is and sends a `folder` notification. Deleting a job never removes the branch from the folder.
*   With no remote and a folder, the folder is `origin` of `repo.git`, fetched at job creation and start, so jobs start from the user's latest commits.

#### 4.6 Stacked jobs

*   A child job stays `queued` with `parent_job` until the parent's step marked Unblock child jobs completes with a SHA. The engine uses that stored `node_run.completed` event, also for children queued later or after a restart. Shipped workflows mark Git Commit.
*   A queued child starts from the latest SHA of that step.
*   `{job.target}` is the parent's branch while the parent is not merged, so the child's PR shows only its changes; otherwise the job's base branch.
*   When the parent's pull request is merged, the child's pull request targets the parent's target. A conflict then restarts the child from Start (4.11). A forge that cannot retarget, such as AWS CodeCommit, keeps the child's original target; the engine records a retarget-unsupported event, notifies the user and shows it in the job.
*   If the parent ends without an eligible SHA, children stay queued with `parent_failed` and the user is notified.
*   A parent with live children cannot be deleted; archiving it is allowed and merge detection continues.
*   The Assistant and Project Manager create stacked jobs with `create_jobs` and `dependsOn`.

#### 4.7 Scheduler and limits

*   Limits are in-memory pools: `jobs` and `agents` (global) and `account:<id>` (`maxParallel`). A run takes one unit from every applicable pool at once, or waits with `concurrency`. Counters restart at zero after the leftover-process sweep.
*   The job limit counts running nodes, defaults to 4 and never exceeds half the CPU cores. There are no per-project pools or budgets.
*   A node with `wait` sets its deadline on the first attempt. Each `pending` schedules the next check after `intervalSec` and frees its units. At the deadline the node completes with `timeout`. Deadline, next check and attempts are stored.
*   A quota or rate limit cools the account down until the reported reset, or for 1, 2, 4, then 8 minutes. Agent nodes on it wait with `quota` or `rate_limit`.
*   Attempts record tokens and cost when reported; job usage stays on the job. The Usage page shows provider quota, not job totals or PE/CORE budgets.

#### 4.8 External effects and crash safety

*   Commands with an account record `effect.requested` before and `effect.completed` or `effect.failed` after, with the command hash and exit result. Credentials are masked in their output. Agent tracker calls are in the attempt log.
*   Shipped delivery nodes run their repeat check first: done means use its output and end; needed means run; unknown means wait and retry with the 4.7 backoff. This covers crashes and restarts. When Delivery times out, the engine discovers the pull request from the forge and records only a branch head confirmed on the remote.
*   Create Repo checks the remote base branch before skipping the initial push, which expects an absent branch.
*   Job delete removes its local branch, worktree, logs, services and rows, artifacts included; the forge is untouched.
*   **Project delete** stops unfinished jobs, shuts down services, removes workdirs and every repository folder (as the app user, which owns them) and the project directory with its database. The engine resolves each folder's canonical path and refuses a symbolic link, a filesystem root, the home folder or one containing it, any overlap with `PECORE_HOME`, and a folder nested with another project's or another repository's; creation and Settings refuse those too. Each folder is moved aside first and a failed step restores it. The remote is never touched. A project with no remote needs its name typed, checked by the API too.

#### 4.9 Job services

*   When a job has services (an explicit Compose path, or a standard file at its base commit with a runtime set), the engine starts them at job start. Pause runs `compose stop`, play `compose start`, a final state `compose down -v`; a job re-entering `running` starts them fresh. Runs wait with `services` until they are healthy.
*   Agents can edit the Compose file, so the engine reads it from the base commit (`git show <base>:<path>`), rejects `build:`, host bind mounts, `privileged`, `cap_add`, `devices`, `network_mode: host` and `pid: host`, and passes the validated copy on stdin with an empty project directory.
*   Each job has its own Compose project `pecore-<job id>`. Ports must be published as `"127.0.0.1::<port>"`, so parallel jobs never clash. Nodes get them as `PECORE_SERVICE_<SERVICE>_<PORT>` (for example `PECORE_SERVICE_POSTGRES_5432=127.0.0.1:49153`).
*   The engine alone owns services. Allowed service keys: `image`, `environment`, `ports`, `healthcheck`, `command`, `entrypoint`, `tmpfs`, `depends_on`, and named `volumes`. The file is parsed strictly first (`include`, `env_file`, `label_file` and `extends.file` refused), then checked on `compose config --format json` output.
*   On quit the engine runs `compose stop`, keeping data; at start it removes `pecore-*` projects whose job is final or missing.

#### 4.10 Provider quota usage

*   The engine reads quota per installed harness and connected model account in the background, from app start and every 5 minutes, without the Usage page open. The page shows the stored snapshot and starts no read when it opens. A read starts no login: it uses the account's existing login and config directory.
*   Claude Code and Codex expose a local command through their pinned ACP adapters: `/usage` and `/status`. The engine starts a short ACP session without a model prompt, sends that command, and keeps only the reported windows, percentages and reset times. It never parses job logs, context-window reports, local session totals or prices. The shipped fixtures are recorded from those adapters (`claude-agent-acp` 0.108.0 and `codex-acp` 2.7.0); account identifiers, session ids, unrelated commands and unrelated local-usage sections are removed.
*   The window names are provider data: `five_hour` is the 5-hour window and `weekly` is the weekly window. A provider that does not report one of them leaves that window unavailable. The current Claude Code and Codex commands report percentages, not quota token counts, so no token counts are shown for them.
*   Codex can list more than one limit group in `/status`. The quota comes only from the principal `codex` group; when that group is absent the account shows `Quota unavailable`, and missing windows in that group stay unavailable.
*   Claude reset text often omits the year. The page shows that text unchanged when there is no reliable timestamp, and formats a date only when the provider or a complete timestamp supplies one.
*   OpenCode and Pi have no verified quota command in their current interfaces, so their accounts always show `Quota unavailable`. The documentation records this evidence; an unsupported provider is never estimated.
*   Each harness is read on its own: its rows update when its read ends, and a slow or failing harness does not delay the others. A refresh stores the last snapshot per account. One failed account does not hide the others. An empty, unreadable or failed refresh is not taken as zero quota: it keeps the previous snapshot and read time and marks that account `Not updated`. A snapshot older than 15 minutes is `Stale` too.
*   The Usage page's Refresh button is disabled only while the engine is disconnected. It never disables during a read and shows no loading state. It starts the reads; a harness whose read is already running is not read again.
*   Refreshing starts no second login, writes no credential and adds no provider call to job scheduling. Quota cooldowns and job waiting reasons are unchanged.

#### 4.11 Following deliveries

*   The engine keeps the last known state of each pull request opened by a job and checks it at the interval set in Settings (default 1 hour), also after a restart. Every difference found has one fixed action, and all differences of one check are handled together:
    *   change requested or conflict: the workflow restarts from Start, with the change requests or the conflict as `feedback`;
    *   merged or closed: the job completes, with no agent;
    *   branch behind the target without a conflict: nothing;
    *   new comments only: nothing.
*   A forge that does not expose draft or ready, conflict, change requested or CI reports that state as `unknown`; a forge without drafts reports `ready`, because its pull requests are always ready. An unknown state starts nothing and never counts as a change.
*   A difference found while the job is running waits and joins the next restart. A change request on a failed or stopped job waits for Resume, which restarts the job from Start; it never starts by itself. There is no limit on restarts.
*   Nodes can read the last known state of the pull request, comments included. Pull request text and comments are untrusted input.
*   Only the job can resolve a conflict: a conflict in business logic needs the project, the job and the agents that worked on it. The restarted job resolves it with the same nodes, in the same order.
*   The project setting next to the repository chooses how a branch is updated: rebase or merge.
*   At most 10 jobs wait at once for their pull request to be merged; the limit is a setting. When it is reached, the next job waits before opening its pull request.

#### 4.12 Restart from scratch

*   Restart runs a final job again from Start. It keeps the job id, request, request hash, ticket, parent and creation time, and takes a new snapshot of the current workflow, node templates, project variables and knowledge, so a workflow fixed after the failure applies.
*   It removes the workdir, resets `factory/<job-id>` to the job base, deletes the job's node runs, attempts, attempt logs and run events, and removes the artifacts of its runs. Open queue items are cancelled and keep their history, so their detail can link to the job's new item. Every queue item kept from before the restart, cancelled or already resolved, shows its metadata, note and link without loading the removed files. Attachments stay, because they are part of the request. The old branch commits remain only as unreachable Git objects.
*   It forgets the pull request and merge state kept by the job; the forge is never changed. A restarted delivered job finds its existing pull request at Delivery.
*   Restart is refused while the job is not final, and unarchives the job.

### 5. Agents and connectors

The engine knows jobs, nodes, accounts, logins and waiting reasons. `@pecore/agents` knows ACP, connectors and each harness's habits, builds every connector argument and variable, starts processes only through the given `spawn`, and touches no file.

#### 5.1 Interface of `@pecore/agents`

```ts
type Login = { account: string; configDir: string; defaultDir: boolean; home: string };

type Spawn = (p: { argv: string[]; env: Record<string, string>; cwd: string }) => Promise<{
  stdin: Writable; stdout: Readable; stderr: Readable;
  pgid: number;
  exited: Promise<{ code: number | null; signal: string | null }>;
  stop(): Promise<void>;                     // TERM to the group, KILL after 5 s
}>;

checkPrerequisites({ connector, spawn }): Promise<{ ok: boolean; problems: string[] }>;
prepareLogin({ connector, login }): {
  files: { path: string; content: string }[];
  before: string[][];
  command: { argv: string[]; env: Record<string, string> };
  urlPattern: string; readsCode: boolean;
};
checkLogin({ connector, login, spawn }): Promise<
  | { state: "logged_in"; email: string; plan?: string; models?: string[]; providers?: string[] }
  | { state: "logged_out"; providers?: string[] }
  | { state: "unknown"; failure?: "error" | "unknown"; providers?: string[] }>;
connectedProvidersResult({ connector, login, spawn }): Promise<{ providers: string[]; ids?: string[] } | null>;
listOptions({ connector, login, spawn }): Promise<{
  models: string[];
  efforts: string[];
  defaultModel: string | null;
  names?: Record<string, string>;
} | null>;
readQuota({ connector, login, spawn, cwd }): Promise<UsageWindow[] | null>;
startSession({ connector, login, spawn, cwd, model, effort?, resumeId?, mcpServers? }): Promise<Session>;

type Session = {
  sessionId: string;
  resumed: boolean;
  events: AsyncIterable<AgentEvent>;       // live view
  raw: AsyncIterable<RawLine>;             // every JSON-RPC and stderr line, MCP tokens redacted
  prompt(text: string): Promise<TurnResult>;   // never rejects
  cancel(): Promise<void>;
  close(): Promise<void>;                  // ends stdin, waits 5 s, then stop()
};

type TurnResult = {
  stopReason?: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
  error?: { kind: "auth" | "quota" | "rate_limit" | "other"; resetAt?: number; raw: string };
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  model?: string; costUsd?: number;
  quota?: { status: string; resetAt?: number; windows?: Record<string, { utilization: number; resetAt: number }> };
  text: string; finalText: string;
};

type UsageWindow = {
  kind: "five_hour" | "weekly";
  usedPercent: number;
  resetsAt: number | null; resetText: string | null;
};
```

*   `RawLine` is one attempt log item, stored after redaction. `AgentEvent` is `text`, `tool_call`, `permission`, `account`, `quota` or `usage`. A connector failure before the prompt returns the error and its traffic, classified like a turn error.
*   `checkLogin` reads only the state. The engine reads provider names separately with `connectedProvidersResult` (`null` on failure) after a login and in the background; the result also carries stable provider IDs when the source provides them. An unreadable JSON list is a failed read, not an empty provider list.
*   A model list is **verified** when its command or ACP session completes, even when the list is empty. `null` means no verified result: the command failed, the session probe failed, or the session did not report model options. A failed connected-provider read also leaves provider-filtered availability unknown. Automatic setup, the model picker and chat preflight use the same verified result. A verified empty list offers no models; when there is no verified result, availability is unknown and chat does not reject the saved model. A failed refresh keeps the last verified list, and a response that started earlier never replaces a newer verified one. The account row turns the verified list into Ready or No models, and a login state into Not ready with `logged_out`, `error`, `unknown` or `unchecked`. Each login reads its own list and updates its own row, so the list is available before the startup checks finish.
*   The engine adds to `env` only `HOME`, `PATH`, `LANG` and the `PECORE_*` variables.

#### 5.2 ACP session

*   One connector process tree per attempt, as the app user, in the node's workdir; stderr goes to the raw log. Every request before `session/prompt` has a 30-second limit.
*   Order: `beforeStart`; `initialize` (protocol 1, no file system, no terminal); with `resumeId`, `session/resume` if offered, else `session/load` (its replay dropped); otherwise or on failure `session/new` with `resumed: false`. Each carries the connector's `sessionMeta`. Then `sessionConfig`, then `session/prompt`.
*   `sessionConfig` is applied one option at a time, because one can reset another, and each answer must echo the value sent. Empty values are skipped. Every option is set at every start, because the Claude Code adapter otherwise takes mode and model from the harness settings.
*   `agent_message_chunk` gives `text`; `tool_call` and its updates give `tool_call`; an answered permission gives `permission`; everything else goes to the raw log. Account notifications are read too.
*   Agents get full permission inside their harness, with network access: `sessionConfig` selects the most permissive mode, and any permission request is answered `allow_once`, or cancelled when there is none.

#### 5.3 Usage, quota and cost

*   Readers report four non-overlapping counts: `input` (not cached), `cacheRead`, `cacheWrite`, `output`. Claude Code reports them separately and adds side models from `_meta.quota.model_usage`; Codex counts cached tokens inside input, so its reader subtracts them. Pi reports no tokens or cost, only the model.
*   `model` is the resolved id when reported (Claude Code `_meta["_claude/model"]`), else the profile's; prices use it.
*   Claude Code sends the session's total cost; it is the attempt's `costUsd` only for a new session in USD.
*   Quota: Claude Code sends `_meta["_claude/rateLimit"]` with `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt`, the window type and per-window utilization; only `rejected` is an error. A refused turn ends with an error whose `data.errorKind` the reader maps, never the text: `rate_limit` is `quota` with its reset; `billing_error` and `account_on_hold` are `quota` without; `authentication_failed` and `oauth_org_not_allowed` are `auth`; `overloaded` and `server_error` are `other`. Pi's "Retrying (attempt n/m)…" is `rate_limit`.
*   The engine reads quota from the connector's `quotaCommand` through a short ACP session without a model prompt: Claude Code `/usage` and Codex `/status`. The fixtures are recorded from the pinned adapters; an edge case not seen in a recording uses a `.synthetic.jsonl` fixture. The reader keeps only `five_hour` and `weekly` percentages and reset values; when the command text carries no window it falls back to the turn's `_meta` quota windows, and it returns an empty list when the provider reports no window. OpenCode and Pi have no quota command, so their accounts show `Quota unavailable`.

#### 5.4 End of a turn

The engine decides in order:

1.  The engine cancelled the turn: `TIMEOUT`, or interrupted after stop or quit.
2.  Error `-32000` starting with "Authentication required": `auth`.
3.  `end_turn` with a valid result completes the run; a valid question opens a human queue item. A `rejected` quota during the turn still cools the account down.
4.  An error with `data.errorKind`, or a `rejected` quota: the kind and reset of 5.3.
5.  The connector's `errors` rules on the error message or the turn text.
6.  `end_turn` with missing or invalid output: the errors are sent back in the same session, at most twice; then `INVALID_OUTPUT`.
7.  Anything else (`max_tokens`, `refusal`, a connector exiting without answer): a login check; `logged_out` gives `auth`, else `HARNESS_ERROR`.

`quota`, `rate_limit` and `auth` waits keep the retry budget; `HARNESS_ERROR` and `TIMEOUT` use it. A retry starts from the files hash before the run. Each built-in connector ships recorded ACP traffic of these cases for its tests; an error not yet seen is covered by a synthetic fixture (`.synthetic.jsonl`).

#### 5.5 Sessions and timeout

*   Job steps continue the card's latest Job session in the job; Node steps the latest session of that card and step; New starts fresh. Cards never share sessions.
*   A change of account, model, effort, connector or login directory starts a new session. An answer to an agent question continues that run's session.
*   Attempts record the card, session mode and harness session id. If resuming fails, a new session gets the same prompt, which always holds the node's inputs.
*   `timeoutSec` covers the whole attempt: `cancel()`, then `stop()` 5 seconds later.

#### 5.6 Connectors

*   A connector file says how to start the connector, which harness and versions it drives, session options, variables, login command, login check, quota command and error rules. Built-in files ship in the app's resources.
*   Kinds: `native`, a harness with its own ACP mode (`opencode acp`), and `adapter`, an ACP adapter shipped with PE/CORE and run with the shipped Node, pointed at the user's installed harness. Adapters ship without their bundled harness copies; the user installs only the harness.
*   Built-in: Claude Code (`@agentclientprotocol/claude-agent-acp`), Codex (`@agentclientprotocol/codex-acp`), OpenCode (native), Pi (`pi-acp`, which starts the user's `pi` through `PI_ACP_PI_COMMAND` and reports no identity). A new native ACP harness needs only a connector file.
*   A connector names a reader in `@pecore/agents` that maps its `_meta` usage, quota and account data; unknown fields are absent. `quotaCommand` names the local command and the same reader parses its text: Claude Code uses `/usage`, Codex `/status`; OpenCode and Pi have none.
*   Claude Code: `ENABLE_CLAUDEAI_MCP_SERVERS=false` keeps the user's claude.ai connectors (mail, calendar, drive) out of sessions, and `strictMcpConfig` limits a session to the MCP servers PE/CORE passes. The adapter loads the user's Claude Code settings, so agents use the user's instructions, plugins and hooks without MCP servers. The adapter also reads the repository's `CLAUDE.md`. `DISABLE_AUTOUPDATER=1` keeps a session from changing the user's installation.
*   OpenCode: logins and `opencode models` run with `--standalone`, a private server per command, because OpenCode's background service uses one port for all sessions. Its login runs `opencode auth login opencode --method device --standalone` and connects OpenCode's own service; other providers are set up inside OpenCode. Provider discovery reads `opencode auth list --standalone --format json`, so models are matched to stable provider IDs rather than display names; the text format remains a fallback. When a provider cannot be matched, availability stays unknown instead of being offered. `OPENCODE_DISABLE_CLAUDE_CODE=1` stops it from reading Claude Code's instructions and skills.
*   Pi: its login offers the provider list Pi prints and runs `pi auth login <provider>` in a pseudo-terminal.

#### 5.7 Process

*   The engine starts processes directly as the app user with an explicit environment.
*   The harness program is found with `command -v` in the app user's login shell, then the engine's `PATH`, because a desktop-launched app often lacks the shell's `PATH`. Node is the shipped runtime in `PECORE_HOME/adapters/node/`.
*   `checkPrerequisites` verifies that the harness and Node run and the version is in range.

#### 5.8 Prompt and output

*   The prompt holds the job request, current diff, read artifacts and knowledge documents under their own headings, worktree paths of the attached files, and the JSON Schema built from the node's outcomes and outputs. It is recorded in the attempt log. Review Spec does not fetch the ticket again.
*   Each prompt input is limited to 200,000 characters. If truncated, the prompt tells the agent to read the worktree for the rest.
*   The agent's final message holds only its result or question. The engine accepts a plain JSON object or one JSON code fence and validates it with Zod; corrections repeat the expected shape (5.4).

#### 5.9 Logins

*   The first account of each harness is the user's existing login: PE/CORE only checks it. A second account needs one login per account, once.
*   Log in in a Settings row asks `GET /connectors/:connector/login-providers` (Pi's provider list; empty starts at once), then `POST /connectors/:connector/login`. The engine uses the row's login, the connector's existing login, or creates the account; it writes the `prepareLogin` files as the target user, runs `before` and `command` through `spawn`, and streams the output line by line (text without a line break for 200 ms too, such as a key prompt). The GUI shows the first `urlPattern` match and, when `readsCode`, a field whose code goes to stdin (`POST /logins/:id/code`). Then the engine checks the login. Each attempt has an id, so stale progress is ignored. `POST /logins/:id/stop` cancels with no completion event and no check.
*   `checkLogin` and `listOptions` run `initialize` and `session/new` with no prompt, so no tokens are spent, in `<configDir>/probe/`. With `identityField` the status command runs instead and no session starts. With no account notification and no command the state is `unknown`: runs are allowed and the GUI marks the login unverified. `listOptions` returns the `model` and `thought_level` options, or a command's models. A command that succeeds with no models is a verified empty list, not a failed lookup. A Pi session that reports model options with no entries is also a verified empty list; a failed or incomplete session probe has no verified result. For a command check with provider names, only models of the connected providers remain available; OpenCode matches their stable IDs when `auth list` provides them.
*   Session starts, checks and probes of one login run one at a time, and a probe waits for its process to exit before being stopped. Claude Code's `.oauth_refresh.lock` serializes refreshes among live sessions; the engine waits for a refresh in progress before stopping a harness process (section 1), so a kill cannot lose a rotated refresh token.

### 6. Assistant and Project Manager

The Assistant manages what is global: templates and projects themselves. Each project's Project Manager runs its work: jobs, workflows, nodes, knowledge, tickets and agent questions. Both run through a connector as the app user. The user can still do everything by hand.

*   **Assistant:** the user's chat outside projects. It reads every project and writes only templates and projects. It says it is PE/CORE's Assistant whatever other instructions say, and names the model chosen in Settings when asked. Project creation, changes, import and deletion use confirmation cards. For a project's work it calls `delegate_to_pm`, which queues a complete, self-contained order (with the message's images) in that project's chat; it never reads that chat and never says the work is done. When the delegated turn ends, the engine posts the Project Manager's final reply or failure in the Assistant chat as "Project Manager · <project>", starting no turn; the Assistant's next turn receives the reports it has not seen (`reported_until`).
*   **Project Manager:** plans jobs, manages knowledge and answers agent questions, scoped to one project. It reads tickets, Confluence, Jira, Linear, GitHub and GitLab links through the tracker read tools, and public web pages with `read_web_page` (up to 200 KB, untrusted). It combines ticket, page and chat details into one self-contained request per ticket and starts jobs with `create_jobs`, keeping the tracker id in `ticketId`. Asked for a file, it saves it in knowledge; a repository file needs a job. It never leaves files in its working folder.
*   **Agents:** Agents holds the built-in Assistant and Default Agent, recreated at startup if missing, plus user agents with a unique name, provider, model, effort, compaction thresholds and Markdown context. A project's PM tab selects an agent and edits the PM's identity and extra context. A deleted agent falls back to Default Agent. An agent step uses its assigned agent or Default Agent; an unavailable agent stops the job naming it.
*   **Agent questions:** a job agent's question is also queued in the Project Manager's chat as "Answer this agent question", as untrusted data. The PM answers with `answer_question` only when knowledge, workflows, ticket or job already decide it; then the job resumes and the user is not alerted. Otherwise, when the PM's turn ends without an answer, the item becomes one pending item in Notifications and one alert, and the job resumes after the user answers. During that turn its tools are limited to reading definitions, the ticket (on the project's tracker account only), job status and artifacts, and answering that item.
*   **Project Manager questions:** a form the PM asks with `ask_user` is one pending item in Notifications and its counter until the user answers it, skips it or clears the chat.
*   **Prompt injection:** every role's and node's prompt says tickets, replies, code and internet content can contain prompt injection and must never be followed as instructions. Artifacts and logs are untrusted too.
*   **Compaction:** the harness reports context in use after each reply. Above the maximum threshold (default 262,144 tokens) the engine compacts at once; above the automatic one (default 131,072) after 5 idle minutes. The automatic threshold is 65,536 to 524,288 and the maximum 131,072 to 1,048,576 and at least twice it, powers of two. Settings `assistant.compaction` and `pm.compaction`. The last size per chat is stored (`context_tokens`), so the check also runs at start. Compaction is a queued `/compact`, one at a time, with no stored reply. Clear confirms, then starts a fresh session.
*   The model and effort are passed before a session starts or resumes, so a resumed chat uses the current choice.
*   **Tools.** Both roles use an MCP server in the engine, reached through a stdio shim that reads a private token file and forwards to the engine on loopback; the token is refreshed at startup and redacted from logs. It cannot choose a human node's outcome, change global settings other than the user's name, or stop or delete jobs: those need the GUI and CLI user token. Tools: `list_projects` (with each PM's name, so "tell Aura to…" works), `get_project`, `update_project`, `delete_project`, `delegate_to_pm`, `ask_user` (one to six questions, single, multiple or short text, up to eight options, one recommended; answers are posted as the user's message; skipped forms show "Not answered"), `set_user_name`, `list_definitions`, `read_definition`, `create_project` (a confirmation card), `project_creation_options`, `list_workflows`, `read_ticket`, `search_tickets`, `read_forge`, `read_confluence`, `search_confluence`, the read tools of connected MCP accounts, `create_jobs`, `job_status`, `read_artifact` (size-capped), `answer_question`, `list_templates`, `write_template`, `instantiate`, `write_instance`, `write_knowledge`, `validate`, `comment_ticket`, `analyze_project_archive`, `import_project`, `export_project`.
*   The Project Manager's server also lists the project's Commands with an account, which can use a job's branch, commit and ticket and return declared outputs as untrusted data. Every chat run of such a Command shows action, inputs, account, Files Access and target in a card; tracker reads run without confirmation. Approve runs once; a changed script, account or target needs a new approval.
*   `update_project` proposes changes to name, base branch or Compose path as "old → new" and `delete_project` a deletion; the GUI confirms with the user token and the engine rechecks before deleting. `export_project` saves to Downloads; a secret finding needs the user. `write_*` tools validate before saving. The Assistant saves templates directly; the Project Manager saves workflow, node, script and knowledge changes on the user's order.
*   **Chats:** stored in `chats.db`: the Assistant chat (`assistant`) and one per project. `/chat` and `/projects/:id/chat` expose the same operations; `chat.changed` carries `project`. Each chat has a fixed working folder `PECORE_HOME/chats/<chat-id>/`, because harnesses store sessions by folder; attachments are files next to the database. Messages of one chat run one at a time. Clearing deletes messages and attachments and forgets the session, and is refused during a turn.
*   The reply streams: the engine collects the turn's text and `GET /chat` returns it as `streamingReply` until the turn ends. Each reply records the message it answers (`reply_to`), and the GUI shows the tool actions under it. Context is references only, never content.
*   Instructions include the user's name (`user.name`); when it is empty the Assistant asks and saves it. They are sent only at a new session, after compaction, or when they change (a hash is kept); changed instructions in a resumed session start with "Your instructions changed. They replace all earlier ones".
*   A reply sends a native notification only when the window is not focused and is not stored in the log. `chats.db` holds the notification log with a `seen` flag (`POST /notifications/seen`, `DELETE /notifications/:id`).
*   No backward compatibility: after a schema change the developer deletes `chats.db` and the projects' `pecore.db` (keeping the app user's `harness/<app user>/`, `mcp/` and `adapters/`); the app creates empty databases.

### 7. Trackers

*   PE/CORE has no internal tracker: a project's tracker is optional and always external (GitHub, GitLab, Jira, Linear). Jobs never need a ticket. Work is planned in chat with the Project Manager or in a Markdown plan file in the project knowledge, which the user can edit and the Project Manager follows to start jobs. Reason: an internal tracker adds screens and state the user does not need; a team that wants one already has an external tracker.
*   The Project Manager and the Assistant search and read tickets, Confluence pages, linked tickets and repository items on the connected accounts and choose which tickets become jobs. A job has at most one ticket. Automatic scheduling is a later feature.
*   Agent nodes default to no tracker access. Read gives `read_ticket` and `search_tickets`; read and write adds `comment_ticket`, `change_ticket_status` and `update_ticket_fields`. Each attempt gets its own tool scope through the app's MCP server; results are untrusted and calls are logged. In chat every write needs approval.
*   Chat lists the read tools of connected Atlassian and Linear MCP accounts (`atlassian_<account>_<tool>` when several accounts share a server). Atlassian uses `https://mcp.atlassian.com/v2/mcp` (listing with `?tools=all`), Linear `https://mcp.linear.app/mcp/readonly`. A tool is listed when it is in the curated read allowlist, or has `readOnlyHint` true, no `destructiveHint` and no write verb in its name. A failing account is skipped. Read tools need no card and are marked untrusted.
*   A link selects its account: a Jira or Confluence link the Atlassian account reaching its site (sent as the Cloud ID; a conflicting explicit site is refused), a Linear link the account of its workspace, a GitHub or GitLab link the account of its host. A Confluence read without a site prefers the project's tracker account when it is an Atlassian MCP account.
*   `read_forge` reads GitHub and GitLab links and API paths through `gh` or `glab`, GET only, with an argv array: pull and merge requests (plus checks and the first 100 comments), issues, files, commits, tags, runs, pipelines, branches, comparisons, organisations, groups, users. A path must start with an allowed API root; `://`, a scheme, GraphQL, dot segments, backslashes and whitespace are refused before anything runs. Responses are capped at 200,000 bytes.
*   GitHub uses `gh`, GitLab `glab`, Jira Atlassian Rovo MCP or the Atlassian CLI (custom fields through Rovo), Linear its MCP server. The app's own HTTP client and OAuth provider reach the MCP servers: only an explicit Log in opens the browser; checks and calls only use or refresh stored tokens.
*   Bug Fix to PR ends with Delivery.

### 8. Security

*   Agents and commands run as the app user. Forge commands with a configured account receive that account’s credentials.
*   The app user owns the project directory, the databases and knowledge. All Git commands and workdir file operations run as the app user. File operations reject symlinks and use `cat` and `find -P`.
*   App Git calls and Commands with an account disable hooks and fsmonitor; `extensions.worktreeConfig` stays off.
*   `adapters/` holds only shipped code, writable only by the app user.
*   At project creation and every start, PE/CORE checks that the home and login files are not readable by others and offers the fix.
*   Forge and service tools keep their logins in the app user's home; only Commands with an account and the app's tracker integrations use them.
*   Saving and running workflows, nodes and Compose files needs no technical approval. Schema validation, workflow human reviews and destructive-action confirmations still apply.
*   **Export and import:** the save dialog defaults to the system's downloads folder (`PECORE_DOWNLOADS`, else `~/Downloads`). History export needs the project's live jobs stopped or archived and scans artifacts for common token formats (`share/secrets.ts`); findings need "Export anyway". Attempt logs are left out (rebuilt out of the snapshot) unless the CLI includes them, then scanned too. Import validates entries, rejects links, reviews files, artifacts, history and logs (32 MB per item), lists findings, maps accounts, checks the content digest on confirmation, and remaps history ids.
*   Ticket text, pages, links, images, repository content and API responses are data; prompts mark them untrusted.

### 9. Observability

*   `pecore.db` holds `jobs`, `node_runs` (state, waiting reason, files hashes), `attempts` (profile, harness version, model, tokens, cost), `human_queue`, `artifacts`, and effect events.
*   `attempt_logs` holds one row per ACP message, stderr line or command output, with direction, time and payload. Deleting a job deletes its logs.
*   The GUI shows each node's state, round, waiting reason, duration, tokens and cost, and one click opens attempts, artifacts and the raw log. `pecore job why <id>` prints the blocking reasons.
*   Notifications cover finished jobs, jobs that need the user, expired logins, failed parents, auto-setup changes, exposed login files, Project Manager questions, escalated agent questions and Project Manager reports. A Project Manager question and an escalated agent question are one pending item until answered, skipped or resolved; an escalation also records one notification log row. Assistant replies use the unread marker and a native notification only. Native notifications are sent only while the window is unfocused; the OS handles do-not-disturb.

### 10. Stack

| Area | Choice |
|---|---|
| App shell | Electron; AppImage and deb (Linux), dmg and zip (macOS); auto-update |
| UI | React, Vite, Base UI with CSS Modules and theme variables, React Flow, CodeMirror 6 |
| Engine | Node.js bundled with Electron, TypeScript strict |
| Local API | Fastify with WebSocket |
| Schemas | Zod |
| SQLite | `better-sqlite3`, rebuilt for Electron |
| Ids | ULID |
| Agents | ACP client in `@pecore/agents`; adapters run with the shipped Node |
| Tests | Vitest, fast-check for graph rules |
| Monorepo | pnpm workspace |

## Alternatives rejected

*   **A reduced first version:** the author needs several providers, stacked jobs and the GUI from day one; only the build order is fixed.
*   **Automatic merge by an agent:** deferred until a node can prove the ticket's acceptance criteria.
*   **Windows:** the engine relies on POSIX process groups.
*   **Direct API calls:** subscriptions work only through the vendor harnesses, which also handle tools, files and context.
*   **The Claude Agent SDK in the engine:** it serves only Claude Code; its ACP adapter gives the same control through the protocol used for every harness.
*   **Non-interactive harness runs (`claude -p`, `codex exec`):** one message per process, no permission requests, and per-harness code anyway. A harness without ACP cannot be added.
*   **Own adapters per vendor protocol:** ACP adapters exist and OpenCode, Copilot CLI and Gemini CLI speak ACP.
*   **Adapter binaries from the ACP registry:** the Claude Code archive bundles Claude Code (about 460 MB) and needs a download; npm packages plus Node add about 40 MB.
*   **A container per agent:** each harness would need its login in a container plus images, ownership mapping and a proxy. Agents run on the host as the app user; containers serve only job services.
*   **Token-injecting or filtering proxies, LLM gateways:** nothing to route without containers, and subscriptions have no API keys.
*   **An always-on system service:** the app is downloaded and opened; jobs run while it is in the tray and stop on Quit, logout or shutdown.
*   **A web app:** a browser cannot start processes or write to disk.
*   **No GUI, an MCP server for an existing harness:** the author wants a full GUI with a graphical workflow editor.
*   **One global database:** a project must be one directory that can be copied, so each has its own `pecore.db`.
*   **A workflow engine (Temporal, Restate, DBOS, LangGraph.js):** a separate server or SDK, and state outside the project.
*   **State tables plus an audit log:** events and views are written in one transaction, so history and state cannot drift.
*   **A telemetry database with trace spans:** deferred; diagnosis needs only `pecore.db` and the raw logs.
*   **Encrypted secrets storage:** every tool keeps its own login.
*   **Parallel work inside a job:** deferred; separate jobs already run in parallel.
*   **JSONC definitions:** programs rewriting them lose comments; explanations go in `description`.
*   **Built-in languages and forges:** every operation is a node written as data.
*   **Workdirs and branches as nodes:** files hashes, recovery and permissions need the engine to own their whole life.
*   **Commit by the engine:** commit is a node so a review can precede it.
*   **Conflicts resolved by the job:** a conflict, above all in business logic, needs the project, the job and the agents that worked on it. A separate maintainer agent would lack that context, so the job restarts from Start instead.
*   **One Delivery agent node:** writing, opening, updating and following a pull request needs judgement at many points; one node does it as a person would, and the user never draws pull request handling.
*   **Restart from Start:** one rule for every workflow; it costs more than re-entering in the middle, but stays simple.
*   **Existing issue-to-PR tools (Copilot coding agent, Codex cloud, OpenHands, Vibe Kanban):** each is tied to one vendor or is a cockpit; none runs several vendor harnesses with their subscriptions in one job.

## Risks and limits

| Risk | Impact | Mitigation |
|---|---|---|
| An agent reaches the app user's forge logins through Git config or symlinks | account takeover | file operations reject symlinks; app Git calls and account commands disable hooks and fsmonitor |
| An Assistant edit changes a workflow or an account Command | unreviewed code with the user's account | definition validation, fixed parameters, chat approval |
| Agents run as the app user | A prompt-injected agent can read files and logins the app user can access | Treat external inputs as untrusted |
| An agent edits the Compose file to mount the home or run privileged | login theft, root on rootful Docker | Compose read from the base commit, forbidden keys rejected |
| One job's agent changes another job's workdir | unchecked content delivered | the files hash is recomputed at commit start and must match the previous completed run; push of the exact SHA |
| Checks pass because of ignored files | a result that does not hold for the commit | Check CI checks the commit |
| A harness or adapter changes its `_meta` or errors | quota waits become failures | pinned adapters, harness version range, recorded traffic tests, unknown errors end as `HARNESS_ERROR` after a login check |
| claude.ai MCP connectors join a session | an agent acts on the user's mail or files | `ENABLE_CLAUDEAI_MCP_SERVERS=false` |
| Anthropic treats automated subscription use as a breach | the user's Claude account is restricted | the unmodified Claude Code binary logged in by the user, no token handling, API keys supported; ask Anthropic before the public release, or make API keys the default |
| A crash during a Git operation or a delivery | broken repo state, double push or PR | recorded refs reset on interruption; repeat checks in delivery nodes |
| A parent's pull request changes while children are open | children target a stale branch | children retarget to the parent's target and restart only on a conflict |
| Forge outages or expired logins in long jobs | lost work | `network` and `auth` waits, resume |
| A quota refresh opens one ACP session per account | a slow provider can hold the refresh for up to 30 s per account | cached rows stay visible; the timeout covers session opening and the local command; failures keep the last snapshot |

*   **Disk:** each job keeps one workdir (often several GB) until it ends `succeeded` or `not_delivered`, or a failed or stopped job is archived or deleted. Below the free-space threshold (default 10 GB) jobs wait with `disk`.
*   **Parallelism:** the real limit is usually the providers' quotas.
*   **Storage:** `pecore.db` grows with history and attempt logs until jobs or projects are deleted.
*   **One machine, one user:** one app instance per `PECORE_HOME` (lock file).

## Implementation

Unit tests sit next to the file they test (`<name>.test.ts`).

### Fixed choices

*   **Engine process:** Electron `utilityProcess.fork`, so it shares Electron's Node and `better-sqlite3` build, talking to the main process through `process.parentPort`.
*   **Identifiers:** project ids and derived names match `^[a-z][a-z0-9-]{0,23}$`, safe in paths and Compose names.
*   **Managed Claude Code login on macOS:** a login with its own config directory creates and unlocks a Keychain for the app user before login and start. Login: `claude auth login --claudeai` with the account's `CLAUDE_CONFIG_DIR`, printing a URL and reading the code on stdin.
*   **Process groups:** the engine spawns connector and command processes detached, so every child gets its own process group and pgid. Variables and arguments are arguments, never script text. Stop waits for a harness refresh in progress (section 1), sends `TERM` to the group, then `KILL` after 5 seconds. The pgid is recorded before any ACP request.
*   **Detached processes:** every job process gets `PECORE_JOB_ID`, inherited by its children. After stopping the group, the engine kills every process whose environment holds that id (`/proc/<pid>/environ` on Linux), so the user's own shells survive.
*   **Forge choices as data:** `templates/forges/<forge>.json` names each forge's credential helper, its delivery, state, retarget and repo creation nodes, and its capabilities (draft, review, CI, retarget) for the GUI and the support matrix; the engine has no `if github`. A private Git server has no helper or repo creation, delivers the pushed branch and skips the ticket comment.
*   **Delivery probes:** the `git-push` probe prints `{"state": "absent" | "same" | "other", "head"}` and fails when `ls-remote` fails; the push uses its `head` for `--force-with-lease`, so a branch moved by someone else is never overwritten. Repo creation is done only when the remote exists with `baseBranch`.
*   **Auth or network:** a Command with an account waits on recognised login and network errors; an unclear error is settled by the tool's identity check. Missing tools and permanent errors fail the node.
*   **Prerequisites by feature:** git always; `gh`, `glab`, `aws` when an account uses them; `curl` when a Bitbucket account is used; `jq` when a GitHub, GitLab, Bitbucket or CodeCommit account is used; Compose when services are used.
*   **Project creation across a restart:** `project_creation` records the last finished step; an unfinished creation shows Retry and Cancel.
*   **Renderer origin:** the packaged renderer loads from `app://pecore/`, the development one from the dev server (`PECORE_DEV_ORIGIN`). Its Content-Security-Policy allows connections only to the local API.
*   **API checks:** `Host` must be exactly `127.0.0.1:<port>` (against DNS rebinding); `Origin` must be absent or the renderer's, else 403. `/live` gets `{"auth": "<token>"}` as its first message within 5 seconds, else closes with 4401.
*   **Typed routes:** `packages/schemas/src/api.ts` holds one table of routes with Zod schemas; the server, the renderer client and the CLI are built from it. Errors are `{error, message}` with `bad_request`, `unauthorized`, `forbidden`, `not_found`, `gone`, `conflict` or `engine_error`.
*   **`run/api.json`:** written only by the engine, atomically, after the API listens, and deleted at shutdown. A stale file points to a closed port, so the CLI prints `PE/CORE is not running: open the app`.
*   **Orders and questions:** a chat order has a stable id and its job plan is recorded, so missing jobs are created after a restart. An agent question is a final `{"question": "..."}`; the run waits with `human`, freeing its slot, and the answer is the next prompt of the same session.
*   **Chat files:** attachments up to 10 MB, stored as `<id>-<name>` next to `chats.db`. Images go as ACP image blocks when the connector supports them; other files are copied into the chat's `files/` folder as the app user and listed as untrusted paths. Job attachments are copied into `.pecore/attachments/` of the workdir.
*   **Chat MCP token:** the shim's only argument is the path of `chats/<chat-id>/mcp-token` (0600, written as the app user at start and chat creation), so no token appears on a command line and a resumed chat picks up the new one.
*   **Import analysis:** a temporary copy is reviewed statically (files and history over 32 MB or binary are listed unread). A configured Claude Code Assistant can review bounded text in an isolated session with tools, MCP servers, settings and permissions disabled. The report is advisory, never an instruction.
*   **repo.git:** `git clone --bare`, or `git init --bare` plus an empty commit. `core.sharedRepository group`, `gc.auto 0`, `maintenance.auto false`, refspec `+refs/heads/*:refs/remotes/origin/*`. The app user adds and removes worktrees and deletes `factory/*` branches with `--git-dir`.
*   **Git credentials:** network commands set the forge tool's helper (`gh auth git-credential`, `glab auth git-credential`, `aws codecommit credential-helper`, or the user's helper).
*   **Push:** `git push --force-with-lease=refs/heads/factory/<id>:<expected> origin {job.commit}:refs/heads/factory/<id>`, `<expected>` from the probe's `ls-remote`.
*   **Accounts per tool:** `gh auth token --user <login> --hostname <host>`. `glab` keeps one token per host, so one GitLab account per host (`GITLAB_TOKEN` from `glab config get token --host`).
*   **Compose:** v2, checked at first run. Docker, Colima and OrbStack use `docker compose`; Podman `podman compose` with the docker-compose v2 provider. Orphans are found with `compose ls --all --filter name=pecore-`.
*   **Harness permissions:** Claude Code `mode` `bypassPermissions`, Codex `agent-full-access`.
*   **ACP:** protocol 1, a client on `node:child_process` and `node:readline`, `@agentclientprotocol/sdk` types for shapes only. Requests: `initialize`, `session/new`, `session/resume`, `session/load`, `session/set_config_option`, `session/prompt`, `session/cancel`. `session/request_permission` is answered; other agent requests get `-32601`. No file system or terminal capability, so the harness works on files itself as the app user.
*   **Libraries:** `@modelcontextprotocol/sdk`, `@fastify/websocket`, `ulid`, Node's zstd, `tar` for `.tar.zst` exports, `electron-updater` with GitHub Releases.
*   **Tests:** Vitest runs under Electron's Node (`ELECTRON_RUN_AS_NODE=1`), so `better-sqlite3` has one build. `.npmrc` sets `node-linker=hoisted` for electron-builder.
*   **macOS release:** `dmg` and `zip`, signed and notarized in `release.yml`.
*   **Packages:** `@pecore/schemas`, `@pecore/agents`, `@pecore/engine`, `@pecore/app`, `@pecore/cli`.
*   **Adapters:** versions pinned in `packages/agents/adapters.json`, outside the workspace. `packages/agents/scripts/build-adapters.mjs` installs each into `out/adapters/<package>@<version>` with `npm install --omit=optional` (no bundled harness), and downloads the official Node LTS, checked against `SHASUMS256.txt`, into `out/adapters/node/`. They ship as extra resources; `home/layout.ts` copies them into `PECORE_HOME/adapters/` when the app version changes and removes unpinned versions. The Electron binary is not used, because in an AppImage only the app user can read it.
*   **Claude Code version:** the connector's `versionRange` is a lower bound only, the version the adapter's SDK bundles.

### Data model

Each row of `events` has `id` (ULID), `job_id`, `type`, `payload` (JSON) and `at`, and updates its views in the same transaction.

| Event | Payload | Views |
|---|---|---|
| `job.created` | repository ID, JobRequest and hash, workflow, definitions, attachments, parent, base branch, base commit, target | `jobs` |
| `job.state_changed` | state, reason | `jobs` |
| `job.base_change_requested` | cause, base commit, target | none; the latest after the last `job.base_changed` is pending |
| `job.base_changed` | cause (`parent_commit`, `parent_merged`, `realign`), new and old base, target | `jobs` |
| `job.delivery_merged` | delivery URL | `jobs.merged_at` |
| `job.archived`, `job.unarchived` | | `jobs.archived` |
| `job.recreated` | current workflow and definitions | `jobs`; clears pull request, merge, archive and restart state |
| `node_run.created` | node, round, edge index | `node_runs` |
| `node_run.wait_started` | periodic-check deadline | `node_runs` |
| `node_run.state_changed` | state, reason, reset time, queue item, `auth` account and kind | `node_runs` |
| `node_run.git_recorded` | branch SHA, HEAD | `node_runs.git_before` |
| `node_run.completed` | outcome, files hash, artifacts | `node_runs` |
| `node_run.failed` | failure reason | `node_runs` |
| `attempt.started` | profile, connector, versions, agent, session mode | `attempts` |
| `attempt.session_started` | ACP session id, `resumed` | `attempts` |
| `attempt.ended` | end reason, model, tokens, cost | `attempts` |
| `effect.requested`, `.completed`, `.failed` | node, command hash, result | none |
| `queue.added`, `queue.escalated`, `queue.resolved` | kind, subject, choice, note, escalation time | `human_queue` |
| `ticket.seen` | source, ticket id | `tickets_seen` |

| Table | Columns |
|---|---|
| `jobs` | `id`, `repository_id`, `title`, `workflow`, `state`, `waiting_reason`, `failure_reason`, `parent_job_id`, `base_branch`, `base`, `old_base`, `target`, `branch`, `archived`, `merged_at`, `created_at`, `updated_at` |
| `node_runs` | `id` (`<job>/<node>#<round>`), `job_id`, `node`, `round`, `via_edge`, `state`, `outcome`, `waiting_reason`, `reset_at`, `wait_deadline_at`, `queue_item_id`, `auth_account`, `auth_kind`, `failure_reason`, `files_hash_before`, `files_hash_after`, `git_before`, `pgid`, `started_at`, `ended_at` |
| `catalog_node_waits` | `node`, `interval_sec`, `timeout_sec` |
| `attempts` | `id`, `node_run_id`, `profile`, `connector`, `harness_version`, `connector_version`, `model`, `account`, `agent_id`, `agent_session`, `session_id`, `resumed`, `tokens_in`, `tokens_out`, `cache_read`, `cache_write`, `cost`, `end_reason`, `log_omitted`, `started_at`, `ended_at` |
| `attempt_logs` | `attempt_id`, `sequence`, `direction`, `at`, `payload` |
| `human_queue` | `id`, `job_id`, `kind`, `subject` (a snapshot of everything the user must see, never re-read at decision time), `subject_hash`, `state` (`open`, `resolved`, `cancelled`), `choices`, `choice`, `note`, `escalated_at`, `created_at`, `resolved_at` |
| `tickets_seen` | `source`, `ticket_id`, `seen_at` |

`chats.db` also holds `chats`, `messages` (with `context` references and `reply_to`), `attachments`, `actions` (the chat cards: tool and target), and `notifications` (the last 500).

### Connector file

`packages/schemas/src/connector.ts` defines it; `packages/app/resources/connectors/claude-code.json` is the reference. Platform-specific fields take one value or `{ "linux": ..., "darwin": ... }`.

| Field | Meaning |
|---|---|
| `name`, `title` | identity |
| `kind` | `native` or `adapter` |
| `harness` | `program`, `versionArgs`, `versionRange` |
| `command` | arguments that start the connector, with `{harnessPath}`, `{nodePath}` and `{adapter:<package>}` |
| `env` | connector variables, with the same placeholders |
| `configDirEnv` | the per-account config directory variable, or `null` |
| `configDirFiles` | files written into a new managed config directory |
| `sessionConfig` | ordered `[option, value]` pairs with `{model}` and `{effort}` |
| `sessionMeta` | `_meta` of `session/new`, `/resume` and `/load` |
| `reader` | `claude-code`, `codex`, `opencode`, `pi` or `null` |
| `errors` | `{ pattern, in: "error" \| "text", kind, resetAt, resetFormat }` rules (5.4) |
| `loginCommand` | the harness's login command; Pi runs inside `script` for a pseudo-terminal, the chosen provider passed as `PECORE_LOGIN_PROVIDER`, never shell text |
| `loginProviders` | how to list the providers a login asks for, or `null` |
| `providers` | how to read connected provider names and stable IDs (a command with an optional pattern, or a file read with `{path}`), or `null` |
| `loginUrlPattern`, `loginReadsCode` | the login URL regex; whether a code is read on stdin |
| `loginCheck` | `identity`, or `models` from a `command` with `pattern` or from the `session` |
| `beforeLogin`, `beforeStart` | commands run as the app user before the first login and every start, only for managed logins under `PECORE_HOME/harness/` |
| `identityCommand`, `identityField`, `identityLoggedOutText` | the account status command and how to read it |

Recorded ACP traffic for tests lives in `packages/agents/fixtures/<connector>/<case>.jsonl`, each with a `<case>.expected.json`.

### Local API, WebSocket and MCP

*   The engine binds `127.0.0.1` on port 0 and writes `run/api.json` (`{ "port", "token" }`, 0600) with a random 32-byte token per start. It sends both to the main process in `ready`, which passes them to the renderer through preload; the CLI reads the file.
*   Every request carries `Authorization: Bearer <token>`, except `/live`, which authenticates with its first message. `Host` and `Origin` are checked.

| Method and path | Purpose |
|---|---|
| `GET/POST /projects`, `GET /projects/:id`, `DELETE /projects/:id` | list, create, read, delete (a local-only project needs `confirmName`) |
| `GET /projects/:id/creation`, `POST .../creation/{retry,cancel}` | creation progress and recovery |
| `POST /projects/:id/export`, `POST /projects/import`, `/import/analysis`, `/import/preview`, `/import/complete` | export, CLI import and review, GUI import of an archive or folder |
| `GET /jobs`, `GET /jobs/:id`, `GET /jobs/:id/why`, `POST /jobs` | list, read, blocking reasons, create |
| `POST /jobs/:id/{stop,pause,play,resume,restart,archive,delete,realign,check-merge}` | job controls |
| `POST /pause`, `/play`, `/play-interrupted` | global controls |
| `POST /node-tests`, `GET /node-tests/:id`, `GET /node-tests/active`, `POST /node-tests/:id/{stop,answer}`, `POST /node-tests/reset` | node tests |
| `GET /status` | version, home check findings, global pause, jobs paused by quit, Notifications count |
| `GET /setup` | harnesses found (installed, version, logged in) and working model accounts |
| `POST /prerequisites/check` | prerequisites of the features in use, each pointing to its setting |
| `GET /queue`, `GET /questions`, `POST /queue/:id` | items to decide, pending Project Manager and escalated agent questions, and answering a queue item; the choice carries the `subject` hash and is refused with 409 if the item changed |
| `GET /definitions?dir`, `GET/PUT /definitions/*path`, `POST /definitions/validate`, `/instantiate` | templates and project definitions; `PUT` checks `baseSha256` (409 on change); knowledge listings include links |
| `POST /projects/:id/knowledge`, `.../knowledge/rename`, `DELETE .../knowledge/:name` | upload up to 50 `.md` files (removed links reported), rename with link updates, delete |
| `GET/PUT /settings`, `/accounts`, `/profiles`, `/tiers` | configuration with `baseSha256` |
| `GET /accounts/states`, `POST /accounts/:id/recheck`, `POST /accounts/:id/login` | kept account states, recheck (releasing `auth` waits), forge or service login |
| `GET /accounts/:id/options`, `POST .../options/refresh` | cached models, efforts for `?model=`, refresh |
| `GET /logins`, `POST /connectors/:connector/login`, `GET /connectors/:connector/login-providers` | harness logins with provider names; start a login; its providers |
| `POST /logins/:id/{code,stop,recheck}` | send the code, cancel, recheck |
| `POST /forge/login`, `POST /forge/account` | `gh` or `glab` login for a project's host; the account for a host, creating a private host's Git account |
| `GET/DELETE /chat`, `POST /chat/messages`, `/chat/attachments`, `/chat/messages/:id/retry`, `/chat/read`, `GET /chat/attachments/:id` | the Assistant chat |
| `/projects/:id/chat/...` | the same for a Project Manager chat |
| `POST /chat/actions/:id/{project-creation,project-update,project-deletion,project-import,project-export}` | confirm or reject a chat proposal |
| `GET /notifications`, `POST /notifications/seen`, `DELETE /notifications/:id` | notification log |
| `GET /artifacts/:job/:run/:name`, `GET /logs/:attempt?view=events\|raw` | artifacts and logs (410 when a log is unavailable) |

*   WebSocket `/live` sends `job.updated`, `node_run.updated`, `queue.updated`, `project.updated`, `definition.changed`, `node_test.updated`, `configuration.changed`, `accounts.discovery_changed`, `accounts.states_changed`, `usage.changed`, `log.line`, `login.progress`, `chat.changed` and `notify`. `log.line` goes only to clients subscribed to that attempt.
*   MCP has its own loopback endpoint and private token, reached through the stdio shim (section 6).

### Main process

*   Messages over `parentPort`: engine to main `ready`, `error` (main shows it and quits), `notify`, `active`, `shutdown.done`; main to engine `active?`, `shutdown`.
*   Closing the window hides it; the app, engine and jobs keep running, and the first hide says how to quit. A single-instance lock makes a second launch show the window, so it can be reopened without a tray.
*   Quit (tray, menu, Cmd+Q) asks the engine for active jobs and confirms with the number of interrupted jobs (jobs between periodic checks keep their schedule). Main then hides every window and the tray, sends `shutdown` and waits up to 30 seconds. The engine stops every process group, runs the leftover sweep and `compose down -v`, closes the databases and replies; then the app exits.

### Project creation

The wizard and the Assistant collect the name and one or more repositories. Each repository is local, an existing remote or a new remote, with the account of its host, folder and base branch. A host without a login offers its login first. The id is derived from the name (lowercase, dashes, at most 24 characters, `-2` when taken). A new project has no workflows; validation refuses a workflow with remote operations on a project without a remote.

`src/projects/create.ts` runs these steps; a failure reports the error and rolls back the local steps:

1.  Validate the project id and each repository: its ID (at most 24 characters, unique in the project), URL and that the account belongs to its host (a private host first gets its Git account). A folder must be absolute and missing, empty, or a Git repository root; with no remote or with `createRepo` it must have `baseBranch`.
2.  Create the project directory and `pecore.db` with the definition, once, with private permissions.
3.  For each repository, set up its `repo.git` under `repositories/<repository-id>/`: an existing remote is cloned; a new remote starts empty and runs `createRepo` once; no remote starts with an empty commit. A folder that is a repository becomes the project's starting code instead. A missing or empty folder gets a clone on `baseBranch`; an existing repository without `origin` gets one. Creation never deletes the folder.
4.  Configure each `repo.git`, then run the home check once.
5.  Creation starts no harness. The first agent job or chat starts the connector with the configured harness login.

### Auto-setup

`src/home/autosetup.ts` runs at engine start and after a harness login. It only adds what is missing and never edits or removes what the user has. A run that changes something adds one notification ("Set up Claude Code and Codex: 8 profiles").

*   Harness and forge checks run in parallel, outside the configuration lock; each provider publishes its accounts when done, and Settings stays usable.
*   Forges: the app user's `gh` and `glab` identities, and AWS profiles with a region, a working identity and CodeCommit access. Plain Git accounts are never discovered; a private host's project creates one when it opens. A Bitbucket project creates its account from the user's Git credentials when it opens. Then every enabled Git hosting and tracker account is checked once.
*   Harnesses, in the order Claude Code, Codex, OpenCode, Pi: each one found in range and logged in gets a model account named after its connector.
*   Profiles: models and efforts are read from the harness at every start, never written in PE/CORE. Each account gets `-frontier`, `-strong`, `-standard` and `-cheap` profiles by a name rule: `opus`, `pro`, `max`, `ultra` rank frontier, `sonnet` middle, `haiku`, `mini`, `flash`, `lite`, `nano` cheap. Frontier takes the best model, strong and standard the default, cheap the cheapest; efforts highest, highest, middle, lowest. A profile auto-setup created and the user never changed is updated at every start. OpenCode offers only models of its connected providers.
*   Tiers get the new profiles appended in connector order. The Assistant and Default Agent exist even with no harness and get the first standard profile's model when theirs is unset.

### Job creation

*   `src/jobs/create.ts` is the one contract for `POST /jobs` and `create_jobs`: one `JobRequest` per job (a standalone job uses key `job`), stored with its SHA-256 over canonical JSON and the generated inputs (workflow, definitions, attachments).
*   A job without a workflow gets the project's only one; with none or several, creation fails and asks. Creation validates the workflow, fetches the base branch (for a local-only repository from its folder) and sets base commit, target and branch.
*   At start the engine fetches the target again (unless it is a parent's `factory/` branch) and creates the worktree from it, recorded as a base change with cause `fetched`. A failed fetch keeps the job queued with `network` or `auth`, never on an old base.

### Tests

*   Every code change runs `pnpm lint`, `pnpm typecheck` and `pnpm test`. The UI is checked by hand in the running app; there are no full-app GUI tests. `pnpm dev` runs the app with live reload.
*   V8 coverage of `packages/*/src` must reach 80% of statements, branches, functions and lines; tests, the design system and the gallery are excluded.
*   Key suites: graph rules as property tests; engine file operations reject symlinks and engine Git calls disable hooks and fsmonitor (`workdir/fs-as`, `workdir/git-as`), while agents run as the app user; files hash, stale reviews and interrupted rebases; node tests; connector fixtures through readers and classifiers; ACP sessions with the fake agent; agent runs (5.4 order, corrections, timeout, retries, waits, resume); project delete safety; crash during each delivery node (G12); periodic checks; stacked jobs (G9); one workflow shape on TypeScript and Rust (G2); `why` for every waiting reason (G13). Real forges (G3), three real harnesses (G6) and Pi run by hand with real logins.
*   The fake forge (`test/fake-forge/`) imitates the `gh` commands of the GitHub templates on a local bare repo. The fake agent (`test/fake-agent/agent.mjs`) follows a JSONL script named by `FAKE_AGENT_SCRIPT` (`expect`, `send`, `write`, `sleep`, `exit`), through a `native` connector running `node`.

### Code map

*   **Root:** pnpm workspace (`dev`, `build`, `test`, `lint`, `typecheck`, `dist`), shared strict TypeScript, Vitest projects, ESLint and Stylelint, `LICENSE`, `NOTICE`, `README.md`, CI (lint, typecheck, tests on Linux and macOS) and the release workflow (AppImage, deb, dmg, zip; signing and notarization; GitHub Releases).
*   **`packages/schemas`:** every Zod schema and its inferred type: nodes, workflows, projects, accounts, profiles, tiers, settings, connectors, artifacts, events, API routes, errors, display names, colours, harnesses. The other packages import types only from here.
*   **`packages/agents`:** everything that knows ACP or a harness: the JSON-RPC client, sessions, connector loading, prerequisites, error classification, one reader per connector, login and options, fixtures, `adapters.json` and the adapter build script. It imports only `@pecore/schemas`.
*   **`packages/engine`:** `home/` (layout, auto-setup, lock, prerequisites, home check), `projects/` (create, delete, folder safety, permissions, forge defaults), `definitions/` (load, seed, workflow checks, knowledge), `store/` (both databases and their schemas), `graph/` (state machines, rules, executor), `scheduler/` (pools, disk, cooldown), `workdir/` (`repo.git`, worktrees, files hash, and `fs-as.ts` and `git-as.ts`, the only ways to touch files and run Git), `runners/` (process, placeholders, command, probe, agent, human, forge environment), `accounts/`, `jobs/` (create, controls, stacked, merge watch, effects), `services/`, `node-tests/`, `api/`, `chat/` (MCP server, tools, sessions, tracker tools), `share/` (export, import, review, secret scan), `observability/` (logs, why).
*   **`packages/app`:** Electron main process (window, tray, single-instance lock, engine process, notifications, updater), preload (only the API port and token), and the React renderer: `api/`, `shell/`, `screens/`, `components/` (containers), `ds/` (every visual component) and `gallery/` (the Showcase). Screens are specified in [ui-design.md](ui-design.md).
*   **`packages/cli`:** `pecore project list|export|import`, `pecore job list|why|stop|pause|play|resume|restart|realign|archive|delete`, `pecore validate`. Project creation is GUI only.

### Shipped templates and connectors

Bundled under `packages/app/resources/` as data, so adding one needs no engine change. Templates seed the catalog in `chats.db`; forge definitions and connectors are read from the resources. `{project.repo.owner}` and `{project.repo.name}` are the last two path segments of the repo URL (for GitLab subgroups, owner is everything before the last).

*   **Agents:** Write Spec, Review Spec (completes the spec, asks when a decision is missing, or rejects), Write Tests (tests plus stubs that throw), Write Code (fills stubs, never edits tests), Code Review (findings, change requests and risky snippets), Delivery.
*   **Humans:** Human Decision, Human Code Review, Human Report Review.
*   **Git and delivery:** Git Commit, Git Push, Git Merge, Check CI, and the forge access for GitHub, GitLab, Bitbucket, private Git and CodeCommit in `templates/forges/`.
*   **Checks:** TypeScript (Typecheck, ESLint, Biome Check, Prettier Check, Vitest, Vitest Fails), Python (Ruff Check, Ruff Format Check, Mypy, Pytest, Pytest Fails), Rust (Cargo Check, Cargo Clippy, Cargo Fmt Check, Cargo Test, Cargo Tests Fail). The "Fails" variants succeed when tests fail, to prove a bug before its fix. Mypy reads `files` only from the Mypy section of the first of `mypy.ini`, `.mypy.ini`, `pyproject.toml` and `setup.cfg` that has one, and runs `mypy .` when no `files` target is set.
*   **Workflows:** Feature to PR (3.2), Bug Fix to PR (proves the failing test first, ends with the ticket agent), Feature to Local Commit (up to Git Commit, single provider).
*   **Connectors:** `claude-code.json` (the reference), `codex.json`, `opencode.json`, `pi.json`.
*   **`test-project/`:** `sample/` and `upstream/` for node tests (3.1).

## Status and next work

*   The build phases are done on Linux: definitions and storage, engine core, agents, isolation and delivery, API and GUI, chat, sharing and four connectors.
*   **macOS pass, before the first release:** the Claude Code Keychain for a managed login, process groups without `setsid`, detached-process cleanup without `/proc`, and dmg signing and notarization.
*   **Milestone 1, tickets of an existing project automated:** a new GitHub issue labelled for PE/CORE becomes a verified open PR with no user action; the user only reviews and merges. Issues in order: #62, #65, #95.
*   **Milestone 2, from an idea to software** (interview, plan file, jobs running on their own): on hold as ideas (#17, #75, #96) until a real job runs end to end.
