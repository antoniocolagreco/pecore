import { useState } from "react";
import type { ArchiveReview, ExportFinding, ImportProjectPreview, ImportProjectSelection, ModelAccount, NodeAgent, QueueItemView } from "@pecore/schemas";
import { AgentSessionField, ModelPickerFields } from "../ds/agent-fields";
import type { ModelChoice } from "../ds/agent-fields";
import { AccountLoginOutput } from "../ds/harness-login";
import { PullRequestLink } from "../ds/artifacts";
import { Button } from "../ds/button";
import { ConfirmItemDetail, ConfirmItemLoading } from "../ds/confirm-item";
import { Item, ItemList } from "../ds/data";
import { Editor, EditorCanvasPanel, EditorInspector, EditorSurface, EditorWorkspace } from "../ds/editor";
import { Badge, Card, EmptyState } from "../ds/feedback";
import { SearchField } from "../ds/field";
import { SparkIcon, BranchIcon } from "../ds/icons";
import { KnowledgeContent, KnowledgeEditor, KnowledgeLayout, KnowledgeList, KnowledgePanel } from "../ds/knowledge";
import { LogEventLines, LogPageButtons, LogPanel, LogUnavailable, RawLogLines } from "../ds/log";
import { Stack } from "../ds/layout";
import { NodeCard } from "../ds/node-card";
import { NodeRunDetail } from "../ds/node-run-detail";
import { NodeTestPanel } from "../ds/node-test";
import { ExportFindings, ImportSelectionFields, ProjectSecurityReview } from "../ds/project-share";
import { WorkflowPalette } from "../components/WorkflowPalette";
import type { PaletteNode } from "../ds/workflow-palette";
import { Text } from "../ds/text";
import { Example, Section } from "./foundations";
import g from "./gallery.module.css";

const paletteNodes: PaletteNode[] = [
  { name: "review-spec", title: "Review Spec", tags: ["agent", "review"], icon: <SparkIcon size="md" />, kind: "agent" },
  { name: "vitest", title: "Vitest", tags: ["command", "test"], icon: <SparkIcon size="md" />, kind: "command" },
  { name: "human-review", title: "Human Review", tags: ["human"], icon: <SparkIcon size="md" />, kind: "human" },
];

const accounts: ModelAccount[] = [
  { id: "claude", kind: "model", connector: "claude-code", provider: "Anthropic", login: "subscription", email: "ada@example.test", maxParallel: 2 },
  { id: "codex", kind: "model", connector: "codex", provider: "OpenAI", login: "subscription", email: "ada@example.test", maxParallel: 2 },
];

const agent: NodeAgent = {
  id: "reviewer", name: "Reviewer", kind: "agent", color: "sky",
  model: { account: "claude", model: "opus", effort: "high" }, compaction: { auto: 262144, max: 524288 },
};

const review: ArchiveReview = {
  projectId: "shop",
  model: "complete",
  files: [{
    path: "prompts/write-code.md",
    bytes: 1200,
    content: "text",
    modelReviewed: true,
    findings: [{ risk: "prompt_injection", line: 12, source: "static" }],
  }],
};

const preview: ImportProjectPreview = {
  review,
  digest: "a".repeat(64),
  suggestedId: "shop-copy",
  accounts: [{ id: "github.com", choices: [{ id: "gh-ada", label: "GitHub · CLI · ada" }] }],
};

const findings: ExportFinding[] = [{ fingerprint: "finding-1", file: "attempt.log", line: 42, rule: "GitHub token" }];

const queueItem: QueueItemView = {
  id: "item-1",
  projectId: "shop",
  jobId: "job-1",
  kind: "human-node",
  subject: {
    interface: "decision",
    node: "review",
    description: "Approve the plan",
    notes: ["approved"],
    show: [],
    filesHash: "abc",
    job: { title: "Fix login timeout", request: "Keep the page after sign-in." },
  },
  subjectHash: "abc",
  choices: ["approved", "rejected"],
  state: "open",
  choice: null,
  note: null,
  hasRemovedArtifacts: false,
  createdAt: 1,
  resolvedAt: null,
};

const staleReviewItem: QueueItemView = {
  id: "item-2",
  projectId: "shop",
  jobId: "job-1",
  kind: "human-node",
  subject: {
    interface: "code-review",
    node: "human",
    description: "Review the change",
    notes: ["approved", "changes_requested", "rejected"],
    show: [{ type: "diff", jobId: "job-1", run: "build-0", name: "diff.patch", sha256: "b".repeat(64), filesHash: "tree" }],
    filesHash: "tree",
    staleReview: true,
    job: { title: "Fix login timeout", request: "Keep the page after sign-in." },
  },
  subjectHash: "def",
  choices: ["approved", "changes_requested", "rejected"],
  state: "open",
  choice: null,
  note: null,
  hasRemovedArtifacts: false,
  createdAt: 2,
  resolvedAt: null,
};

const cancelledReviewItem: QueueItemView = {
  ...staleReviewItem,
  id: "item-3",
  state: "cancelled",
  note: "The job restarted.",
  hasRemovedArtifacts: true,
  subject: {
    interface: "code-review",
    node: "human",
    description: "Review the change a restart cancelled",
    notes: ["approved", "changes_requested", "rejected"],
    show: [{ type: "diff", jobId: "job-1", run: "build-0", name: "diff.patch", sha256: "b".repeat(64), filesHash: "tree" }],
    filesHash: "tree",
    job: { title: "Fix login timeout", request: "Keep the page after sign-in." },
  },
};

const resolvedRestartedItem: QueueItemView = {
  ...cancelledReviewItem,
  id: "item-5",
  state: "resolved",
  choice: "approved",
  note: "Approved before the restart.",
  subject: {
    interface: "code-review",
    node: "human",
    description: "Review the change kept from before a restart",
    notes: ["approved", "changes_requested", "rejected"],
    show: [{ type: "diff", jobId: "job-1", run: "build-0", name: "diff.patch", sha256: "b".repeat(64), filesHash: "tree" }],
    filesHash: "tree",
    job: { title: "Fix login timeout", request: "Keep the page after sign-in." },
  },
};

const replacementItem: QueueItemView = { ...queueItem, id: "item-4" };

const noop = (): void => undefined;

export function Domain() {
  const [choice, setChoice] = useState<ModelChoice | null>({ account: "claude", model: "opus", effort: "high" });
  const [session, setSession] = useState<"job" | "node" | "new">("job");
  const [importSelection, setImportSelection] = useState<ImportProjectSelection>({ accounts: { "github.com": "gh-ada" } });
  const [commentLine, setCommentLine] = useState<{ path: string; side: "base" | "head"; startLine: number; endLine: number } | null>(null);
  const [comments, setComments] = useState<{ location: { path: string; side: "base" | "head"; startLine: number; endLine: number } | null; body: string }[]>([]);
  const [inline, setInline] = useState("");
  const [note, setNote] = useState("");
  const events = [
    { type: "text" as const, text: "Reading the ticket", at: 1 },
    { type: "tool_call" as const, toolCallId: "call-1", title: "Read the ticket", kind: "read", status: "completed", at: 2 },
    { type: "output" as const, text: "The spec is ready.", at: 3 },
  ];
  return (
    <Section title="Knowledge, logs and editors" note="Domain components: the knowledge base layout, the attempt log, the editor workbench and palette, and the agent fields.">
      <div className={g.wide}>
        <Example caption="Knowledge base">
          <div className={g.knowledgeDemo}>
            <KnowledgePanel>
              <KnowledgeLayout list={
                <KnowledgeList>
                  <SearchField ariaLabel="Filter knowledge files" placeholder="Filter files" size="sm" />
                  <ItemList label="Knowledge files">
                    <Item title={<Text mono size="sm">architecture.md</Text>} badges={<Badge>Open</Badge>} actions={<Button size="sm" variant="ghost">Rename</Button>} />
                    <Item title={<Text mono size="sm">naming.md</Text>} actions={<Button size="sm" variant="ghost">Rename</Button>} />
                  </ItemList>
                </KnowledgeList>
              }>
                <KnowledgeContent>
                  <KnowledgeEditor title="architecture.md" actions={<Button size="sm">Save</Button>}>
                    <Editor isMarkdown paper size="markdown" content={"# Architecture\n\nThe engine runs jobs; the app shows them."} disabled={false} change={() => undefined} />
                  </KnowledgeEditor>
                </KnowledgeContent>
              </KnowledgeLayout>
            </KnowledgePanel>
          </div>
        </Example>
        <Example caption="Knowledge base with no file selected">
          <KnowledgeEditor>
            <EditorSurface>
              <EmptyState title="Select a file, create one, or upload or drop Markdown files here." />
            </EditorSurface>
          </KnowledgeEditor>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Editor workbench, canvas and inspector">
          <div className={g.workbenchDemo}>
            <EditorCanvasPanel>
              <EditorWorkspace>
                <Card padded><EmptyState title="The graph canvas goes here." /></Card>
                <EditorInspector title="Workflow settings">
                  <Stack>
                    <Text tone="muted">Fields for the selected node sit in the inspector.</Text>
                    <Button icon={<BranchIcon />}>Edit definition</Button>
                  </Stack>
                </EditorInspector>
              </EditorWorkspace>
            </EditorCanvasPanel>
          </div>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Workflow palette">
          <WorkflowPalette nodes={paletteNodes} disabled={false} loading={false} onAdd={() => undefined} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Attempt log">
          <LogPanel raw={false} connected onRawChange={() => undefined}>
            <LogEventLines events={events} offset={0} />
          </LogPanel>
        </Example>
      </div>
      <Example caption="Agent fields">
        <Stack>
          <AgentSessionField value={session} disabled={false} onChange={setSession} />
          <ModelPickerFields accounts={accounts} working={["claude"]} statuses={{ claude: { state: "ready" }, codex: { state: "no_models" } }} choice={choice} onChoice={setChoice} disabled={false}
            options={{ models: ["opus", "sonnet"], names: { opus: "Opus 5.5", sonnet: "Sonnet" } }}
            offered={{ efforts: ["low", "medium", "high"] }} loading={false} readingEfforts={false} refreshing={false} onRefresh={() => undefined} />
          <NodeCard icon={<SparkIcon size="md" />} title={agent.name} kind="agent" agent={agent} />
        </Stack>
      </Example>
      <Example caption="Account login output">
        <AccountLoginOutput connected progress={{ lines: ["Starting login…", "Open the page and sign in."], url: "https://claude.example.test/login", done: false }} running sending={false} onSend={async () => false} />
      </Example>
      <Example caption="Pull request links">
        <Stack>
          <PullRequestLink url="https://github.com/ada/shop/pull/42" linked />
          <PullRequestLink url="https://github.com/ada/shop/pull/42" linked={false} />
        </Stack>
      </Example>
      <Example caption="Log paging and raw log">
        <Stack>
          <LogPageButtons page={0} pages={2} connected onPage={() => undefined} />
          <LogPanel raw connected onRawChange={() => undefined}>
            <RawLogLines text={'{"type":"text","text":"Reading the ticket"}'} />
          </LogPanel>
        </Stack>
      </Example>
      <Example caption="Log unavailable">
        <LogUnavailable />
      </Example>
      <div className={g.wide}>
        <Example caption="Project security review, import fields and export findings">
          <Stack>
            <ProjectSecurityReview review={review} />
            <ImportSelectionFields preview={preview} fields={{ value: importSelection, selection: importSelection, setSelection: setImportSelection, valid: true }} disabled={false} />
            <ExportFindings findings={findings} />
          </Stack>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Confirmation item">
          <ConfirmItemDetail item={queueItem} replacement={undefined} connected locked={false} submitted={null} title="Decision"
            line={commentLine} comments={comments} inline={inline} note={note} noteDescription="Sent with approved" acceptsNote busy={false} error={null}
            onComment={setCommentLine} onCloseComment={() => { setInline(""); setCommentLine(null); }}
            onInlineChange={setInline} onAddComment={() => {
              if (!commentLine) return;
              setComments([...comments, { location: commentLine, body: inline.trim() }]);
              setInline("");
              setCommentLine(null);
            }}
            onRemoveComment={(index) => setComments(comments.filter((_, i) => i !== index))}
            onNoteChange={setNote} onAnswer={noop} renderArtifact={() => null} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Confirmation item with a stale code review">
          <ConfirmItemDetail item={staleReviewItem} replacement={undefined} connected locked={false} submitted={null} title="Code review"
            line={null} comments={[]} inline="" note="" noteDescription="Optional: the review summary" acceptsNote busy={false} error={null}
            onComment={noop} onCloseComment={noop} onInlineChange={noop} onAddComment={noop} onRemoveComment={noop} onNoteChange={noop} onAnswer={noop}
            renderArtifact={() => <Text tone="muted">Diff preview</Text>} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Confirmation item cancelled by a restart">
          <ConfirmItemDetail item={cancelledReviewItem} replacement={replacementItem} connected locked submitted={null} title="Code review"
            line={null} comments={[]} inline="" note="" noteDescription="Optional: the review summary" acceptsNote busy={false} error={null}
            onComment={noop} onCloseComment={noop} onInlineChange={noop} onAddComment={noop} onRemoveComment={noop} onNoteChange={noop} onAnswer={noop}
            renderArtifact={() => <Text tone="muted">Diff preview</Text>} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Confirmation item resolved before a restart">
          <ConfirmItemDetail item={resolvedRestartedItem} replacement={replacementItem} connected locked submitted={null} title="Code review"
            line={null} comments={[]} inline="" note="" noteDescription="Optional: the review summary" acceptsNote busy={false} error={null}
            onComment={noop} onCloseComment={noop} onInlineChange={noop} onAddComment={noop} onRemoveComment={noop} onNoteChange={noop} onAnswer={noop}
            renderArtifact={() => <Text tone="muted">Diff preview</Text>} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Confirmation item while it loads">
          <ConfirmItemLoading />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Node run detail">
          <NodeRunDetail
            summary={{ title: "write-code · Round 1", duration: "2m 10s", state: "completed", outcome: "success", failure: null, waiting: null }}
            nodeName="write-code" icons={undefined} connected
            earlier={[{ id: "run-0", label: "Round 0 · earlier" }]} hasEarlier earlierPages={null} onSelectRun={noop}
            attempts={[{ id: "attempt-1", label: "Attempt 1", profile: "Claude Code", model: "opus", tokens: "12,400 in · 1,830 out", cost: "$0.21", endReason: "success" }]}
            hasAttempts attemptPages={null}
            artifacts={[{ key: "artifact-1", label: "diff" }]} hasArtifacts artifactPages={null} selectedArtifact={null} onSelectArtifact={noop}
            artifactContent={<Text tone="muted">Artifact content</Text>} log={<Text tone="muted">Attempt log</Text>} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Node test panel">
          <NodeTestPanel connected accountCommand={false} nodePresent sidecarReady
            inputs={[{ type: "spec", label: "Spec", description: "A feature and the scenarios that describe how it works.", required: true, value: "", mono: true }]}
            resetBusy={false} startBusy={false} stopBusy={false} answerBusy={false} canRun={false}
            missingError="Fill the Spec input." actionError={null} invalidNodeError={null} viewError={null}
            result={{ state: "completed", outcome: "success", failure: null, error: null, notice: null, question: null,
              outputs: [{ label: "Log", content: "Tests passed." }], files: [], diff: "" }}
            note="" onNoteChange={noop} onInputChange={noop} onRun={noop} onStop={noop} onReset={noop} onAnswer={noop}
            log={<Text tone="muted">Attempt log</Text>} />
        </Example>
      </div>
    </Section>
  );
}
