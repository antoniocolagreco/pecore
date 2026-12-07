# PE/CORE UI

*   **Author:** Antonio Colagreco
*   **Related:** [Product and engineering design](design.md), [repository workflow](repository-workflow.md)
*   **Maintenance:** this document describes the current UI. A product decision updates it, and [design.md](design.md) when needed, in the same commit. Visual details (colours, pixel sizes, icons) live in `ds/` and the Showcase, not here.

## Problem

PE/CORE runs many jobs at once, each through a workflow graph of agents, checks, reviews and deliveries. The user leaves it working and comes back. They need two answers at once: what waits for them, and what was delivered.

## Goals

*   **Attention first:** from any screen the user sees how many items wait for them and reaches one in one click.
*   **Clear results:** a finished job shows its outcome, changes, checks and delivery, from recorded data only.
*   **Diagnosis in two clicks:** from Factory to the live log of a running node, and from a failed job to the failing node run.
*   **Everything in the GUI:** every function has a screen; no step needs a file editor or a terminal.
*   **Safe confirmations:** a confirmation approves exactly what the user saw.
*   **Minimal:** nothing on screen that the user does not need to act or decide.
*   **Small screens:** everything works in a 1024×720 window.
*   **The user controls what leaves the app:** outside a workflow, nothing is posted to an outside service without the user's approval or order.

## Non-goals

*   Translation: the UI is in English only.
*   Invented figures: no job progress percentages, no quota except provider-reported quota, no LLM-written summaries.
*   A graph of stacked jobs: stacks are a tree in the lists.
*   Project language detection.
*   Forge actions on delete: deleting a job or project never touches the remote.

## Terms

*   **Factory:** the home screen, a summary dashboard.
*   **Notifications:** the items to decide (open `human_queue` rows except a job agent's question until the Project Manager escalates it, plus the Project Manager's own waiting questions) and the notification log. Its counter counts items to decide plus unseen notifications.
*   **Workflow:** a graph of steps that use node templates, and the only name for it in the app, engine, API, project files and CLI.
*   Agents, the Assistant and Project Managers use the app user's harness logins.
*   **Back edge:** an edge to a node that already ran in the job, for example `review` to `code`.
*   **Home check:** the start-up check of `PECORE_HOME` permissions.

## Screens

| Screen | Placement |
|---|---|
| Factory, Jobs, Usage, Notifications, Projects, Nodes, Workflows, Agents, Settings, Showcase | centre, menu items |
| Job view, project page, workflow editor, node editor | detail pages |
| New project wizard | full page |
| Assistant or Project Manager chat | right panel on every screen |

## Shell

### Navigation

*   Window: menu on the left, page in the centre, chat on the right. The chat starts at 35% of the width (at least 340 px) and never exceeds the smaller of 640 px and 40% of the window. Drag its left edge or use the arrow keys on it to resize.
*   The menu starts collapsed, collapses again below 1024 px, and the top-left button toggles it. Collapsed, it shows icons with their names on hover. Expanded, it shows "PE/CORE".
*   One list, no group titles: Factory, Projects, Jobs, Usage, Notifications, Nodes, Workflows, Agents, Settings, Showcase. Under it, the open page's sub-navigation: Projects, Settings or Showcase sections.
*   Back and Forward (mouse buttons, Alt+Left/Right, Cmd+[ and Cmd+]) restore the filters, search, tab, expanded sections and scroll of that visit. A new visit starts with the page defaults.
*   A project's workflows and settings are reached through Projects.

### Top bar, tray and command palette

*   Top bar: command palette button and global pause and play, showing the pause state. Notifications is a menu page, not a bell.
*   The top bar stays in place and blurs the main-panel content as it scrolls underneath.
*   A system notification appears only when the window is not focused.
*   Tray: number of running jobs and items to decide; "Open PE/CORE" and "Quit". Closing the window keeps the app and its jobs running.
*   Command palette (Cmd+K or Ctrl+K): search jobs, projects, workflows and nodes; run the selected job's Pause, Play, Stop, Resume or Archive, the controls without a confirmation; open any screen.

## Factory

*   Counters, each opening a filtered view: items to decide (Notifications), Needs you, Failed, Working, Waiting (Jobs filtered by label). No token or cost counters.
*   After a restart with jobs paused by the quit: "Play interrupted jobs".
*   Compact rows of unfinished jobs, 15 or more in a 1080 px window: project, title, current node, state, waiting reason with time ("Quota until 15:40"). Stacked jobs indented under their parent. A Needs you row opens its target (see Job states).

## Jobs

*   Every job, with text search, project, state label and archived filters. Title links in the accent colour.
*   Columns: title, project, state, current node or final outcome, waiting reason, duration (creation to end or now, waits included), updated.
*   Stacked jobs as a collapsible tree. Row actions on hover, per the controls table.
*   A project page shows the same table, without the Project column, in its Jobs tab.

## Usage

*   A full-width page from the main menu. Each installed harness is a card; its connected provider accounts are rows. An installed harness with no account says Not connected.
*   Each account has two entries, 5-hour and Weekly. A reported entry shows its used percentage, a progress bar and the reset time when the provider reports it. The current Claude Code and Codex commands report percentages, not quota token counts.
*   An unsupported or unreported window says Unavailable. A provider with no quota says Quota unavailable; the page never derives quota from job logs, context windows, local session use or prices.
*   The page shows the stored snapshot at once; opening it starts no read. The engine reads the existing logins in the background from app start and every 5 minutes, each harness on its own, so a row updates when its own read ends and a slow or failed harness leaves the other rows visible. A row with no snapshot yet says its quota has not been read and fills when the background read ends. Refresh is disabled only while the engine is disconnected; it never disables during a read and shows no loading state. It starts the reads, and a harness whose read is already running is not read again. Loading keeps the page layout with placeholders. A failed refresh keeps the previous snapshot, marks it Not updated and shows its read time; an old snapshot alone shows Stale.
*   OpenCode and Pi show Quota unavailable because their current interfaces provide no verified quota source. Claude Code and Codex use their own local `/usage` and `/status` commands through the pinned ACP adapters, with recorded traffic as the evidence.

## Job view

*   Header: title, project, branch, state and controls. Waiting reasons are persistent toasts with an Open action when they lead somewhere; a restart from Start is a persistent toast too, with its reason.
*   A job works in one repository and opens at most one pull request there. The New job form asks for the repository when the project has several. The Project Manager declines a ticket that needs changes in several repositories and asks the user to split it into one ticket per repository.
*   An agent calls `fail_job` when the work cannot continue within the job, for example when it finds it needs a second repository. The job shows Failed and a persistent toast with the agent's reason. The job notification shows the same reason.
*   **Graph** tab: the workflow graph at its saved `layout`, each node as the node card used in Nodes with its state, step name and round under it. Back edges are curved arrows with the round count. The running node pulses. Nodes with no run are Pending. A node between periodic checks shows "Waiting · next check 14:32", and the job lists show the same time.
*   **History** tab: node runs in order, for example "test · round 1 · failure · 0m 42s".
*   **Request** tab: the full request and its attachments. Every node receives the request.
*   The selected node shows its latest run, earlier runs, duration, attempts, tokens, cost, artifacts and the attempt log.
*   Log: the attempt's messages, as text, tool calls and results, live while running; "Raw" shows the stored JSON lines. Only the open log streams. Logs stay until the job or project is deleted; an import without logs shows "Log unavailable".
*   Artifact viewer: BDD scenarios, the diff with risky snippets first, the code review with every review, its comments, change requests with their status and risky snippets, commit SHAs, pull requests, feedback and execution logs.
*   Result, for a finished job, above the tabs: state and outcome, files changed, check nodes with their last outcome, the latest code review, the delivery link ("Merged" only when `merged_at` is set). No summary text unless an artifact provides it. A forge that cannot retarget a stacked child's pull request shows a persistent "Pull request" notice naming the target it could not move to.

### Job controls

Each control has a tooltip saying what it does.

| Control | Enabled in | Effect |
|---|---|---|
| Pause | running, waiting | Finishes the running node, then holds. Global pause also keeps queued jobs from starting. |
| Play | paused | Continues from the next node. |
| Stop | queued, running, waiting, paused | Kills the running node; the job ends Stopped. No confirmation. |
| Resume | failed, stopped | Restarts the failed or stopped node in the same workdir; when a pull request change request is pending, restarts from Start. |
| Restart | final states | Throws away the workdir, commits, artifacts, logs and agent sessions, then runs the job from Start with the current workflow and the same request. Confirms first; an archived job is unarchived. |
| Realign | queued | Moves the job onto the current head of its target branch, or onto another target branch. A running job keeps its base. |
| Check merge | a delivery not yet merged | Asks the forge whether the PR is merged; the interval check applies completion and restarts. Opening the job view does it once. |
| Archive | final states | Hides the job from default lists. |
| Delete | final states, no unfinished children | Confirms and lists what is removed: workdir, local branch, artifacts, logs, history. Nothing on the forge is touched. |

## Notifications

*   One list for all projects. First the items to decide, oldest first, with a dot: kind, project, job when there is one, age. Then the notification log, newest first: title, text, age; a row opens its job or item, and its trash button deletes it. Opening the page marks notifications seen. Empty: "Nothing new".
*   A Project Manager question shows its question and opens the Project Manager chat at it. It stays in the list until answered, skipped or no longer needed. A job agent's question appears only after the Project Manager leaves it for the user; a question the Project Manager answers adds no item and sends no alert.
*   The detail pane appears only for an open queue item to decide. It renders the item's `subject` snapshot, never a file read at decision time, and sends the decision with its sha256. If the item is resolved or cancelled meanwhile (for example by a restart), the detail locks and links to the new item, if any. An item kept from before a restart, cancelled or already resolved, shows its metadata, note and link without loading the files Restart removed; a resolved item from the current run keeps its artifacts. An item already in the list shows at once; a resolved or cancelled item linked from the log is read when it is opened. While a selected item loads, the pane shows a detail skeleton. Artifacts inside it show skeleton lines while they load, and the outcome buttons and note stay visible.
*   **Human review:** the title is the node's interface (Decision, Code review, Report review), each its own component. Code review shows the diff from the last commit a human review approved, risky snippets first; the user comments on lines, and any answer adds all comments and an optional note as one human review to the code review. With Skip without risky snippets on, the review does not appear when the code review has no risky snippets. A code review that does not match the shown diff is left out, with a notice that it is out of date. Report review shows the selected outputs. Decision shows the read outputs. One button per outcome, and a note field when an outcome takes a note.
*   **Round limit:** shows which edge reached its limit; allow one more round or end the job.
*   **Comment to post:** project, ticket and the exact text proposed by the Project Manager, with Post and Reject.

## Assistant chat

### Which chat

*   One panel on the right of every screen, no page of its own. Inside a project (its page, sub-pages and its workflow and node editors) and on a job's page it shows that project's Project Manager; elsewhere the Assistant. Each chat keeps its history. Switching page switches the conversation and discards unsent text.
*   The Assistant reads every project but does no project work. Asked for it ("add a job to Shop to fix the login"), it passes the order to Shop's Project Manager and says so in one line, never "done". The order appears in the Project Manager's chat from "Assistant". The Project Manager's final reply, or its failure, appears in the Assistant's chat under its name and project ("**Aura** Shop").
*   Each project gets the first free Project Manager name and colour from the 18 hues.

### Messages

*   Replies are GitHub Markdown, with tables in the design-system table and fenced code highlighted like the editors. A block with an unknown language stays plain text.
*   User messages sit in a neutral bubble. Assistant replies have no bubble and no name. Messages have no avatars and no timestamps. A Project Manager message in the Assistant's chat shows its name and project above a bubble tinted with its colour; an order from the Assistant in a Project Manager's chat shows "Assistant" above an accent-tinted bubble. Such messages longer than 280 characters are cut at a word with "Show more".
*   The reply streams as it is written, finished blocks stay still and new blocks fade in once. Animated dots show the agent is working. While the user follows the bottom, the chat scrolls smoothly; scrolling up stops the follow. Reduced motion removes the fade and the smooth scroll.
*   A running, failed or interrupted message shows its state. A failed message shows the provider's own error text, never a raw error object.
*   An empty chat shows the avatar, "Welcome", a subtitle and three suggestions that send their text: the Assistant offers "Create a new project", "Show running jobs" and "Review notifications"; a Project Manager offers "Inspect repository structure", "Create a new workflow" and "Check recent jobs".
*   The header shows the Assistant's icon or the Project Manager's avatar.

### Composer

*   Compact and Clear sit beside Attach, inside the composer. Clear asks for confirmation.
*   Enter sends, Shift+Enter adds a line; the cursor stays in the box after sending.
*   Files: the clip button, paste (for example a screenshot) or drop anywhere on the panel. Any type, up to 10 MB each, shown as square tiles with a remove button. When the model cannot read images, an image is refused with the reason.
*   `/` opens the chat commands (today `/compact`). `@` searches the projects, jobs and workflows the chat can reach; choosing one replaces the context chip. Arrows move, Escape closes and keeps the text, a failed search shows its reason.
*   Context chip: one reference with its scope, such as "Project Shop" or "Node Write Code (project Shop)". It follows the current screen; pinning keeps it; removing it sends the next message with no context. "Ask the AI" from an editor focuses the chat with that object as context.

### Actions and cards

*   What the agent did appears under its reply. A change (create a job, answer a question, add a node or workflow, comment on a ticket, pass an order) gets a card linking to its result. Reads become one grey line: "Read: projects, job status". A refused tool call shows no card; the agent retries or explains.
*   An action that changes a remote shows a card with its inputs, account and target; Approve runs it once, Reject dismisses it. Reads run directly.
*   "Change project" lists each change as "old → new" with Confirm and Reject. A deletion card shows the project, each repository folder and what is removed; a project with no remote also asks for its name to be typed.
*   Choices from an agent are a form card: radio buttons, checkboxes, short text, "Other" on every choice question, and a "Recommended" badge. Send posts the answers as the user's message. A skipped form shows "Not answered".
*   A job agent's question appears in the Project Manager's chat as "Agent question" with a link to the job. The card shows the question and an answer field; answering resumes the job. The Project Manager answers when the project's knowledge, workflows or ticket decide it; otherwise the question becomes one item in Notifications and waits for the user.
*   The Assistant and the Project Manager read tickets, Confluence, Jira, Linear, GitHub and GitLab links on the connected accounts without a card, choosing the account the link names, else the project's tracker account, else the only one that fits. A ticket link, web pages and files sent together become one job request.

### Compaction

*   Compact or `/compact` sends the harness's own compaction command; the chat shows a divider, no reply.
*   Automatic compaction at the maximum threshold, or after five idle minutes above the automatic threshold, from the agent's settings.
*   Replies set the unread marker and, with the window unfocused, a system notification ("Assistant replied", "Shop: Project Manager replied").

## Projects

*   Cards: project name, Project Manager avatar and name, repository names and job states.
*   "New project" and "Import" side by side, also in the empty state. The sidebar lists the projects with their Project Manager avatar; the open one is highlighted.
*   When the remote host has no Git hosting login, the project page offers Log in for that host, with the same login flow as Settings. Bitbucket Cloud and a host other than GitHub, GitLab or CodeCommit use the user's Git credentials and need no login; opening a Bitbucket project adds its account.

### Project page

*   Header: project name and the open tab's actions. Tabs: Jobs (default), Settings, Variables, Workflows, Knowledge, PM. Jobs and Knowledge are full width; the others are centred. A project whose creation did not finish shows a persistent message with Resume creation instead of the tabs.
*   **Jobs:** the project's jobs and New job, a dialog with Title, What to do, Repository and Workflow. Repository is preset when the project has one. Workflow is preset and locked when the project has one; with none, the dialog says to add one in Workflows.
*   **Settings:** General holds the project name and tracker. Repositories lets the user add, select and remove repositories. Each repository has its own optional remote, Git hosting account, checkout folder, base branch, branch update strategy and Compose file. A repository with a remote also shows a read-only Pull request states line (draft/ready, change requests, CI, conflicts, comments, retarget, each marked unknown or unsupported when its forge does not expose it). The forge account lists the accounts on the repository's host and selects the only match. Account pickers label options `Provider · Technology · Account · Site`. Danger Zone deletes the project. Actions: Export, Discard, Save.
*   **Variables:** project variables workflows can reference. Discard and Save.
*   **Workflows:** the selected workflows with links to their editors.
*   **Knowledge:** a file manager of the project's Markdown files, filling the height. New file, Upload (several `.md` files; links to files not in the project are removed and listed in a dialog), Rename, Delete file (listing links that would break) and Save. Files show as a plain sheet with Markdown highlighting, broken links in red and formatting warnings in yellow. Save is refused while a link is broken. Unsaved changes ask before switching file. Links use bare names, such as `[naming](naming.md)`. At 640 px or less the list sits above the editor.
*   **PM:** the Project Manager's agent, identity and context. Save.

### New project wizard

The wizard requires at least one repository. Each repository has its own checkout folder and base branch. A remote and Git hosting account are optional. Settings allows removing a repository after all its jobs are archived, while keeping at least one repository in the project.

1.  **Inputs:** project name and one or more repositories. Checkout folders default to the project folder plus the repository ID. A host with no login shows Log in; a private host or Bitbucket offers "Use Git credentials". The wizard assigns a free Project Manager identity and the Default Agent. Workflows are added after creation.
2.  **Create:** the tasks of design.md "Project creation", each with its state. A failure undoes the done tasks, says why and returns to Inputs with the values kept. A repo created on the forge is never deleted; the page lists it.
3.  No logins page: logins belong to the user and live in Settings > Accounts.

Cancel on Inputs discards; Cancel during Create undoes the done tasks.

### Import, export and delete

*   **Import:** choose a PE/CORE export archive or folder. The dialog warns to review every script and prompt, shows the findings and what the checks covered, maps each forge account to a local one (preselected when only one fits) and asks a new id only when the original is taken. The Assistant offers the same in chat with Confirm and Reject.
*   **Export:** "Include job history", then a save dialog defaulting to `<project id>.tar.zst` in Downloads. History omits attempt logs. Possible secrets are listed with "Export anyway". The Assistant does the same and reports the path.
*   **Delete:** names each repository folder and lists what is removed: the folders, project directory, workdirs, project database with artifacts and logs, definitions, service containers. Remote branches and PRs stay. A project with no remote warns that its code exists only there and asks for the name to be typed. Disabled while a job runs.

## Workflow editor

*   Shared workflows are edited from Workflows; Duplicate copies the graph. A project's Workflows tab adds or removes workflows. Opened from a project, an agent step can select Knowledge documents, which the agent receives inline.
*   A horizontal palette, filterable by name, kind and tag, scrolls by dragging. Nodes look the same everywhere: palette, canvas and job graph use the node card from Nodes. The step name shows under the card when it differs from the template's. Start and End are fixed, green and red, movable on the grid.
*   A node with Repeat shows a clock with "Checks every 30 s, up to 30 min" as tooltip, in Nodes, the palette and the canvas.
*   Hovering a card shows a handle on each side; drag from it and drop on the target card. The router chooses ports, avoids obstacles and updates while cards move. Labels sit on or beside their arrow without overlapping. Success paths are green, failures red, other returns amber.
*   Arrange lays the flow left to right; it is used when no positions are saved. Save records positions in `layout`. Released cards snap to a free grid cell.
*   Connecting to End asks for the outcome once; Success and Failure set the job result directly, other outcomes prefill one the user can change. Dragging an arrow's end moves it and keeps its outcome; dropping it on empty canvas, Delete or Backspace removes it.
*   Inspector for a node: read-only kind (and interface), Reads from (a multi-select of steps whose latest outputs it receives), Inputs (each data type the node needs and the step it comes from, or that no source is chosen), and Results, each in its own box with the data type it produces or "No data", its outgoing connection to a step or End, and a remove button for that connection. Max rounds sits on an outgoing connection, with an info icon; it caps the steps of one job, repeats included, and 0 means "No limit". For an agent step: Agent (Default Agent or another) and Session (Job, Node, New, or the template's). In the inspector of a step that produces a SHA on success, **Advanced** holds **Unblock child jobs** ("Child jobs can start from this commit"). Edit definition opens the shared node; Remove node removes it and its arrows.
*   Clicking empty canvas, Start or End shows Workflow settings: Name (free text).
*   Validation marks the faulty node or edge with the card names; a missing input names its source.
*   The page does not scroll: canvas and inspector fill the height, and the inspector (29% of the width, at most 420 px) scrolls inside under a fixed title. On narrow pages it sits below the canvas.
*   Delivery ends a workflow that opens a pull request; its `needs_rework` result connects to an agent step. Git Merge ends a workflow that merges without a pull request; a conflict restarts the job from Start with the conflict as feedback, like a pull request conflict.

## Node editor

*   Opened from a workflow or Nodes. A centred page with one card. Header: node name, Delete node, Save, and Back to nodes. Tabs: Edit (default) and Test; switching keeps unsaved changes. Only the fields that apply to the kind appear. Creating and editing show the same fields.
*   New Node offers Agent, Command and Human; a saved node shows its kind as text, "Chosen when the node was created." A Human node offers Decision, Code review or Report review.
*   Fields: Name (free text, such as "Jack !!! (v2)"; its only error is "Enter a name."; renaming keeps workflows working), Kind, Interface, Description, Tags, Icon, Timeout ("Stops the node if it runs longer than this."), then the groups below. Switch rows have label and description on the left, switch on the right. Groups sit in bordered boxes inside the card, with no nested panels.
*   **Files Access:** Agent and Command use the same control and wording: Read runs on the job's files and cannot change them; Write may change them and passes a diff on. Only a Command offers None, which runs in an empty folder.
*   **Account Access (Command):** a separate section with None, Project account or an enabled Git hosting account. Every chat run of a Command with an account asks for confirmation; Git Merge is not offered in chat. Commands run as the app user; with an account they also get that account's credentials. Git Push and Check CI use Project account with Files Access None; Git Merge uses Project account with Files Access Write.
*   **Agent:** Files Access Read or Write, Session (Job default, Node, New, explained in its info popover), the Agent (Default Agent or another), and **Tracker** access None, Read or Write with a Tracker account. Tracker writes need the user's approval in chat. Node Context, at the bottom, is a Markdown editor.
*   **Repeat:** "Repeat while pending" runs the node again while it ends pending (CI, a deploy, a service). On: Every (sec; at least 30, or 600 for agents because each run costs tokens) and Stop after (min, counted from the first repeat). A Command also sets its Pending exit code (1-255).
*   **Inputs (Command):** Required and Optional chip groups of the seven artifact types; a type is in one group only. The script reads a JSON object on stdin (`jq '.spec'`). Agents get labelled inputs inline; Human review loads them.
*   **Results:** one row per way the node ends: name (normalised while typing to lowercase and underscores), what it hands on, and a remove button. Add result sits in the box footer. Use Success and Failure for ordinary results and a named result for a distinct path. A Command row with an output says where to read it: last line, JSON field, or a file. A decision or report review row has an Allow a note switch; a Code review always accepts a note and hands on the code review for each result, and offers Skip without risky snippets, which skips the review when the latest code review has no risky snippets. The info icon explains nodes, results and Reads from to a new user, with Review Spec as example.
*   A Command has one Script editor and accepts a one-line script such as `npx --no-install eslint .`. Prompts and scripts save in the shared catalog; the engine generates Diff.
*   Errors appear under their field in plain words; result problems appear once under the results box. Save is disabled while the draft is invalid. Save writes only changed content in the file's existing format. Saved changes affect new jobs only.
*   Check CI starts with Repeat on. It checks every reported check of the delivered commit and waits for missing or pending checks. Delivery uses the project's Git hosting account, updates the branch by the project's Rebase or Merge setting and reads CI where the forge exposes it.
*   **Test tab:** runs the current content, saved or not, in a shared test folder that keeps changes until Reset. Inputs by artifact type, validated; a Command's required inputs block Run. Run and Stop together; Reset test folder stops the test and restores the sample project without confirmation. A test that cannot restore safely, such as one that replaced or deleted the Git directory, shows the restore reason and says to use Reset. A running test shows a dot on the tab and stays visible when switching nodes. The result shows outcome, failure reason, outputs, file changes with diff and the log. A waiting Human node shows its question and outcome buttons; a waiting Agent shows its question and an answer field. A periodic check returns Pending after one run. Commands with an account hide Run and explain they could act on real remotes. An agent whose model the account does not offer fails naming the account. Agents with tracker access fail instead of running without tracker tools.

## Nodes and Workflows

*   Nodes and Workflows are separate main-menu entries, each opening its own catalogue. Each page explains its entries, has New Node or New Workflow, and a search (nodes: name, kind, tag, description; workflows: name, description). Tags selected in the filter must all match.
*   A grid of entries: a square card (large icon, two-line title as typed, a left stripe in the kind colour or accent) with its description. An agent node's badge shows its agent's name and colour, truncated with the full name on hover.
*   No empty workflow ships: New Workflow starts empty. Human Code Review and Human Report Review ship.
*   Delete node and Delete workflow are in the editor and confirm. Delete node is disabled while in use, with the references as tooltip.
*   Icons: `node-<name>.svg` or `workflow-<name>.svg` from the shared library, a default otherwise, or one picked from a grid. The Assistant saves new SVGs in `templates/icons/` and mentions icons only when creating a node, workflow or asked.

## Agents

*   Cards in playing-card proportions with the model family's logo, Harness and Provider (each with its logo), Model in readable form ("Opus 5.5", "Not set"), Effort ("Default"), Idle compaction and Maximum context. Long titles truncate.
*   Fixed cards: Assistant and Default Agent. Users add their own; Delete agent is in the editor.
*   Provider lists only AI tools that are Ready. A saved provider with no usable models shows "<tool> · No models"; a Not ready one shows "<tool> · Not ready", or "<tool> · Not logged in" when logged out. Neither can be chosen; a disabled account shows Unavailable. With no provider, Provider, Model and Effort are disabled and show Unavailable. When every account is logged in but none offers a usable model, the page says so instead of asking to connect a provider.
*   Model lists only the account's connected providers' models, named by `displayName` (`schemas/src/display-name.ts`): an unversioned model reads the version the harness reports ("Opus 5.5" for `opus`), else "Opus (latest)"; `default` reads "Default". Latest first, then pinned versions; duplicates are hidden unless saved. A verified empty list shows no models. A failed read keeps the last verified list; before the first verified read the picker offers no models.
*   Effort is locked until a model is chosen and lists only that model's levels; changing model resets it. Models are read at app start and a refresh button reads them again.
*   Compaction thresholds are selects: "Compact when idle above" 64K-512K, "Compact at once above" 128K-1024K and at least twice the idle one. Defaults 131,072 and 262,144 tokens. The Project Manager defaults to "Same as the Assistant".
*   Custom context shows ten lines and scrolls; it saves in the global database.

## Settings

*   Sections in the sidebar: You, AI tools, Git hosting, Trackers, Projects, Limits and disk threshold, Services runtime, Pull request check interval (default 1 hour), Jobs waiting for merge (default 10), Updates, Appearance, Diagnostics. Each has a title and a one-line description.
*   Settings save by themselves after the last keystroke or on leaving; an invalid value shows its error and stays unsaved. No text or JSON editing, no typed ids.
*   **You:** "Your name", empty by default. The agents get it; when empty, the Assistant asks and saves it here.
*   **Accounts (AI tools, Git hosting, Trackers):** each a card of rows: logo, service name with its state, account details below, actions on the right with the switch last. A healthy account shows a green dot; a badge only for a problem, a disabled account or one not checked. The footer has Show or Hide unavailable (persisted) and Check last, which rechecks the card and starts discovery. Opening Settings starts no check: rows show the states kept from startup; a model row without a read is Not ready with Check again, a tool account without a state Not checked. Each row changes state when its own check ends, without waiting for the others.
    *   Every account has a switch. Off: Disabled, not checked, not offered in pickers, not used by agents, chats or jobs.
    *   **AI tools:** every installed supported harness has a row; a harness that is not installed is never listed, even with Show unavailable, including an account saved for it. A model account shows Ready, No models or Not ready. Ready has no action. No models is a warning with "No models available" and never Log in. Not ready uses the error tone and shows the action for its reason: Log in when logged out, Retry after an error, Check again when unknown or not yet checked. The first account of each harness uses the login already on the computer: when it is logged out, the row explains how to log in there and offers Check, not Log in. An installed harness with no account is Not ready with Log in. An installed harness is listed as soon as its binary is found, even while its check is still running. A verified model read with no usable models is No models, never unknown.
    *   **Harness login:** Log in runs the harness's own login in the row: "Sign in in your browser." with Open login page and copy link, "Paste the code." when asked, then Done; output under Details; Cancel stops it. An `https://` login page opens in the browser once by itself. A finished login rechecks the row. OpenCode and Pi are logged in when their model read is verified, even when the list is empty; their rows show the connected provider names (from `opencode auth list --format json` and Pi's `auth.json`), never keys. Pi's Log in first offers a searchable provider list. OpenCode's Log in connects OpenCode's own service; other providers are set up in OpenCode. Unavailable rows include "Coming soon" tools with no action.
    *   **Git hosting:** accounts found at startup (GitHub, GitLab, self-hosted, CodeCommit with its region). No Add account: a project's page offers the login for its host. A Bitbucket project adds its account from the user's Git credentials when it opens; a Bitbucket row that is not logged in says to add an app password or API token to the Git credential helper for bitbucket.org, then Check.
    *   **Trackers:** one row per tracker account with name, site and state; GitHub and GitLab rows reuse Git hosting accounts. Jira prefers verified MCP access and falls back to the Atlassian CLI login, offering Connect MCP. Log in uses native OAuth for Jira and Linear.
*   **Projects:** "Projects folder", typed or chosen, default `~`.
*   **Services runtime:** None until Docker (or OrbStack, Colima) or Podman is found running at start; changeable.
*   **Diagnostics:** "Recheck prerequisites" with a link per failed check, and "Recheck permissions". A private data folder shows "Only you can read your PE/CORE data folder." with a green check; a failed check shows its problem in red under the row; each exposed path shows a warning with the command that fixes it.

## Zero-config start

*   The user opens PE/CORE and it works, with nothing to fill or edit. `PECORE_HOME` is `~/.pecore`. No first-run screen: the app opens on Factory with the cursor in the chat.
*   Auto-setup discovers harnesses and logins at startup, fills accounts and chooses an Assistant model when none is set.
*   git is required: without it the app shows an error with the install instruction. Compose, gh and glab are warnings on the features that need them.

## Cross-cutting rules

### Page layout

1.  **Saving:** work definitions (nodes, workflows, knowledge files, project settings, variables, a project's PM) have an explicit Save at the top right, disabled until something changes; leaving with changes asks first. "Saved" shows for three seconds. Settings save by themselves.
2.  **Actions:** the main action is primary, with an icon, at the top right of the title. Every other action is secondary. A destructive action never sits in the header: it goes in a Danger Zone, the last panel.
3.  **Width:** full-width pages for tables, lists and graphs (Factory, Jobs, Usage, Projects, Notifications, a project, a job). Centred pages for forms and reading (Settings, node editor, wizards, a project's centred tabs), title and tabs staying full width. Only the workflow editor and Knowledge fill the height.
4.  **One place:** each setting changes on one page; others show it read-only with a link.
5.  **Form pages:** a stack of titled panels with a one-line description. A read-only detail can be a chip by the title. Two or three short choices use a Segmented control; choices needing explanations use radio buttons.

### Messages

*   No alert banners. App-level and page messages are toasts with a tone: accent information, success, warning, danger errors, neutral. This includes the engine disconnected ("Disconnected from the engine", controls disabled, data stale) and reconnected states (views refetched, each keeping its layout with placeholders until the values return), login files readable by other users and a failed global pause or play.
*   Toasts appear at the bottom centre of the main panel. An error the user must act on stays until it is fixed or dismissed. Settings errors stay visible until the invalid value is corrected or the save succeeds. A repeated message updates its toast instead of adding another, and a dismissed toast stays dismissed while its message is unchanged.
*   A lasting state, such as an unfinished creation, a missing login or a disabled feature, is a row, icon, badge or inline notice, never a toast the user can dismiss.
*   Workflow validation is one persistent toast listing every current issue. It updates as the errors change and disappears when they are fixed. The canvas still marks the faulty node or edge; the node editor keeps its field and results errors inline.
*   Errors show their message, never a raw object; a JSON-RPC error shows its `message`.
*   An inline `ErrorText` stays for a field, a form, a dialog or a section whose own data failed to load; it never repeats an action result that a toast reports. A warning that belongs to a field or an area is an inline `Notice` with its icon and optional action. Inline field validation stays under its field with the field's error. Validation errors appear only after the user edited the field and left it, or tried to save. An untouched field never shows an error, and typing in one field never shows another's.
*   Confirmation dialogs and the Notifications inbox keep their own detail layouts; an inline error inside them uses `ErrorText`.

### States

*   Empty lists show the next action. Loading lists keep their layout with placeholder rows; a field loading options shows a spinner and "Reading…", never disabled. Side panels follow the same rule: missing content and content from another selection turn into skeleton lines after a short delay, the previous selection's content disappears at once, and a background refresh of the same selection keeps what is shown.
*   A function whose requirements are missing is disabled with what is missing and a link to fix it ("No login for github.com: log in from the project").
*   A missing or expired login is a notification and a warning on the project or account, never a blocking dialog.
*   Identity mismatch: a warning on the account; jobs using it wait with reason `auth` until the right login and "Recheck login".
*   Concurrent edits: editors save with the file hash. When the file changed elsewhere, the editor offers reload, compare or keep mine; keep mine needs the compare first.
*   Live updates are batched; long lists and logs are virtualised.

### Design system

*   Every control and visual component lives in `packages/app/src/renderer/ds/`; a screen only composes them. Screen CSS only places elements and never sets colour, font, spacing or border; `pnpm lint` fails otherwise. The workflow canvas is the one page-specific drawing surface.
*   The Showcase (menu item, or `pnpm showcase` in a browser) is the reference for people and agents: rules, tokens, icons, every component, and a theme preview. No page may contain a component, variant or pattern missing from the Showcase. A UI change starts in `ds/` and the Showcase, in the same commit.
*   One component per kind: `Button` (`variant="link"` for links), `List`, `Chip`, `Card`, `Section`, `ReadOnlyField`, `Dialog`, `EmptyState`, `ErrorText`, `Notice`, `Table` or `TextTable`, `Details`, `PasswordField`. No native buttons or inputs. Selects and comboboxes look the same; a select's menu opens below the field, or above when there is no room.
*   Labels sit above their control through the field layout. A colour is chosen with the colour picker from the 18 hues.
*   **Buttons:** primary for the one main action of a view or dialog; secondary for the rest, Cancel included; ghost for minor actions in rows and toolbars; danger only for destroying data, always after confirmation; link only for navigation. A negative decision (Reject, Request changes, Stop) is secondary. Footer order: danger alone on the left, then Cancel and the primary last on the right. Labels are a verb with its object, never "OK" or "Yes"; a dialog title asks the question. An action that cannot run is disabled with the reason, not hidden.
*   **Spacing:** components use role tokens only: `--space-label` (label to control), `--space-inline` (items in a row), `--space-gap` (toolbar and list items), `--space-field` (fields in a panel), `--space-card` (cards in a grid), `--space-panel` (panels and sections). Every padding, margin and gap uses a token; Stylelint fails on raw px.
*   **Sizes:** every text, control, row and icon size is a token in `ds/tokens.css`. No text is smaller than 14 px.
*   **Colours:** every colour is a theme token. Text, accent, success, danger and warning are at least 4.5:1 on `bg` and `surface`; hints at least 3:1; hover fills at least 1.12:1. Status colours keep fixed meanings in every theme: green success, red failure, yellow warning, grey inactive, blue running. Colour is never the only signal: every state also has an icon and a label.
*   **Themes:** Settings > Appearance chooses a mode (System, Light, Dark) and a theme; each shipped theme has a light and dark version. Pages have a themed background with a soft moving glow. Reduced motion stops pulses, fades and smooth scrolls.
*   Libraries: Base UI for behaviour and accessibility, CSS Modules with theme variables, React Flow, CodeMirror 6, `@tanstack/react-virtual`, `cmdk`.

## Job states

| Label | Engine state | Colour |
|---|---|---|
| Working | `running` | running, pulsing |
| Needs you | `waiting` with reason `human`, `confirmation`, `round_limit` or `auth`; `queued` with `parent_failed` | warning |
| Waiting | `waiting` for another reason (`concurrency`, `quota`, `rate_limit`, `services`, `network`, `disk`, `node_wait`), with time when known | warning |
| Queued | `queued` with `parent_job`, `concurrency` or `disk` | warning |
| Paused | `paused`: "Paused (app quit)" or "Paused by you" | inactive |
| Success | `succeeded` | success |
| Not delivered | `not_delivered`, with its outcome | inactive |
| Failed | `failed`, with its reason | failed |
| Stopped | `stopped` | inactive |

Needs you opens: for `human`, `confirmation`, `round_limit` the item to decide (an escalated `agent-question` opens its Project Manager chat); for `auth` the account, or Settings > Accounts for a harness login; for `parent_failed` the parent job. The Notifications counter counts items, not jobs.

## Node run states

The first matching row wins.

| Label | Engine state | Colour |
|---|---|---|
| Pending | `pending` or no run | inactive |
| Working | `running` | running, pulsing |
| Needs you / Waiting | `waiting`, split as for jobs | warning |
| Failed | `failed`, with its reason | failed |
| Interrupted | `interrupted` | inactive |
| Skipped | `skipped` | inactive |
| the outcome | `completed`, outcome in `failOutcomes` | failed |
| the outcome | `completed`, connected to End with result `succeeded` | success |
| the outcome | `completed`, outcome with no edge | inactive |
| the outcome | `completed`, any other outcome | none |

## Decisions

*   Factory shows only what needs the user and unfinished work; every function has its own page.
*   The chat is always on the right, never a page of its own, so the user asks about what is open.
*   Every shown value comes from engine state, an artifact, a saved definition or a deterministic computation; a missing value is shown as missing, never filled by an LLM.
*   Job lists have no model or harness columns; those belong to node runs.
*   Stacked jobs are indented trees; graphs show workflows only.
*   Closing the window keeps jobs running; Quit confirms with the number of jobs it interrupts; after a restart Factory offers "Play interrupted jobs".
*   A decision approves the snapshot the user saw, by its hash; a changed item cannot be approved.
*   Delete of a job or project is local and confirms; Stop does not.
*   Usage reports provider quota only: unsupported windows stay unavailable and are never inferred from logs, context windows, local sessions or prices.

## Alternatives rejected

| Option | Reason |
|---|---|
| Chat as the home screen | The home must show what needs the user. |
| Chat on its own page | Asking about the open job or workflow needs the chat next to it. |
| shadcn/ui and Tailwind | Themes must be CSS variable tokens with plain CSS Modules. |
| A separate graph of stacked jobs | A job has one parent, so indented rows show stacks. |
| Automatic layout only | Positions must stay where the user put them. |
| Logins run by the user in a terminal | Everything is in the GUI. |
| Delete cleaning up the forge | Delete never acts on remote resources. |
| Job progress percentages | No harness reports job progress. Provider quota percentages are shown only when the provider reports them. |

## Risks and limits

| Risk | Mitigation |
|---|---|
| Untrusted text (tickets, agent output, logs) in the GUI | Markdown without raw HTML; logs as text; no `dangerouslySetInnerHTML`. |
| Engine crash or WebSocket drop | Disconnect toast, controls disabled, refetch on reconnect. |
| Many agents streaming logs | Only the open attempt streams; updates once per frame; virtual lists. |
| Very large diffs | 30 files at a time, collapsible, risky snippets first. |
| Editor and Assistant write the same file | Save with the file hash; compare before overwriting. |
| Custom theme with invalid colours | Schema validation, fallback tokens, contrast rules. |

*   One window, one user, one machine. English only.
*   "Merged" is shown only for succeeded jobs with children.
*   Workflow positions live only in the workflow file; a workflow without `layout` is laid out automatically once.
