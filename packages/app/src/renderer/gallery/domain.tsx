import { useState } from "react";
import type { ModelAccount, NodeAgent } from "@pecore/schemas";
import { AgentSessionField, ModelPickerFields } from "../ds/agent-fields";
import type { ModelChoice } from "../ds/agent-fields";
import { Button } from "../ds/button";
import { Item, ItemList } from "../ds/data";
import { EditorCanvasPanel, EditorInspector, EditorSurface, EditorWorkspace } from "../ds/editor";
import { Badge, Card, EmptyState } from "../ds/feedback";
import { SearchField } from "../ds/field";
import { SparkIcon, BranchIcon } from "../ds/icons";
import { KnowledgeContent, KnowledgeEditor, KnowledgeLayout, KnowledgeList, KnowledgePanel } from "../ds/knowledge";
import { LogEventLines, LogPanel } from "../ds/log";
import { Stack } from "../ds/layout";
import { NodeCard } from "../ds/node-card";
import { RecipePalette } from "../ds/recipe-palette";
import type { PaletteNode } from "../ds/recipe-palette";
import { Text } from "../ds/text";
import { Example, Section } from "./foundations";
import g from "./gallery.module.css";

const paletteNodes: PaletteNode[] = [
  { name: "spec-reviewer", title: "Spec Reviewer", tags: ["agent", "review"], icon: <SparkIcon size="md" />, kind: "agent" },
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

export function Domain() {
  const [choice, setChoice] = useState<ModelChoice | null>({ account: "claude", model: "opus", effort: "high" });
  const [session, setSession] = useState<"job" | "node" | "new">("job");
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
                    <EditorSurface>
                      <Stack>
                        <Text weight="strong">Architecture</Text>
                        <Text tone="muted">The knowledge sheet uses the paper editor when it is ready.</Text>
                      </Stack>
                    </EditorSurface>
                  </KnowledgeEditor>
                </KnowledgeContent>
              </KnowledgeLayout>
            </KnowledgePanel>
          </div>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Editor workbench, canvas and inspector">
          <div className={g.workbenchDemo}>
            <EditorCanvasPanel>
              <EditorWorkspace>
                <Card padded><EmptyState title="The graph canvas goes here." /></Card>
                <EditorInspector title="Recipe settings">
                  <Stack>
                    <Text tone="muted">Fields for the selected node sit in the inspector.</Text>
                    <Button icon={<BranchIcon />}>Base-change step</Button>
                  </Stack>
                </EditorInspector>
              </EditorWorkspace>
            </EditorCanvasPanel>
          </div>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Recipe palette">
          <RecipePalette nodes={paletteNodes} disabled={false} loading={false} onAdd={() => undefined} />
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Attempt log">
          <LogPanel raw={false} connected onRawChange={() => undefined}>
            <LogEventLines attemptId="showcase-log" events={events} offset={0} />
          </LogPanel>
        </Example>
      </div>
      <Example caption="Agent fields">
        <Stack>
          <AgentSessionField value={session} disabled={false} onChange={setSession} />
          <ModelPickerFields accounts={accounts} working={["claude", "codex"]} choice={choice} onChoice={setChoice} disabled={false}
            options={{ models: ["opus", "sonnet"], names: { opus: "Opus 5.5", sonnet: "Sonnet" } }}
            offered={{ efforts: ["low", "medium", "high"] }} loading={false} readingEfforts={false} refreshing={false} onRefresh={() => undefined} />
          <NodeCard icon={<SparkIcon size="md" />} title={agent.name} kind="agent" agent={agent} />
        </Stack>
      </Example>
    </Section>
  );
}
