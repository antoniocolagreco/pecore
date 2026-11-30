import { Node, Recipe } from "@pecore/schemas";
import type { JobView } from "@pecore/schemas";
import { useState } from "react";
import builder from "../../../resources/templates/nodes/builder.json";
import codeReviewer from "../../../resources/templates/nodes/code-reviewer.json";
import specReviewer from "../../../resources/templates/nodes/spec-reviewer.json";
import vitest from "../../../resources/templates/nodes/vitest.json";
import { ArtifactView } from "../ds/artifacts";
import { CommandEmpty, CommandInput, CommandResults, CommandRow, CommandSurface } from "../ds/command";
import { CodeSnapshot } from "../ds/code-snapshot";
import { TextTable } from "../ds/data";
import { DiffView } from "../ds/diff";
import { SearchTrigger } from "../ds/field";
import { Dialog } from "../ds/overlay";
import { ProviderPicker } from "../ds/provider-picker";
import { HarnessLogin } from "../components/HarnessLogin";
import type { HarnessLoginFlow } from "../ds/harness-login";
import { JobControls } from "../components/JobControls";
import { JobGraph } from "../ds/job-graph";
import { SetupBanner } from "../shell/SetupBanner";
import { Example, Section } from "./foundations";
import g from "./gallery.module.css";

const diff = [
  "diff --git a/src/login.ts b/src/login.ts",
  "--- a/src/login.ts",
  "+++ b/src/login.ts",
  "@@ -12,7 +12,8 @@ export function redirectAfterLogin(path: string) {",
  "   if (path === \"/login\") {",
  "-    return \"/\";",
  "+    const next = new URLSearchParams(window.location.search).get(\"next\");",
  "+    return next ?? \"/\";",
  "   }",
  "",
].join("\n");

const spec = JSON.stringify({
  feature: "Keep the requested page after login",
  scenarios: [{
    name: "A signed-out visitor opens a job link",
    given: ["a job link with a next parameter"],
    when: "the visitor signs in",
    then: ["the job page opens"],
  }],
}, null, 2);

const review = JSON.stringify({
  body: "The change looks correct. One comment on the fallback.",
  comments: [{ file: "src/login.ts", line: 15, text: "Use the parsed URL instead of the raw query string." }],
}, null, 2);

const request = JSON.stringify({
  title: "Keep the requested page after login",
  body: "Uses the next parameter when it is present.",
  url: "https://github.com/ada/shop/pull/42",
}, null, 2);

const recipe = Recipe.parse({
  name: "feature-to-pr",
  description: "Write, test and review a change",
  start: "spec",
  nodes: {
    spec: { use: "spec-reviewer" },
    code: { use: "builder", reads: ["spec"] },
    test: { use: "vitest" },
    review: { use: "code-reviewer", reads: ["spec", "test"] },
  },
  edges: [
    { from: "spec", on: "success", to: "code" },
    { from: "code", on: "success", to: "test" },
    { from: "test", on: "success", to: "review" },
    { from: "test", on: "failure", to: "code", maxRounds: 2 },
  ],
  ends: [
    { from: "review", on: "approved", result: "succeeded" },
    { from: "review", on: "changes_requested", result: "failed" },
  ],
});

const definitions = new Map([
  ["spec-reviewer", Node.parse(specReviewer)],
  ["builder", Node.parse(builder)],
  ["vitest", Node.parse(vitest)],
  ["code-reviewer", Node.parse(codeReviewer)],
]);

const job: JobView = {
  id: "job-1", projectId: "shop", title: "Fix login timeout", recipe: "feature-to-pr", state: "running",
  waitingReason: null, failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main",
  branch: "factory/job-1", archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
};

const flow: HarnessLoginFlow = {
  loginId: "showcase",
  progress: { lines: ["Starting login…", "Open the page and sign in."], url: null, done: false, readsCode: false },
  picker: null,
  check: null,
  cancelled: false,
  error: null,
  busy: false,
  sending: false,
  active: true,
  begin: () => undefined,
  select: () => undefined,
  cancel: () => undefined,
  send: async () => false,
};

const setupPreview = {
  harnesses: [{ connector: "claude-code" as const, installed: true }, { connector: "codex" as const, installed: true }, { connector: "opencode" as const, installed: false }],
  disabled: [],
  enabled: ["claude-code" as const, "codex" as const],
};

export function Artifacts() {
  return (
    <Section title="Artifacts and code" note="A diff with risky hunks first, a read-only code snapshot and the artifact viewer for specs, reviews and pull requests.">
      <div className={g.wide}>
        <Example caption="Diff">
          <DiffView content={diff} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Code snapshot">
          <CodeSnapshot content={"export function redirectAfterLogin(path: string) {\n  return path;\n}"} language="ts" label="login.ts" numbered />
        </Example>
      </div>
      <Example caption="Spec artifact">
        <ArtifactView artifact={{ type: "spec" }} content={spec} />
      </Example>
      <Example caption="Code review artifact">
        <ArtifactView artifact={{ type: "code_review" }} content={review} />
      </Example>
      <Example caption="Pull request artifact">
        <ArtifactView artifact={{ type: "pull_request" }} content={request} />
      </Example>
    </Section>
  );
}

export function JobGraphs() {
  return (
    <Section title="Job graph and controls" note="The recipe graph with node run states, and the controls that act on a job.">
      <div className={g.wide}>
        <Example caption="Job graph">
          <JobGraph recipe={recipe} definitions={definitions} runs={[]} selected={null} onSelect={() => undefined} connected icons={undefined} agents={undefined} />
        </Example>
      </div>
      <Example caption="Job controls">
        <JobControls job={job} />
      </Example>
      <Example caption="Job controls, compact (hover the row)">
        <TextTable hover>
          <tbody><tr><td>{job.title}</td><td><JobControls job={job} compact /></td></tr></tbody>
        </TextTable>
      </Example>
    </Section>
  );
}

export function Shell() {
  const [query, setQuery] = useState("");
  const [palette, setPalette] = useState(false);
  return (
    <Section title="Search, setup and login" note="The command palette, the setup banner and the browser login panel.">
      <Example caption="Search trigger and command palette (click to open)">
        <>
          <SearchTrigger label="Search" shortcut="Ctrl K" onClick={() => setPalette(true)} />
          <Dialog open={palette} onOpenChange={setPalette} title="Command palette" width={640}>
            {palette && <CommandSurface label="Command palette preview">
              <CommandInput value={query} onValueChange={setQuery} placeholder="Search jobs, projects, definitions and screens" />
              <CommandResults label="Search results">
                <CommandEmpty>No matches</CommandEmpty>
                <CommandRow value="factory" onSelect={() => undefined}><span>Factory</span><small>Screen</small></CommandRow>
                <CommandRow value="shop" onSelect={() => undefined}><span>Shop</span><small>Project</small></CommandRow>
                <CommandRow value="login" onSelect={() => undefined}><span>Fix login timeout</span><small>Job · shop</small></CommandRow>
              </CommandResults>
            </CommandSurface>}
          </Dialog>
        </>
      </Example>
      <Example caption="Setup banner">
        <SetupBanner preview={setupPreview} />
      </Example>
      <Example caption="Pi provider picker">
        <ProviderPicker name="Pi" providers={["anthropic", "openai-codex", "github-copilot"]} disabled={false} onPick={() => undefined} onCancel={() => undefined} />
      </Example>
      <Example caption="Harness login">
        <HarnessLogin flow={flow} state="logged_out" name="Claude Code" />
      </Example>
    </Section>
  );
}
