import type { ReactNode } from "react";
import type { ArtifactType, NodeTestView } from "@pecore/schemas";
import { Button } from "./button";
import { CodeBlock } from "./data";
import { Badge, Card, ErrorText, Notice } from "./feedback";
import { FieldGroup, TextArea } from "./field";
import { Inline, Stack } from "./layout";
import { BulletList, Text } from "./text";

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

export type NodeTestInput = {
  type: ArtifactType;
  label: string;
  description: string;
  required: boolean;
  value: string;
  error?: string;
  mono: boolean;
};

export type NodeTestQuestion = {
  kind: "human" | "agent";
  text: string;
  inputs: { label: string; content: string }[];
  notes: boolean;
  choices: string[];
};

export type NodeTestResult = {
  state: NodeTestView["state"];
  outcome: string | null;
  failure: string | null;
  error: string | null;
  notice: string | null;
  question: NodeTestQuestion | null;
  outputs: { label: string; content: string }[];
  files: { status: string; path: string }[];
  diff: string;
};

export function NodeTestPanel({ connected, accountCommand, nodePresent, inputs, sidecarReady, resetBusy, startBusy, stopBusy, answerBusy, canRun, missingError, actionError, invalidNodeError, viewError, result, note, onNoteChange, onInputChange, onRun, onStop, onReset, onAnswer, log }: {
  connected: boolean;
  accountCommand: boolean;
  nodePresent: boolean;
  inputs: NodeTestInput[];
  sidecarReady: boolean;
  resetBusy: boolean;
  startBusy: boolean;
  stopBusy: boolean;
  answerBusy: boolean;
  canRun: boolean;
  missingError: string | null;
  actionError: string | Error | null;
  invalidNodeError: string | null;
  viewError: string | Error | null;
  result: NodeTestResult | null;
  note: string;
  onNoteChange(value: string): void;
  onInputChange(type: ArtifactType, value: string): void;
  onRun(): void;
  onStop(): void;
  onReset(): void;
  onAnswer(choice?: string): void;
  log?: ReactNode;
}) {
  const running: boolean = result?.state === "running" || result?.state === "waiting";
  return <Card title="Test" actions={<Button disabled={!connected || resetBusy} loading={resetBusy} onClick={onReset}>Reset test folder</Button>}>
    <Text tone="muted">Runs the node with the editor's current content, saved or not. All tests share one folder and keep their changes until you reset it.</Text>
    {accountCommand && <Notice tone="accent">Commands with an account can act on real remotes and cannot be tested here.</Notice>}
    {!accountCommand && nodePresent && <>
      {inputs.length === 0
        ? <Text tone="muted">This node takes no inputs.</Text>
        : inputs.map((input) => (
          <TextArea key={input.type} label={`${input.label}${input.required ? " (required)" : ""}`}
            value={input.value} rows={3} mono={input.mono}
            description={input.description} error={input.error}
            onValueChange={(value) => onInputChange(input.type, value)} />
        ))}
      {missingError && <ErrorText error={missingError} />}
      {!sidecarReady && <ErrorText error="Write the node's prompt before running a test." />}
      <Inline>
        <Button variant={result?.state === "waiting" ? "secondary" : "primary"} disabled={!canRun || startBusy} loading={startBusy} onClick={onRun}>Run</Button>
        {running && <Button disabled={!connected || stopBusy} loading={stopBusy} onClick={onStop}>Stop</Button>}
      </Inline>
      <ErrorText error={actionError} />
    </>}
    {!accountCommand && !nodePresent && <ErrorText error={invalidNodeError} />}
    <ErrorText error={viewError} />
    {result && <>
      <Inline>
        <Badge tone={tone(result.state)} dot={result.state === "running"} pulse={result.state === "running"}>{stateLabels[result.state]}</Badge>
        {result.outcome && <Text>Outcome: <code>{result.outcome}</code></Text>}
        {result.failure && <Text>Failure: <code>{result.failure}</code></Text>}
      </Inline>
      <ErrorText error={result.error} />
      {result.notice && <Notice tone="warning">{result.notice}</Notice>}
      {result.state === "waiting" && result.question && <Card padded>
        <Stack label="Node question">
          <FieldGroup label={result.question.kind === "human" ? "Your answer" : "The node asks"}><Text>{result.question.text}</Text></FieldGroup>
          {result.question.inputs.map((input, index) => <FieldGroup key={index} label={input.label}>
            <CodeBlock>{input.content}</CodeBlock>
          </FieldGroup>)}
          {result.question.notes && <TextArea label="Note" value={note} rows={3} onValueChange={onNoteChange} />}
          <Inline>
            {result.question.choices.length > 0
              ? result.question.choices.map((choice) => <Button key={choice} disabled={!connected || answerBusy} onClick={() => onAnswer(choice)}>{choice}</Button>)
              : <Button variant="primary" disabled={!connected || answerBusy || !note.trim()} loading={answerBusy} onClick={() => onAnswer()}>Send answer</Button>}
          </Inline>
        </Stack>
      </Card>}
      <FieldGroup label="Output artifacts">
        {result.outputs.length === 0
          ? <Text tone="muted">No output artifacts.</Text>
          : result.outputs.map((output, index) => <FieldGroup key={index} label={output.label}>
            <CodeBlock>{output.content}</CodeBlock>
          </FieldGroup>)}
      </FieldGroup>
      <FieldGroup label="File changes">
        {result.files.length === 0
          ? <Text tone="muted">No file changes.</Text>
          : <>
            <BulletList label="File changes in the test folder">{result.files.map((file) => <li key={`${file.status}-${file.path}`}><code>{file.status}</code> {file.path}</li>)}</BulletList>
            <CodeBlock>{result.diff}</CodeBlock>
          </>}
      </FieldGroup>
      {log}
    </>}
  </Card>;
}
