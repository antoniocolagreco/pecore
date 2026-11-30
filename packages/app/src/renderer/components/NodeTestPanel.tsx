import { useEffect, useState } from "react";
import { ApiError, artifactContentProblem, NodeOutputType } from "@pecore/schemas";
import type { ArtifactType, Node, NodeTestView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { LogView } from "./LogView";
import { artifactTypeExamples, artifactTypeLabels } from "./artifactLabels";
import { NodeTestPanel as NodeTestPanelView } from "../ds/node-test";
import type { NodeTestInput, NodeTestResult } from "../ds/node-test";

const allInputTypes: ArtifactType[] = [...NodeOutputType.options, "diff"];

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
  const inputs: NodeTestInput[] = types.map((type) => ({
    type,
    label: `${artifactTypeLabels[type]} input`,
    description: artifactTypeExamples[type],
    required: required.has(type),
    value: values[type] ?? "",
    error: problems.find((entry) => entry.type === type)?.problem,
    mono: type !== "feedback",
  }));
  const missingError: string | null = missing.length > 0
    ? `Fill the ${missing.map((type) => artifactTypeLabels[type]).join(", ")} ${missing.length === 1 ? "input" : "inputs"}.`
    : null;
  const result: NodeTestResult | null = view.data ? {
    state: view.data.state,
    outcome: view.data.outcome,
    failure: view.data.failureReason,
    error: view.data.error,
    notice: view.data.notice,
    question: view.data.question ? {
      kind: view.data.question.kind,
      text: view.data.question.text,
      inputs: view.data.question.inputs.map((input) => ({ label: artifactTypeLabels[input.type], content: input.content })),
      notes: view.data.question.kind === "agent" || view.data.question.notes.length > 0,
      choices: view.data.question.choices,
    } : null,
    outputs: view.data.outputs.map((output) => ({ label: artifactTypeLabels[output.type], content: output.content })),
    files: view.data.files.map((file) => ({ status: file.status, path: file.path })),
    diff: view.data.diff,
  } : null;
  return (
    <NodeTestPanelView
      connected={connected}
      accountCommand={accountCommand}
      nodePresent={!!node}
      inputs={inputs}
      sidecarReady={sidecarReady}
      resetBusy={reset.busy}
      startBusy={start.busy}
      stopBusy={stop.busy}
      answerBusy={answer.busy}
      canRun={canRun}
      missingError={missingError}
      actionError={start.error ?? stop.error ?? answer.error ?? reset.error ?? active.error}
      invalidNodeError="The node definition is not valid. Fix it before testing."
      viewError={view.error}
      result={result}
      note={note}
      onNoteChange={setNote}
      onInputChange={(type, value) => setValues((current) => ({ ...current, [type]: value }))}
      onRun={() => void start.run()}
      onStop={() => void stop.run()}
      onReset={() => void reset.run()}
      onAnswer={(choice) => void answer.run(choice)}
      log={view.data && <LogView attemptId={view.data.id} running={view.data.state === "running"} />}
    />
  );
}
