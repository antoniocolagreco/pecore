# Handoff (2026-11-30)

Read `AGENTS.md` first. Its rules apply to everything below. Antonio approves every merge: never merge without his ok.

## 1. Design system: what is left

Goal: every visual component lives in `packages/app/src/renderer/ds/` and is shown in the Showcase (`gallery/`). Pages only compose `ds/` components. One spacing value per role.

1. Move the remaining styles into `ds/`:
   - `components/ui.module.css`: `Page` (title, back link, page width) becomes a `ds/` component.
   - `screens/KnowledgeBase.module.css`: list, editor, header and issues panel become `ds/` components.
   - `shell/Layout.module.css`: check it holds only the window layout; move anything generic.
   - `screens/Editors.module.css`: keep only the workflow graph canvas; move the rest.
   - `components/JobGraph.module.css`: graph canvas, may stay.
2. Move the visual components still in `components/` (JobGraph, DiffView, ArtifactView and the others) into `ds/`, keeping data fetching out of them.
3. Record in `docs/ui-design.md` the rule: every visual component lives in `ds/`, domain ones too, so agents have no exception to copy.
4. `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Antonio checks every page in the running app; ask him for screenshots.

Close #144 when this section is done.

## 2. Open work

| Issue | Where | State |
|---|---|---|
| #173 read anywhere | `../pecore-173-fix` (`fix/173-review`) | Review/fix loop. Fixer: OpenCode session `ses_dd2df0694ffeGVgonJEJMt9mhC`. Reviewer: `ses_dd31aeff6ffe3kOa5fU00Ul3vo`. Stop when only low findings remain; put them in a follow-up issue. |
| #174 Files Access / Account Access | `../pecore-173` (`feat/173-read-anywhere`) | Same loop and same two sessions. Built on the unfixed #173: merge `fix/173-review` into it before the final checks. |
| #175 review inside the app | none | Depends on #173. |
| #171 node editor regressions | none | Code fixed, including point 9. Waiting for Antonio's visual check, then close. |
| #169 no legacy code | `../pecore-169` | The #169 work is in commit 1dd6c76. A merge of dev is halfway: the 15 conflicts are resolved in the files but not committed. Commit that merge, then merge current dev (about 55 newer commits; expect conflicts on colours, schema and node fields), run checks, review. |
| #142 spacing scale | `../pecore-142` | Superseded by the design system. 50 uncommitted files there; Antonio must choose whether to drop them. |

Other agents: #169 merge fix `ses_dd22c370effe9GAbfmVKy2EORd` (`../pecore-169`), #171 `ses_dd22c364affewF2Q6mSuvnTuIn` (`../pecore-171`, `fix/171-node-editor`), #142 `ses_dd22948fdffeGlrJsLMKnsDzxD` (`../pecore-142b`, `refactor/142-spacing-scale-v2`). Prompts, logs and review reports are in `~/.claude/jobs/7cc40c34/tmp/`.

Merge rule (Antonio, 2026-11-30): merge each branch into dev as soon as its review finds no medium or high problems; put the remaining low edge cases in a follow-up issue.

Loop rules: never restart a review from scratch; send corrections back to the same sessions; compact a session with `/compact` between rounds when it is idle.

## 3. Other open issues

Not to work now: `idea` (#102, #19, #17, #16, #13, #12) and `planner` (#96, #63, #61, #60, #58) wait until a real job runs end to end.

Workable after sections 1 and 2: #90, #95, and the epics F/E/P/X (#56, #59, #62, #64, #65, #75, #67 to #70), in the order of their dependencies.

## 4. Process

- Non-trivial work: issue, branch, PR, review. Small fixes: direct commit on `dev`. See `docs/repository-workflow.md`.
- Labels on every issue and PR.
- Product decisions go into `docs/design.md` and `docs/ui-design.md` in the same commit.
- No backward compatibility: no migrations or converters. Wiping `~/.pecore` is fine, but never delete `~/.pecore/harness`, `mcp` or `adapters` (logins).
- Never weaken, change or delete a test to make it pass.
