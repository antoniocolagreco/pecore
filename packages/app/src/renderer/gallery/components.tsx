import { Node, Workflow } from "@pecore/schemas";
import type { JobView, RiskSnippet } from "@pecore/schemas";
import { useState } from "react";
import { useArtifactViewState } from "../components/useArtifactViewState";
import writeCode from "../../../resources/templates/nodes/write-code.json";
import codeReview from "../../../resources/templates/nodes/code-review.json";
import reviewSpec from "../../../resources/templates/nodes/review-spec.json";
import vitest from "../../../resources/templates/nodes/vitest.json";
import { ArtifactLoading, ArtifactView } from "../ds/artifacts";
import { CommandEmpty, CommandInput, CommandResults, CommandRow, CommandSurface } from "../ds/command";
import { CodeSnapshot } from "../ds/code-snapshot";
import { TextTable } from "../ds/data";
import { DiffView } from "../ds/diff";
import { SearchTrigger } from "../ds/field";
import { AppContent, AppMain, AppToolbar } from "../ds/nav";
import { Dialog } from "../ds/overlay";
import { Page } from "../ds/page";
import { ProviderPicker } from "../ds/provider-picker";
import { HarnessLogin } from "../components/HarnessLogin";
import type { HarnessLoginFlow } from "../ds/harness-login";
import { JobControls } from "../components/JobControls";
import { JobControls as JobControlsView } from "../ds/job-controls";
import type { JobControlAction } from "../ds/job-controls";
import { JobGraph } from "../ds/job-graph";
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

const risk: RiskSnippet[] = [{
  location: { path: "src/login.ts", side: "head", startLine: 15, endLine: 16 },
  description: "Redirect fallback",
  riskAnalysis: "Changes where a signed-in visitor lands when next is absent.",
}];

const review = JSON.stringify({
  baseSha: "c".repeat(40),
  reviews: [{
    id: "review-1",
    author: { id: "code-review", name: "Code Review", type: "agent" },
    headSha: "c".repeat(40),
    verdict: "changes_requested",
    summary: "The change looks correct. One change request on the fallback.",
    comments: [{ id: "comment-1", location: null, body: "Use the parsed URL instead of the raw query string." }],
    changeRequests: [{
      id: "change-1",
      location: { path: "src/login.ts", side: "head", startLine: 15, endLine: 15 },
      description: "Keep the fallback path",
      reason: "A logged-in visitor without next must still reach the home page.",
      status: "open",
    }],
    createdAt: "2026-12-05T10:00:00.000Z",
  }],
  riskSnippets: risk,
}, null, 2);

const request = JSON.stringify({
  title: "Keep the requested page after login",
  body: "Uses the next parameter when it is present.",
  url: "https://github.com/ada/shop/pull/42",
}, null, 2);

const workflow = Workflow.parse({
  name: "feature-to-pr",
  description: "Write, test and review a change",
  start: "review-spec",
  layout: {
    "@start": { x: -260, y: 0 },
    "review-spec": { x: 0, y: 0 },
    "write-code": { x: 260, y: 0 },
    vitest: { x: 0, y: 200 },
    "code-review": { x: 260, y: 200 },
    "@end": { x: 260, y: 400 },
  },
  nodes: {
    "review-spec": { use: "review-spec" },
    "write-code": { use: "write-code", reads: ["review-spec"] },
    vitest: { use: "vitest" },
    "code-review": { use: "code-review", reads: ["review-spec", "vitest"] },
  },
  edges: [
    { from: "review-spec", on: "success", to: "write-code" },
    { from: "write-code", on: "success", to: "vitest" },
    { from: "vitest", on: "success", to: "code-review" },
    { from: "vitest", on: "failure", to: "write-code", maxRounds: 2 },
  ],
  ends: [
    { from: "code-review", on: "approved", result: "succeeded" },
    { from: "code-review", on: "changes_requested", result: "failed" },
  ],
});

const definitions = new Map([
  ["review-spec", Node.parse(reviewSpec)],
  ["write-code", Node.parse(writeCode)],
  ["vitest", Node.parse(vitest)],
  ["code-review", Node.parse(codeReview)],
]);

const job: JobView = {
  id: "job-1", projectId: "shop", repositoryId: "repository", title: "Fix login timeout", workflow: "feature-to-pr", state: "running",
  waitingReason: null, failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main",
  branch: "factory/job-1", archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
};

const failedJob: JobView = { ...job, id: "job-2", title: "Retry the failed check", state: "failed", failureReason: "COMMAND_NOT_FOUND" };
const failedControls: Record<JobControlAction, boolean> = {
  pauseJob: false, playJob: false, stopJob: false, resumeJob: true, restartJob: true,
  realignJob: false, archiveJob: true, deleteJob: true,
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

export function Artifacts() {
  const state = useArtifactViewState("showcase:artifacts");
  return (
    <Section title="Artifacts and code" note="A diff with risky snippets first, a read-only code snapshot and the artifact viewer for specs, reviews and pull requests.">
      <div className={g.wide}>
        <Example caption="Diff">
          <DiffView content={diff} risk={risk} state={state} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Code snapshot">
          <CodeSnapshot content={"export function redirectAfterLogin(path: string) {\n  return path;\n}"} language="ts" label="login.ts" numbered />
        </Example>
      </div>
      <Example caption="Spec artifact">
        <ArtifactView artifact={{ type: "spec" }} content={spec} view="showcase:spec" state={state} />
      </Example>
      <Example caption="Code review artifact">
        <ArtifactView artifact={{ type: "code_review" }} content={review} view="showcase:review" state={state} />
      </Example>
      <Example caption="Pull request artifact">
        <ArtifactView artifact={{ type: "pull_request" }} content={request} state={state} />
      </Example>
      <Example caption="Artifact while it loads">
        <ArtifactLoading />
      </Example>
    </Section>
  );
}

export function JobGraphs() {
  return (
    <Section title="Job graph and controls" note="The workflow graph with node run states, and the controls that act on a job.">
      <div className={g.wide}>
        <Example caption="Job graph">
          <JobGraph workflow={workflow} definitions={definitions} runs={[]} selected={null} onSelect={() => undefined} connected icons={undefined} agents={undefined} />
        </Example>
      </div>
      <Example caption="Job controls">
        <JobControls job={job} />
      </Example>
      <Example caption="Job controls, failed job">
        <JobControlsView job={failedJob} connected busy={false} enabled={failedControls} error={null} onRun={async () => true} onClear={() => undefined} />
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
    <Section title="Search and login" note="The command palette and the browser login panel.">
      <Example caption="Top bar over scrolling content">
        <div className={g.toolbarPreview}>
          <AppMain>
            <AppToolbar><SearchTrigger label="Search" shortcut="Ctrl K" onClick={() => setPalette(true)} /></AppToolbar>
            <AppContent>
              <Page title="Jobs">
                <TextTable label="Job examples">
                  <tbody>
                    <tr><td>Fix login redirect</td><td>Running</td></tr>
                    <tr><td>Improve project setup</td><td>Needs you</td></tr>
                    <tr><td>Update build checks</td><td>Done</td></tr>
                    <tr><td>Review job diagnostics</td><td>Queued</td></tr>
                    <tr><td>Add workflow templates</td><td>Done</td></tr>
                  </tbody>
                </TextTable>
              </Page>
            </AppContent>
          </AppMain>
        </div>
      </Example>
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
      <Example caption="Pi provider picker">
        <ProviderPicker name="Pi" providers={["anthropic", "openai-codex", "github-copilot"]} disabled={false} onPick={() => undefined} onCancel={() => undefined} />
      </Example>
      <Example caption="Harness login">
        <HarnessLogin flow={flow} state="logged_out" />
      </Example>
    </Section>
  );
}
