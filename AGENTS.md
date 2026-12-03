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

- **Development worktrees:** create them under `~/Projects/workdirs`.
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
