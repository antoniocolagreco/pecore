# Agent Instructions

## Required Reading

Before planning, modifying code, or reviewing changes, read these documents directly:

- `docs/design.md`: product and engineering design.
- `docs/ui-design.md`: UI design.
- `docs/repository-workflow.md`: branches, commits, issues, and pull requests.

## Design System and UI Architecture

When creating or changing UI components, styles, layouts, or interactions, follow the project's Design System and existing patterns. Do not invent ad-hoc visual styles or duplicate existing logic.

### Before Writing UI Code
1. **Find the source of truth:** Read `docs/ui-design.md`, theme/token definitions (colors, spacing, typography, radii, z-index, breakpoints), and shared UI component directories first.
2. **Search before creating:** Check if a component, primitive, hook, utility, or layout pattern already exists and can be composed or extended.
3. **Inspect sibling code:** Read 1 or 2 similar components or views to match naming, prop APIs, state handling, and folder structure.

### Hard Constraints
- **Use tokens instead of raw values:** Reference design tokens, CSS variables, or theme constants instead of hardcoded hex/rgb values, arbitrary pixel spacing, font sizes, or magic numbers unless explicitly justified and documented.
- **Reuse before creating:** Compose existing UI primitives, form controls, layout patterns, and feedback states (loading, empty, error). Do not create parallel or duplicate components with slightly different names or styles.
- **Keep boundaries clean:** Separate visual/presentational components from data fetching, business logic, and state orchestration when the codebase pattern expects that separation.
- **Support states and accessibility:** Include keyboard navigation, focus management, ARIA attributes, and hover, focus, disabled, loading, and error states consistent with the rest of the app.

### Ambiguity and Missing Primitives
- If a token, component, or pattern is missing or conflicts with the requested UI, do not silently invent a workaround. Report what is missing, propose the minimal addition or extension aligned with the design system, and flag it before introducing new primitives or tokens.
- If legacy and newer patterns coexist, follow the newer or canonical pattern and state that choice briefly.

### PeCore UI Rules
- **Single source of truth:** `packages/app/src/renderer/ds/` and the Showcase in `packages/app/src/renderer/gallery/`. A new component, variant or layout goes into `ds/` and the Showcase first; pages then use it unchanged.
- **No page styling:** pages lay out content only with `ds/` components (`Stack`, `Columns`, `FieldRow`, `Inline`, `Toolbar`, `Split`, `CardGrid`, `Card`, `Section`, `ItemList`, `NavList`, `Text`, `CodeBlock` and the rest of `ds/`). A page CSS module may hold only layout unique to that page, such as a graph canvas. Never spacing, font sizes, colours, field rows, lists or cards.
- **One spacing per role:** space between fields is `--space-field`, between panels `--space-panel`. If a fix works on one page only, fix the `ds/` component instead.
- **See it running:** a UI change is done only after it has been seen in the running app on every affected page, with and without errors.

## Working Rules

- **One issue, one worktree, one PR:** whoever takes an issue, any agent or model, works in its own new worktree under `~/Projects/workdirs`, opens a PR to `dev` and passes the reviews. Never commit or push directly to `dev`, even when asked to skip the PR.
- **Issue status:** whoever starts an issue sets its GitHub status to In progress first:
  `id=$(gh issue view <N> --json id --jq .id); gh api graphql -f query="mutation{setIssueStatus(input:{issueId:\"$id\",statusId:\"IS_kgAE\"}){clientMutationId}}"`
  Other status ids: Todo `IS_kgAD`, In review `IS_kgAI`, Done `IS_kgAF`.
- **Fix the cause:** find why the problem happens before changing code. If the same pattern exists elsewhere, fix the shared code, not one copy.
- **No regressions:** before finishing, list every page, component, caller and test the change touches and check each still works. Never weaken or delete a test to make it pass.
- **Stay in scope:** change only what the issue asks; report other problems instead of fixing them.
- **No backward compatibility:** no migrations, converters or code kept only for old data or formats.
- **Checks:** `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.

### Self-Check Before Finishing
Confirm all of the following before completing the task:
- Visual values map to existing tokens or themes.
- No duplicate component or pattern was added.
- File placement, naming, types, and existing tests or stories match repository conventions.

## Review Agents

Review agents must read the required documents above, then check the change against every item below:

1. **Spec:** Matches the specification.
2. **Correctness:** Handles edge cases and errors without bugs.
3. **Tests:** Covers every spec scenario with tests that verify actual behavior.
4. **Security:** Avoids exposed credentials, unvalidated inputs, and unsafe commands built from external data.
5. **Scope:** Stays strictly within the requested scope.
6. **Reuse:** Reuses existing code instead of duplicating logic and components.
7. **Conventions:** Matches current codebase conventions.
8. **Best practices:** Follows current engineering and UI best practices.
9. **Dead code:** Leaves no unused code, imports, or files.
10. **Comments:** Avoids noise or redundant comments; keeps code self-explanatory (and flags non-trivial invariants only when needed).
11. **Regressions:** For every changed file, find what uses it (callers, pages, tests) and confirm the change does not break them. Read the surrounding code, not only the diff.
12. **UI rules:** No new styling in pages, no component or variant missing from the Showcase, spacing only from tokens. A page CSS rule that duplicates a `ds/` component is a finding.

A review is incomplete until every item is evaluated. Report each finding with file, location, impact, and suggested fix.

## Naming

- A name says what the value is, not where it comes from: `harness`, not `connector`.
- One concept, one word, everywhere: code, database, API, UI and docs.
- Same name in code and database, only the case changes: `userName` and `user_name`.
- TypeScript: `camelCase` for fields and variables, `PascalCase` for types and schemas, `UPPER_CASE` only for true constants.
- Database: `snake_case`, plural table names (`accounts`), foreign keys `<thing>_id` (`profile_id`).
- Booleans read as a question: `isEnabled`, `hasModels`, `canMerge`.
- Units in the name: `timeoutMs`, `sizeBytes`, `intervalMinutes`.
- Dates: `createdAt`, `updatedAt` for instants; `startDate` for days.
- No abbreviations except common ones (`id`, `url`, `api`).
- Lists plural, single items singular: `reviews`, `review`.
- No grouping objects that exist only to group: flatten them (`authorName`, `authorEmail`).

## Project Rules

- **Product goal, minimum friction:** PE/CORE saves time and works automatically from the start. No required configuration, defaults read from the system, questions to the user only when there is no other way.
- **Name:** write PE/CORE in every text for Antonio and for users. PeCore stays only in code, folder and package names.
- **Headless only:** agents test the app only in headless mode. Never open windows on Antonio's desktop.
- **Record decisions:** every product decision by Antonio goes into `docs/design.md` and `docs/ui-design.md` in the same commit that implements it, or at once if no code is needed. The docs always describe the current state, with a short reason for important choices. No separate history: history is in the commits. Only product and architecture decisions, never minor visual details (hex colours, backgrounds, icon variants, logos).
- **Showcase first:** a page must never contain a component, variant or pattern that is not in the Showcase. Every visual change is made first in the design system and the Showcase, then in the pages with the same components. Checked in review.
- **No backward compatibility:** no migrations, converters or parsers for old data and formats. When a change alters the schema or a format, update the single schema and delete the local data (`~/.pecore`, keeping the harness logins). Deleting the database is always right, without asking. A change may stay compatible on its own, but no code is written or kept only for compatibility.
- **Reviews:** never restart a review from scratch. After fixes, the new review goes to the same model in the same session (OpenCode `-s <id>`) and checks only the fixes and what they touch. An interrupted review resumes in its session.
- **GPT blocks:** a block implemented by GPT is closed only when tests cover every implemented part, not only the main path. Missing tests are written before the next block.

## Main Agent (Orchestrator)

This section applies only to the agent Antonio gives the orchestrator role. An agent gets it only when Antonio says so. Every other agent ignores this section and does its own work. A coder given an issue implements it, runs the checks and opens the PR itself.

- **Orchestration only:** the main agent writes no code and does no reviews: only issues, prompts, git, checks and communication. Code and reviews go to DeepSeek on OpenCode: effort max for real work, high for simple tasks (a rename, a small fix, a text change).
- **GPT:** at most one GPT job at a time (DeepSeek has no such limit). Before sending work to the Codex pane, check that it shows `gpt-6.2-sol` with effort medium. GPT through Codex (`gpt-6.2-sol`) only for very hard tasks and only with Antonio's explicit permission, every time, because the weekly credits run out fast. Always effort medium.
- **Checks never in Antonio's chat:** tests, lint, typecheck and checks always run in another agent, which reports only the result. Not even in background.
- **Never wait:** agents, reviews, full checks and pushes always run in background, so the main agent stays available to Antonio.
- **Difficulty:** every new issue gets the label `easy` or `difficult`.
- **Models (OpenCode Go plan):**
  - `easy` issues: DeepSeek V4.1 Flash. Muse Spark 1.3 is on trial on the `DS Coder 1` / `DS Review 1` pair: same cost as DeepSeek, smarter.
  - `difficult` issues: MiniMax M4 at effort high (on trial). It uses about 55 times more of the plan than DeepSeek per request: if it costs too much, DeepSeek takes these too.
  - Reviews: always DeepSeek, also for `difficult` PRs. It finds real bugs as well as stronger models.
  - Not worth it on Go: Kimi K3.1 Pro and GLM-5.4 (same or lower intelligence than M4, higher use), GLM-5.3 (DeepSeek's intelligence at 16 times the use).
- **Which issues:** issues labelled `requires analysis` are not worked on: they need brainstorming and analysis first. Issues labelled `planner`, and those depending on them, wait until a real job works end to end. All other open issues are worked on without asking. Issues and PRs always carry the right labels (see `docs/repository-workflow.md`).
- **Merge:** every PR is reviewed before merge, small fixes too. When the review is clean and the checks pass, merge at once without asking Antonio.
- **Agent panes:** OpenCode agents run in herdr tabs named `DS Coder N` and `DS Review N`. Find a pane by its tab name (`herdr tab list` gives the label, `herdr agent list` the pane and session of each tab), and send work with `herdr agent prompt <pane> "<text>"`.
- **Workflow per issue:**
  1. A new issue always starts a new session on a free `DS Coder` pane (send `/clear` first to reset the harness if the pane has an old session).
  2. When the PR is ready, a new session on the coder's paired reviewer reviews it: `DS Coder N` pairs with `DS Review N`.
  3. The same coder session fixes the findings; the same review session checks only the fixes. Repeat until the review is clean.
  4. Before every message to a coder or reviewer session, check its context. Over 200k tokens, compact it first (`herdr agent prompt <pane> "/compact" --wait`). Every step re-reads the whole context, so a large context multiplies the plan usage. For OpenCode, the context is the cache read of the session's last answer:
     `sqlite3 ~/.local/share/opencode/opencode.db "select data from session_message where session_id='<ses>' and type='assistant' order by rowid desc limit 1" | jq '.tokens.cache.read'`
     For Claude and Codex, read it in the pane's status bar.
  5. Plan budget: run at most 3 coder/reviewer pairs at once. Use effort high, not max, for `easy` issues and for fix verifications.
  6. Never give a coder or reviewer session a new issue: a new task is always a new session.