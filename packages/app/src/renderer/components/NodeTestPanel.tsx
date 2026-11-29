import { useEffect, useState } from "react";
import { ApiError, artifactContentProblem, NodeOutputType } from "@pecore/schemas";
import type { ArtifactType, Node, NodeTestView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { Alert, Badge, Card } from "../ds/feedback";
import { Button } from "../ds/button";
import { CodeBlock } from "../ds/data";
import { FieldGroup, TextArea } from "../ds/field";
import { Inline, Stack } from "../ds/layout";
import { BulletList, Text } from "../ds/text";
import { LogView } from "./LogView";
import { ErrorText } from "./ui";
import { artifactTypeExamples, artifactTypeLabels } from "./artifactLabels";

const allInputTypes: ArtifactType[] = [...NodeOutputType.options, "diff"];

const stateLabels: Record<NodeTestView["state"], string> = {
  running: "Running",
  waiting: "Waiting for you",
  completed: "Completed",
  failed: "Failed",
  stopped: "Stopped",
};

function tone(state: NodeTestView["state"]): "accent" | "success" | "danger" | "warning" | "neutral" {
  if (state === "completed") return "success";
  if (state === "failed") return "danger";
  if (state === "waiting") return "warning";
  if (state === "stopped") return "neutral";
  return "accent";
}

function inputTypes(node: Node): ArtifactType[] {
  if (node.kind === "command") return [...new Set([...node.inputs, ...node.optionalInputs])];
  return allInputTypes;
}

function requiredTypes(node: Node): Set<ArtifactType> {
  return new Set(node.kind === "command" ? node.inputs : []);
}

export function NodeTestPanel({ node, sidecars, sidecarReady, disabled, onStateChange }: {
  node: Node | null;
  sidecars: Record<string, string>;
  sidecarReady: boolean;
  disabled: boolean;
  onStateChange?: (state: NodeTestView["state"] | null) => void;
}) {
  const connected: boolean = useConnected();
  const [values, setValues] = useState<Partial<Record<ArtifactType, string>>>({});
  const [testId, setTestId] = useState<string>();
  const [note, setNote] = useState("");
  const active = useData<NodeTestView | null>(() => call("getActiveNodeTest"), [],
    (message) => message.type === "node_test.updated");
  useEffect(() => {
    if (active.data) setTestId(active.data.id);
  }, [active.data]);
  const view = useData<NodeTestView | null>(() => testId ? call("getNodeTest", { params: { id: testId } }) : Promise.resolve(null), [testId],
    (message) => message.type === "node_test.updated" && message.testId === testId);
  useEffect(() => {
    onStateChange?.(view.data?.state ?? null);
  }, [view.data?.state, onStateChange]);
  useEffect(() => {
    if (view.error instanceof ApiError && view.error.status === 404) {
      setTestId(undefined);
      active.reload();
    }
  }, [view.error]);
  const accountCommand: boolean = node?.kind === "command" && node.account !== undefined;
  const types: ArtifactType[] = node && !accountCommand ? inputTypes(node) : [];
  const required: Set<ArtifactType> = node ? requiredTypes(node) : new Set();
  const problems = types.flatMap((type) => {
    const value = values[type];
    const problem = value?.trim() ? artifactContentProblem(type, value) : null;
    return problem ? [{ type, problem }] : [];
  });
  const missing: ArtifactType[] = [...required].filter((type) => !values[type]?.trim());
  const running: boolean = view.data?.state === "running" || view.data?.state === "waiting";
  const anotherTest: boolean = !!active.data && active.data.id !== testId;
  const start = useAction(async () => {
    if (!node) return;
    const inputs: Partial<Record<ArtifactType, string>> = {};
    for (const type of types) {
      const value = values[type];
      if (value?.trim()) inputs[type] = value;
    }
    const result = await call("runNodeTest", { body: { node, inputs, sidecars } });
    setTestId(result.id);
    setNote("");
    active.reload();
  });
  const stop = useAction(async () => {
    if (!testId) return;
    await call("stopNodeTest", { params: { id: testId } });
    view.reload();
  });
  const answer = useAction(async (choice?: string) => {
    if (!testId) return;
    await call("answerNodeTest", { params: { id: testId }, body: { ...(choice ? { choice } : {}), note } });
    setNote("");
    view.reload();
  });
  const reset = useAction(async () => {
    await call("resetNodeTests");
    setTestId(undefined);
    setNote("");
    active.reload();
  });
  const canRun: boolean = connected && !disabled && !!node && !accountCommand && sidecarReady && !running && !anotherTest && !missing.length && !problems.length;
  return <Card title="Test" actions={<Button disabled={!connected || reset.busy} loading={reset.busy} onClick={() => void reset.run()}>Reset test folder</Button>}>
      <Text tone="muted">Runs the node with the editor's current content, saved or not. All tests share one folder and keep their changes until you reset it.</Text>
      {accountCommand && <Alert tone="accent">Commands with an account can act on real remotes and cannot be tested here.</Alert>}
      {!accountCommand && node && <>
        {types.length === 0
          ? <Text tone="muted">This node takes no inputs.</Text>
          : types.map((type) => {
            const problem = problems.find((entry) => entry.type === type);
            return <TextArea key={type} label={`${artifactTypeLabels[type]} input${required.has(type) ? " (required)" : ""}`}
              value={values[type] ?? ""} rows={3} mono={type !== "feedback"}
              description={artifactTypeExamples[type]} error={problem?.problem}
              onValueChange={(value) => setValues((current) => ({ ...current, [type]: value }))} />;
          })}
        {missing.length > 0 && <ErrorText error={`Fill the ${missing.map((type) => artifactTypeLabels[type]).join(", ")} ${missing.length === 1 ? "input" : "inputs"}.`} />}
        {!sidecarReady && <ErrorText error="Write the node's prompt before running a test." />}
        <Inline>
          <Button variant="primary" disabled={!canRun || start.busy} loading={start.busy} onClick={() => void start.run()}>Run</Button>
          {running && <Button disabled={!connected || stop.busy} loading={stop.busy} onClick={() => void stop.run()}>Stop</Button>}
        </Inline>
        <ErrorText error={start.error ?? stop.error ?? answer.error ?? reset.error ?? active.error} />
      </>}
      {!accountCommand && !node && <ErrorText error="The node definition is not valid. Fix it before testing." />}
      <ErrorText error={view.error} />
      {view.data && <>
        <Inline>
          <Badge tone={tone(view.data.state)} dot={view.data.state === "running"} pulse={view.data.state === "running"}>{stateLabels[view.data.state]}</Badge>
          {view.data.outcome && <Text>Outcome: <code>{view.data.outcome}</code></Text>}
          {view.data.failureReason && <Text>Failure: <code>{view.data.failureReason}</code></Text>}
        </Inline>
        <ErrorText error={view.data.error} />
        {view.data.notice && <Alert tone="warning">{view.data.notice}</Alert>}
        {view.data.state === "waiting" && view.data.question && <Card padded>
          <Stack label="Node question">
            <FieldGroup label={view.data.question.kind === "human" ? "Your answer" : "The node asks"}><Text>{view.data.question.text}</Text></FieldGroup>
            {view.data.question.inputs.map((input, index) => <FieldGroup key={`${input.type}-${index}`} label={artifactTypeLabels[input.type]}>
              <CodeBlock>{input.content}</CodeBlock>
            </FieldGroup>)}
            {(view.data.question.kind === "agent" || view.data.question.notes.length > 0) && <TextArea label="Note" value={note} rows={3} onValueChange={setNote} />}
            <Inline>
              {view.data.question.choices.length > 0
                ? view.data.question.choices.map((choice) => <Button key={choice} disabled={!connected || answer.busy} onClick={() => void answer.run(choice)}>{choice}</Button>)
                : <Button variant="primary" disabled={!connected || answer.busy || !note.trim()} loading={answer.busy} onClick={() => void answer.run()}>Send answer</Button>}
            </Inline>
          </Stack>
        </Card>}
        <FieldGroup label="Output artifacts">
          {view.data.outputs.length === 0
            ? <Text tone="muted">No output artifacts.</Text>
            : view.data.outputs.map((output, index) => <FieldGroup key={`${output.type}-${index}`} label={artifactTypeLabels[output.type]}>
              <CodeBlock>{output.content}</CodeBlock>
            </FieldGroup>)}
        </FieldGroup>
        <FieldGroup label="File changes">
          {view.data.files.length === 0
            ? <Text tone="muted">No file changes.</Text>
            : <>
              <BulletList label="File changes in the test folder">{view.data.files.map((file) => <li key={`${file.status}-${file.path}`}><code>{file.status}</code> {file.path}</li>)}</BulletList>
              <CodeBlock>{view.data.diff}</CodeBlock>
            </>}
        </FieldGroup>
        <LogView attemptId={view.data.id} running={view.data.state === "running"} />
      </>}
  </Card>;
}
