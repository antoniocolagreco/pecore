# Repository workflow

## Branches

- `dev` is the default and shared development branch. Start each task from the latest `dev` and merge back into it.
- `prod` holds the code approved for release. A release is a pull request from `dev` to `prod`.
- One branch per fix, improvement or feature, named `<type>/<short-description>` in lowercase with hyphens, with the issue number first when there is one (`fix/185-protected-logins`).
- Create Git worktrees for parallel development under `~/Projects/workdirs`, for example `~/Projects/workdirs/pecore-<name>`.

| Type | Use | Example |
| --- | --- | --- |
| `fix` | a bug | `fix/chat-scroll-flicker` |
| `feat` | a new or improved feature | `feat/project-repository-settings` |
| `refactor` | structure, same behaviour | `refactor/project-settings-form` |
| `docs` | documentation | `docs/repository-workflow` |
| `test` | tests | `test/project-folder-rollback` |
| `ci` | CI workflows | `ci/run-linux-checks` |
| `chore` | dependencies or tooling | `chore/update-electron` |

## Issues

Write issues in English, one fact per line, in short common words. Leave out causes, code paths and fixes unless the scope depends on them. To correct an issue, rewrite its body instead of adding a comment.

- **Bugs** (`bug`, `flaky`): **Problem** (what the user sees, with an example), **Solution** (numbered expected behaviour, not implementation), **Done when** (checks anyone can verify, tests and docs included).
- **Features** (`new feature`): **Context** (why, with one concrete user flow), **Goal**, **Scope**, **Out of scope**, **Dependencies** (`Depends on #...` or "None."), **Acceptance criteria**. A multi-step feature gets one issue per shippable step.
- **Labels:** `bug`, `flaky`, `new feature`, `refactor`, `ui`, `engine`, `harness`, `test`, `documentation`, `high priority`, `low priority`, `blocked`, `planner`, `requires analysis`, `agent context`, `easy` and `difficult`, as they apply. `requires analysis` marks an issue that needs analysis before work starts. `easy` or `difficult` is on every issue and picks the model that works it. `planner` marks only the issues that build the planner itself.

## Commits and pull requests

- Commits: `<type>(<scope>): <summary>`, in English and in the imperative, for example `fix(chat): keep confirmation cards visible`. The scope is optional.
- Each task is a pull request or a merge into `dev`, described with what changed, the linked issue, and the checks run with any failures or skips. Bring in the latest `dev` before merging when there are conflicts.
- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass before a merge.
