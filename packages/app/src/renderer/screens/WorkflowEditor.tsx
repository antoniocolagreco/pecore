import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { Connection, XYPosition } from "@xyflow/react";
import { AgentSession, ArtifactType, Node, assistantAgentId, builtInAgentNames, defaultAgentId, definitionTitle, HumanInterface, humanInterfaces, KnowledgeFileName, Name, nodeOutcomes, Outcome, producedOn, producedTypes, ProjectId, WorkflowEnd, WorkflowEndResult, workflowNodeOutcomes, templateTitle, uniqueName } from "@pecore/schemas";
import type { DefinitionEntry, NodeAgent } from "@pecore/schemas";
import { artifactTypeLabels } from "../components/artifactLabels";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useDefinitionIcons } from "../components/useDefinitionIcons";
import { defaultDefinitionIcon, definitionIconName, DefinitionIcon, DefinitionIconField } from "../ds/definition-icon";
import { AgentSessionField } from "../ds/agent-fields";
import { useViewState } from "../components/useViewState";
import { usePageScroll } from "../components/usePageScroll";
import { Badge, Card, ErrorText } from "../ds/feedback";
import { Page } from "../components/Page";
import { Button, IconButton } from "../ds/button";
import { Switch } from "../ds/choice";
import { FieldGroup, TextArea, TextField } from "../ds/field";
import { FieldRow, Inline, RowList, Stack } from "../ds/layout";
import { Text } from "../ds/text";
import { TrashIcon } from "../ds/icons";
import { Dialog, FieldHelp } from "../ds/overlay";
import { MultiCombobox, Select } from "../ds/select";
import type { Option } from "../ds/select";
import { NumberField } from "../ds/values";
import { EditorCanvasPanel, EditorInspector, EditorWorkspace } from "../ds/editor";
import { DefinitionToasts, DeleteTemplateButton, definitionUrl, object, parseDraft, string, useDefinitionDraft, useTakenNames, useUnsaved } from "./NodeEditor";
import type { NewDefinition } from "./NodeEditor";
import { WorkflowGraph } from "./WorkflowGraph";
import type { WorkflowCanvas, WorkflowGraphLink, WorkflowGraphNode } from "./WorkflowGraph";
import { BoundaryCard, NodeCard, WorkflowNodeKindBadge, nodeWait, workflowNodeKind } from "../ds/node-card";
import { useNodeAgents } from "../components/useNodeAgents";
import { WorkflowPalette } from "../components/WorkflowPalette";
import type { PaletteNode } from "../ds/workflow-palette";
import { arrangeWorkflow, freeWorkflowSlot, workflowEnd, workflowLayout, workflowStart, snapWorkflowPosition, withWorkflowBoundaries } from "./workflowLayout";
import type { WorkflowLayout, WorkflowLink } from "./workflowLayout";
import s from "./Editors.module.css";

const failureOutcomes: ReadonlySet<string> = new Set<string>([
  "failure", "rebase_conflict",
]);
const endLabels: Record<WorkflowEndResult, string> = { succeeded: "Success", failed: "Failure", not_delivered: "Not delivered" };
const endOptions: Option[] = Object.entries(endLabels).map(([value, label]) => ({ value, label }));
type DraftConnection = WorkflowLink & { result?: WorkflowEndResult; reconnect?: boolean };

function standardEndResult(outcome: string): WorkflowEndResult | undefined {
  if (outcome === "success") return "succeeded";
  if (outcome === "failure") return "failed";
}

function graphTitle(id: string): string {
  if (id === workflowStart) return "Start";
  if (id === workflowEnd) return "End";
  return templateTitle(id);
}

function parseNodeValue(value: unknown): Node | undefined {
  const node = Node.safeParse(value);
  return node.success ? node.data : undefined;
}

function producedFor(value: unknown, outcome: string): ArtifactType[] {
  const node = parseNodeValue(value);
  if (node) return producedOn(node, outcome);
  const declared = ArtifactType.safeParse(object(object(value).outputs)[outcome]).data;
  return declared ? [declared] : [];
}

type InputRow = { key: string; type: ArtifactType; optional?: boolean; sources: string[] };

function WorkflowFile({ path, project, projectContext, newTemplate }: { path: string; project?: string; projectContext?: string; newTemplate: boolean }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { page: inspectorPage } = usePageScroll("workflow.inspector");
  const workflowsSearch = (state as { workflowsSearch?: string } | null)?.workflowsSearch ?? "?tab=workflows";
  const scope: string = newTemplate ? "templates" : project ? `projects/${project}` : path.slice(0, path.lastIndexOf("/workflows/"));
  const creation = useMemo<NewDefinition | undefined>(() => newTemplate || project ? {
    content: JSON.stringify({ name: "", title: "", description: "", icon: defaultDefinitionIcon.workflow, nodes: {}, edges: [], ends: [] }, null, 2) + "\n",
    path(content) {
      const name = Name.safeParse(parseDraft(content)?.name);
      return name.success ? `${scope}/workflows/${name.data}.json` : "";
    },
  } : undefined, [newTemplate, project, scope]);
  const file = useDefinitionDraft(path, false, creation);
  const takenNames: string[] = useTakenNames(`${scope}/workflows`, !!creation);
  const knowledgeMode: boolean = !!projectContext;
  const projectFile = useDefinitionDraft(projectContext ? `projects/${projectContext}/project.json` : "");
  const projectConfig = parseDraft(projectFile.content);
  const knowledgeDir: string = projectContext ? `projects/${projectContext}/knowledge` : "";
  const knowledgeFiles = useData((): Promise<DefinitionEntry[]> => knowledgeDir
    ? call("listDefinitions", { query: { dir: knowledgeDir } }) : Promise.resolve([]),
  [knowledgeDir], (event) => event.type === "definition.changed" && event.path.startsWith(knowledgeDir + "/"));
  const icons = useDefinitionIcons();
  const agents: NodeAgent[] | undefined = useNodeAgents();
  const duplicate = useAction(async () => {
    const source = parseDraft(file.content);
    if (!source || file.dirty) return;
    const workflows = await call("listDefinitions", { query: { dir: "templates/workflows" } });
    const used: Set<string> = new Set(workflows.map((entry) => entry.path));
    const base: string = string(source.name) + "-copy";
    let name: string = base;
    for (let index: number = 2; used.has(`templates/workflows/${name}.json`); index++) name = `${base}-${index}`;
    const target: string = `templates/workflows/${name}.json`;
    const icon: string = string(source.icon) || definitionIconName(icons.data, "workflow", string(source.name));
    const content: string = JSON.stringify({ ...source, name, icon }, null, 2) + "\n";
    await call("saveDefinition", { params: { path: target }, body: { content, baseSha256: null } });
    await navigate(definitionUrl("workflow", target));
  });
  const [destination, setDestination] = useState<string>();
  const warn = useUnsaved((file.dirty && !destination) || projectFile.dirty);
  useEffect(() => {
    const saved: string | undefined = destination ?? file.savedPath;
    if (saved) void navigate(definitionUrl("workflow", saved), { replace: true });
  }, [destination, file.savedPath]);
  const [selected, setSelected] = useViewState("workflow.selection", "");
  const [connection, setConnection] = useState<DraftConnection>();
  const canvas = useRef<WorkflowCanvas>(null);
  const projectId: string | undefined = projectContext ?? project ?? /^projects\/([^/]+)$/.exec(scope)?.[1];
  const directory: string = scope + "/nodes";
  const definitions = useData(() => call("listDefinitions", { query: { dir: directory } }), [directory], (event) => event.type === "definition.changed" && event.path.startsWith(directory + "/"));
  const [workflowTemplate, setWorkflowTemplate] = useViewState<string | null>("workflow.workflowTemplate", null);
  const [templateNode, setTemplateNode] = useViewState<string | null>("workflow.nodeTemplate", null);
  const workflowTemplates = useTemplates("workflows", !!project);
  const nodeTemplates = useTemplates("nodes", !!project);
  const importWorkflow = useAction(async () => {
    if (!project || !workflowTemplate || (file.dirty && !window.confirm("Replace your unsaved draft with this workflow?"))) return;
    await call("instantiate", { body: { kind: "workflow", name: workflowTemplate, project } });
    setDestination(`${scope}/workflows/${workflowTemplate}.json`);
  });
  const importNode = useAction(async () => {
    if (!project || !templateNode) return;
    await call("instantiate", { body: { kind: "node", name: templateNode, project } });
    definitions.reload();
    setTemplateNode(null);
  });
  const importing: boolean = importWorkflow.busy || importNode.busy;
  const editable: boolean = file.editable && !importing && !knowledgeMode;
  const draft = parseDraft(file.content);
  const nodes = object(draft?.nodes);
  const entries = Object.entries(nodes);
  const edges: unknown[] = Array.isArray(draft?.edges) ? draft.edges : [];
  const selectedNode = object(nodes[selected]);
  const palette = (definitions.data ?? []).filter((item) => item.path.endsWith(".json") && !item.errors.length && string(object(item.value).name));
  const nodeDefinitions = new Map<string, DefinitionEntry>(palette.map((item) => [string(object(item.value).name), item]));
  const definition: DefinitionEntry | undefined = nodeDefinitions.get(string(selectedNode.use));
  const nodeValue = object(definition?.value);
  const selectedKind = workflowNodeKind(nodeValue.kind);
  const selectedAgentId: string = string(selectedNode.agentId) || defaultAgentId;
  const agentOptions: Option[] = [
    { value: defaultAgentId, label: builtInAgentNames.get(defaultAgentId)! },
    ...(agents ?? []).filter(({ id }) => id !== assistantAgentId && id !== defaultAgentId).map(({ id, name }) => ({ value: id, label: name })),
  ];
  if (!agentOptions.some(({ value }) => value === selectedAgentId)) agentOptions.push({ value: selectedAgentId, label: `${selectedAgentId} (Unavailable)` });
  const templateSession: AgentSession = AgentSession.safeParse(nodeValue.agentSession).data ?? "job";
  const stepSession: AgentSession | undefined = AgentSession.safeParse(selectedNode.agentSession).data;
  const workflowName: string = string(draft?.name);
  const projectWorkflows: unknown = projectConfig?.workflows;
  const knowledgeEditable: boolean = projectFile.editable && !!projectConfig &&
    (scope === "templates" ? Array.isArray(projectWorkflows) && projectWorkflows.includes(workflowName) : scope === `projects/${projectContext}`);
  const allKnowledge = object(projectConfig?.workflowKnowledge);
  const workflowKnowledge = Object.hasOwn(allKnowledge, workflowName) ? object(allKnowledge[workflowName]) : {};
  const stepKnowledge: unknown = Object.hasOwn(workflowKnowledge, selected) ? workflowKnowledge[selected] : nodeValue.knowledge;
  const knowledge: string[] = Array.isArray(stepKnowledge) ? stepKnowledge.map(string).filter(Boolean) : [];
  const knowledgeOptions: string[] = (knowledgeFiles.data ?? []).map(({ path }) => path.slice(knowledgeDir.length + 1))
    .filter((name) => KnowledgeFileName.safeParse(name).success);
  const paletteNodes: PaletteNode[] = palette.flatMap(({ value }) => {
    const node = object(value);
    const kind = workflowNodeKind(node.kind);
    if (!kind) return [];
    const name: string = string(node.name);
    return [{
      name,
      title: definitionTitle(name, node.title),
      tags: Array.isArray(node.tags) ? node.tags.map(string).filter(Boolean) : [],
      icon: <DefinitionIcon icons={icons.data} type="node" name={name} selected={string(node.icon)} size="lg" />,
      kind,
      agent: agents?.find(({ id }) => id === (string(node.agentId) || defaultAgentId)),
      wait: nodeWait(node.wait),
    }];
  });
  const stepOptions: Option[] = entries.map(([value, step]) => {
    const use: string = string(object(step).use);
    const name: string = definitionTitle(use || value, object(nodeDefinitions.get(use)?.value).title);
    const caption: string = templateTitle(value);
    return { value, label: name === caption ? name : `${name} (${caption})` };
  });
  const parameters = object(object(nodeValue.params).properties);
  const questionParameter = object(parameters.question);
  const trackerParameters: { key: string; label: string }[] = [
    { key: "cloudId", label: "Jira site" },
    { key: "query", label: "Query" }, { key: "ticket", label: "Ticket ID or link" }, { key: "comment", label: "Comment" },
  ];
  const update = (changes: Record<string, unknown>): void => file.update(JSON.stringify({ ...draft, ...changes }, null, 2) + "\n");
  const updateNode = (key: string, value: unknown): void => update({ nodes: { ...nodes, [selected]: { ...selectedNode, [key]: value } } });
  const highlight = (key: string): boolean => !!file.errors?.some(({ path: at }) => at === key || at.startsWith(key + "."));
  const start: string = string(draft?.start);
  const ends: WorkflowEnd[] = Array.isArray(draft?.ends)
    ? draft.ends.flatMap((value) => {
      const parsed = WorkflowEnd.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
    : [];
  const updateGraph = (changes: Record<string, unknown>): void => update({ ends, ...changes });
  const graphNodes: WorkflowGraphNode[] = entries.map(([id, value]) => {
    const name: string = string(object(value).use);
    const stepTitle: string = templateTitle(id);
    const definitionValue = object(nodeDefinitions.get(name)?.value);
    const title: string = name ? definitionTitle(name, definitionValue.title) : stepTitle;
    const kind = workflowNodeKind(definitionValue.kind);
    const wait = nodeWait(definitionValue.wait);
    const agentId: string = string(object(value).agentId) || defaultAgentId;
    const showStepTitle: boolean = stepTitle !== (templateTitle(name) || stepTitle) && stepTitle.toLowerCase() !== kind;
    return {
      id,
      caption: showStepTitle ? stepTitle : undefined,
      label: <>
        <NodeCard icon={<DefinitionIcon icons={icons.data} type="node" name={name} selected={string(definitionValue.icon)} size="lg" />} title={title} kind={kind} agent={agents?.find(({ id }) => id === agentId)} wait={wait} />
        {showStepTitle && <small className={s.stepCaption} title={stepTitle}>{stepTitle}</small>}
      </>,
      invalid: highlight("nodes." + id),
    };
  });
  const graphEdges: WorkflowGraphLink[] = edges.flatMap((value, index) => {
    const edge = object(value);
    const from: string = string(edge.from);
    const to: string = string(edge.to);
    if (!Object.hasOwn(nodes, from) || !Object.hasOwn(nodes, to)) return [];
    const on: string = string(edge.on);
    const definitionName: string = string(object(nodes[from]).use);
    const declaredFailures: unknown = object(nodeDefinitions.get(definitionName)?.value).failOutcomes;
    return [{
      from,
      to,
      on,
      maxRounds: typeof edge.maxRounds === "number" ? edge.maxRounds : undefined,
      invalid: highlight("edges." + index),
      failed: failureOutcomes.has(on) || (Array.isArray(declaredFailures) && declaredFailures.includes(on)),
    }];
  });
  const automatic: WorkflowLayout = arrangeWorkflow(Object.keys(nodes), graphEdges, string(draft?.start));
  const savedLayout: WorkflowLayout = Object.fromEntries(Object.entries(object(draft?.layout)).flatMap(([id, value]) => {
    const { x, y } = object(value);
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? [[id, { x, y }]] : [];
  }));
  const layout: WorkflowLayout = workflowLayout(automatic, savedLayout);
  const graphLayout: WorkflowLayout = workflowLayout(withWorkflowBoundaries(layout, start), { ...savedLayout, ...layout });
  const startTarget: string = entries.length ? start : workflowEnd;
  const boundaryLinks: WorkflowGraphLink[] = ends.filter(({ from }) => Object.hasOwn(nodes, from)).map(({ from, on, result }) => ({
    from, on, to: workflowEnd,
    caption: standardEndResult(on) === result ? endLabels[result] : `${on} · ${endLabels[result]}`, invalid: false, failed: result === "failed", neutral: result === "not_delivered",
  }));
  if (startTarget === workflowEnd || Object.hasOwn(nodes, startTarget)) {
    boundaryLinks.push({
      from: workflowStart, on: "", to: startTarget,
      failed: false, invalid: false,
    });
  }
  const boundaryNodes: WorkflowGraphNode[] = [workflowStart, workflowEnd].map((id) => ({
    id, label: <BoundaryCard boundary={id === workflowStart ? "start" : "end"} />, invalid: id === workflowStart && highlight("start"),
  }));
  const add = (template: string, point: XYPosition): void => {
    if (!editable || !nodeDefinitions.has(template)) return;
    const drop: XYPosition | undefined = canvas.current?.dropPosition(point);
    if (!drop) return;
    let id: string = template;
    for (let number: number = 2; Object.hasOwn(nodes, id); number++) id = template + "-" + number;
    const position: XYPosition = freeWorkflowSlot(graphLayout, snapWorkflowPosition(drop));
    updateGraph({
      nodes: { ...nodes, [id]: { use: template } },
      layout: { ...savedLayout, ...layout, [id]: position },
    });
    setSelected(id);
  };
  const removeSelected = (): void => {
    if (!editable || !draft || !Object.hasOwn(nodes, selected)) return;
    const remaining: Record<string, unknown> = Object.fromEntries(entries.filter(([id]) => id !== selected).map(([id, value]) => {
      const node = object(value);
      const agent = object(node.agent);
      const reads: unknown = Array.isArray(node.reads) ? node.reads.filter((ref) => ref !== selected) : node.reads;
      const providerNot: unknown = Array.isArray(agent.providerNot) ? agent.providerNot.filter((ref) => ref !== selected) : agent.providerNot;
      return [id, { ...node, reads, agent: node.agent && { ...agent, providerNot } }];
    }));
    updateGraph({
      nodes: remaining,
      edges: edges.filter((value) => object(value).from !== selected && object(value).to !== selected),
      layout: Object.fromEntries(Object.entries(graphLayout).filter(([id]) => id !== selected)),
      start: draft.start === selected ? undefined : draft.start,
      ends: ends.filter(({ from }) => from !== selected),
    });
    setSelected("");
  };
  const connect = ({ source, target }: Connection): void => {
    if (!editable || source === workflowEnd || target === workflowStart) return;
    if (source === workflowStart) {
      if (Object.hasOwn(nodes, target) || (target === workflowEnd && entries.length === 0)) {
        updateGraph({ start: target === workflowEnd ? undefined : target });
      }
      return;
    }
    setConnection({ from: source, to: target, on: "" });
  };
  function outcomesFor(id: string): string[] {
    const node = object(nodes[id]);
    const definition: Record<string, unknown> = object(nodeDefinitions.get(string(node.use))?.value);
    const parsed = parseNodeValue(definition);
    if (parsed) return nodeOutcomes(parsed);
    const declared: string[] = Array.isArray(definition.outcomes) ? definition.outcomes.map(string).filter(Boolean) : [];
    return workflowNodeOutcomes(declared, Boolean(definition.wait));
  }
  const outcomes: Option[] = connection ? outcomesFor(connection.from).map((outcome) => ({ value: outcome, label: templateTitle(outcome.replaceAll("_", "-")) })) : [];
  const connectionEnd: boolean = connection?.to === workflowEnd;
  const standardResult: WorkflowEndResult | undefined = standardEndResult(connection?.on ?? "");
  const selectedEndResult: WorkflowEndResult | undefined = standardResult ?? connection?.result;
  const suggestedResult = (from: string, on: string): WorkflowEndResult => {
    const definition = object(nodeDefinitions.get(string(object(nodes[from]).use))?.value);
    const failures: unknown = definition.failOutcomes;
    const saved: WorkflowEndResult | undefined = ends.find((end) => end.from === from && end.on === on)?.result;
    const failed: boolean = failureOutcomes.has(on) || (Array.isArray(failures) && failures.includes(on));
    const positive: boolean = ["approved", "yes"].includes(on);
    return saved ?? (failed ? "failed" : positive ? "succeeded" : "not_delivered");
  };
  const chooseOutcome = (on: string): void => {
    if (connection) setConnection({ ...connection, on, result: on ? suggestedResult(connection.from, on) : undefined });
  };
  const writeConnection = ({ from, on, to }: WorkflowLink, result?: WorkflowEndResult): void => {
    const existing: number = edges.findIndex((value) => object(value).from === from && object(value).on === on);
    const remainingEnds: WorkflowEnd[] = ends.filter((item) => item.from !== from || item.on !== on);
    if (to === workflowEnd) {
      if (!result) return;
      updateGraph({ edges: edges.filter((_, index) => index !== existing), ends: [...remainingEnds, { from, on, result }] });
    } else {
      const next: unknown[] = existing < 0 ? [...edges, { from, on, to }]
        : edges.map((value, index) => index === existing ? { ...object(value), to } : value);
      updateGraph({ edges: next, ends: remainingEnds });
    }
    setConnection(undefined);
  };
  const reconnect = (from: string, on: string, to: string): void => {
    if (!editable || from === workflowEnd || to === workflowStart) return;
    if (from === workflowStart) {
      if (to !== start) connect({ source: from, target: to, sourceHandle: null, targetHandle: null });
      return;
    }
    if (edges.some((value) => object(value).from === from && object(value).on === on && object(value).to === to)
      || to === workflowEnd && ends.some((end) => end.from === from && end.on === on)) return;
    const result: WorkflowEndResult | undefined = standardEndResult(on);
    if (to === workflowEnd && !result) {
      setConnection({ from, on, to, result: suggestedResult(from, on), reconnect: true });
    } else writeConnection({ from, on, to }, result);
  };
  const deleteConnections = (removed: WorkflowLink[]): void => {
    if (!editable || !removed.length) return;
    const has = (from: string, on: string): boolean => removed.some((edge) => edge.from === from && edge.on === on);
    updateGraph({
      start: has(workflowStart, "") ? undefined : start || undefined,
      edges: edges.filter((value) => !has(string(object(value).from), string(object(value).on))),
      ends: ends.filter(({ from, on }) => !has(from, on)),
    });
  };
  const stepLabel = (id: string): string => stepOptions.find(({ value }) => value === id)?.label ?? graphTitle(id);
  const reads: string[] = Array.isArray(selectedNode.reads) ? selectedNode.reads.map(string) : [];
  const parsedNode = Node.safeParse(nodeValue);
  const nodeInputs: string[] = parsedNode.success && parsedNode.data.kind === "command"
    ? [...parsedNode.data.inputs, ...parsedNode.data.optionalInputs]
    : [];
  const readOptions: Option[] = stepOptions.filter(({ value }) => {
    if (reads.includes(value)) return true;
    if (value === selected) return false;
    const source = parseNodeValue(nodeDefinitions.get(string(object(nodes[value]).use))?.value);
    if (!source) return false;
    return producedTypes(source).some((type) => !("inputs" in nodeValue) || nodeInputs.includes(type));
  });
  const readTypes: { read: string; type: ArtifactType }[] = reads.flatMap((read) => {
    const source = parseNodeValue(nodeDefinitions.get(string(object(nodes[read]).use))?.value);
    return source ? producedTypes(source).map((type) => ({ read, type })) : [];
  });
  const inputRows: InputRow[] = parsedNode.success && parsedNode.data.kind === "command"
    ? [...parsedNode.data.inputs.map((type) => ({ type, optional: false })), ...parsedNode.data.optionalInputs.map((type) => ({ type, optional: true }))].map(({ type, optional }) => ({
      key: `${optional ? "optional" : "required"}:${type}`, type, optional,
      sources: [...new Set(readTypes.filter((source) => source.type === type).map(({ read }) => stepLabel(read)))],
    }))
    : readTypes.map(({ read, type }) => ({ key: `${read}:${type}`, type, sources: [stepLabel(read)] }));
  const inspectorResults: string[] = selected ? outcomesFor(selected) : [];
  const resultRows = inspectorResults.map((outcome) => {
    const edgeIndex: number = edges.findIndex((value) => string(object(value).from) === selected && string(object(value).on) === outcome);
    const endIndex: number = ends.findIndex((item) => item.from === selected && item.on === outcome);
    return {
      outcome,
      title: templateTitle(outcome.replaceAll("_", "-")),
      types: producedFor(nodeValue, outcome),
      edge: edgeIndex >= 0 ? object(edges[edgeIndex]) : undefined,
      edgeIndex,
      end: endIndex >= 0 ? ends[endIndex] : undefined,
      endIndex,
    };
  });
  const removeResultConnection = (edgeIndex: number, endIndex: number): void => {
    updateGraph({
      edges: edges.filter((_, index) => index !== edgeIndex),
      ends: ends.filter((_, index) => index !== endIndex),
    });
  };
  const humanInterface: HumanInterface | undefined = nodeValue.kind === "human" ? HumanInterface.safeParse(nodeValue.interface).data : undefined;
  const canUnblockChildJobs: boolean = producedFor(nodeValue, "success").includes("sha") || selectedNode.unblockChildJobs === true;

  const workflowOptions = templateOptions(workflowTemplates.data);
  const nodeOptions = templateOptions(nodeTemplates.data).filter(({ value }) => !palette.some((item) => object(item.value).name === value));
  const title: string = definitionTitle(string(draft?.name) || path.split("/").at(-1)?.replace(/\.json$/, "") || "", draft?.title);
  return <Page fillHeight title={creation ? "New Workflow" : title || "Workflow editor"}
    back={projectId ? { to: { pathname: `/projects/${encodeURIComponent(projectId)}`, search: workflowsSearch }, label: "Back to workflows" }
      : !knowledgeMode && scope === "templates" ? { to: "/workflows", label: "Back to workflows" } : undefined} actions={<>
    {!knowledgeMode && !creation && scope === "templates" && <DeleteTemplateButton path={path} sha256={file.sha256} title={title}
      disabled={!editable || duplicate.busy || file.dirty} />}
    {!knowledgeMode && !creation && scope === "templates" && <Button loading={duplicate.busy} disabled={!editable || !file.ready || !draft || file.dirty}
      onClick={() => void duplicate.run()}>Duplicate</Button>}
    {knowledgeMode ? projectFile.saveButton(!knowledgeEditable) : file.saveButton(importing)}
  </>}>
    {file.feedback}
    {knowledgeMode && <>{projectFile.feedback}<ErrorText error={knowledgeFiles.error} /></>}
    <ErrorText error={duplicate.error} />
    {project && <Card padded><FieldRow fields={1} action={<Button loading={importWorkflow.busy} disabled={!editable || !workflowTemplate} onClick={() => void importWorkflow.run()}>Import workflow</Button>}>
      <Select label="Workflow template" value={workflowTemplate} onValueChange={setWorkflowTemplate} options={workflowOptions} disabled={!editable || !workflowOptions.length} placeholder="Choose a workflow" />
    </FieldRow><ErrorText error={workflowTemplates.error ?? importWorkflow.error} /></Card>}
    {file.ready && <EditorCanvasPanel>
      {draft ? <>
        {!knowledgeMode && <WorkflowPalette nodes={paletteNodes} disabled={!editable} loading={definitions.loading} onAdd={add}>
          <ErrorText error={definitions.error} />
          {project && <Stack>
            <FieldRow fields={1} action={<Button loading={importNode.busy} disabled={!editable || !templateNode} onClick={() => void importNode.run()}>Import node</Button>}>
              <Select label="Node template" value={templateNode} onValueChange={setTemplateNode} options={nodeOptions}
                disabled={!editable || !nodeOptions.length} placeholder="Choose a node" />
            </FieldRow>
            <ErrorText error={nodeTemplates.error ?? importNode.error} />
          </Stack>}
        </WorkflowPalette>}
        <EditorWorkspace>
          <WorkflowGraph ref={canvas} steps={[...graphNodes, ...boundaryNodes]} links={[...graphEdges, ...boundaryLinks]}
            layout={graphLayout} automatic={withWorkflowBoundaries(automatic, start)}
            start={workflowStart} editable={editable} inspectable={knowledgeMode} selected={selected} onSelect={setSelected}
            onConnect={connect} onReconnect={reconnect} onDelete={deleteConnections} onLayout={(next) => update({ layout: next })} />
           <EditorInspector bodyRef={inspectorPage} title={selected ? definitionTitle(string(selectedNode.use) || selected, nodeValue.title) : knowledgeMode ? "Knowledge" : "Workflow settings"}
            actions={selected && !knowledgeMode ? <IconButton label="Remove node" icon={<TrashIcon />} disabled={!editable} onClick={removeSelected} /> : undefined}
           >
            {knowledgeMode ? <Stack>
              {selectedKind === "agent" ? <MultiCombobox label="Knowledge" placeholder="Choose knowledge files"
                disabled={!knowledgeEditable || !knowledgeFiles.data || !!knowledgeFiles.error} value={knowledge}
                options={[...new Set([...knowledgeOptions, ...knowledge])].map((name) => ({ value: name, label: name }))}
                onValueChange={(next) => projectFile.update(JSON.stringify({ ...projectConfig, workflowKnowledge: {
                  ...allKnowledge, [workflowName]: { ...workflowKnowledge, [selected]: next },
                } }, null, 2) + "\n")} />
                : <Text tone="muted">Select an agent node to attach project knowledge.</Text>}
            </Stack> : <Stack disabled={!editable}>
              {selected ? <>
                <Inline>
                  <DefinitionIcon icons={icons.data} type="node" name={string(selectedNode.use)} selected={string(nodeValue.icon)} size="sm" />
                  {selectedKind && <WorkflowNodeKindBadge kind={selectedKind} agent={agents?.find(({ id }) => id === selectedAgentId)} />}
                  {humanInterface && <Text tone="muted" size="sm">{humanInterfaces[humanInterface].label}</Text>}
                  {definition && file.editable && <Link to={definitionUrl("node", definition.path)}>Edit definition</Link>}
                </Inline>
                {selectedKind === "agent" && <>
                  <Select label="Agent" value={selectedAgentId} options={agentOptions} disabled={!editable || !agents}
                    onValueChange={(id) => { if (id) updateNode("agentId", id === defaultAgentId ? undefined : id); }} />
                  <AgentSessionField value={stepSession ?? templateSession} disabled={!editable}
                    description={stepSession === undefined ? "Uses the node template setting." : "Overrides the node template setting."}
                    onChange={(value) => updateNode("agentSession", value)} />
                  {stepSession !== undefined && <Button variant="ghost" disabled={!editable} onClick={() => updateNode("agentSession", undefined)}>Use template session</Button>}
                </>}
                <MultiCombobox label="Reads from" placeholder="Choose nodes" value={reads} disabled={!editable}
                  labelAction={<FieldHelp title="Reads from">Choose steps for their latest output, such as Review Spec’s spec or a check’s log.</FieldHelp>}
                  description={nodeInputs.length ? `This command takes ${nodeInputs.join(", ")}. Read one node for each.` : undefined}
                  options={readOptions}
                  onValueChange={(next) => updateNode("reads", next.length ? next : undefined)} />
                {!!inputRows.length && <FieldGroup label="Inputs" action={<FieldHelp title="Inputs">The data this step receives, its type and the step it comes from. Choose the step in Reads from.</FieldHelp>}>
                  <RowList>
                    {inputRows.map((input) => <FieldGroup key={input.key} label={artifactTypeLabels[input.type]}
                      action={input.optional === undefined ? undefined : <Badge>{input.optional ? "Optional" : "Required"}</Badge>}>
                      <Text tone="muted" size="sm">{input.sources.length ? `From ${input.sources.join(", ")}` : "No source selected in Reads from."}</Text>
                    </FieldGroup>)}
                  </RowList>
                </FieldGroup>}
                {humanInterface === "decision" && questionParameter.type === "string" && <TextField label="Question"
                  value={string(object(selectedNode.params).question)} placeholder={string(questionParameter.default)} disabled={!editable}
                  onValueChange={(question) => updateNode("params", { ...object(selectedNode.params), question: question.trim() ? question : undefined })} />}
                {selectedKind === "agent" && nodeValue.tracker && trackerParameters.filter(({ key }) => object(parameters[key]).type === "string").map(({ key, label }) =>
                  <TextField key={key} label={label} value={string(object(selectedNode.params)[key])} placeholder={string(object(parameters[key]).default)}
                    disabled={!editable} onValueChange={(value) => updateNode("params", { ...object(selectedNode.params), [key]: value.trim() ? value : undefined })} />)}
                {!!resultRows.length && <FieldGroup label="Results" action={<FieldHelp title="Results">One box per way this step can end. It shows the data it produces and its outgoing connection, which you can remove here.</FieldHelp>}>
                  <RowList>
                    {resultRows.map((result) => <FieldGroup key={result.outcome} label={result.title}
                      action={<Badge>{result.types.length ? result.types.map((type) => artifactTypeLabels[type]).join(", ") : "No data"}</Badge>}>
                      {result.edge || result.end ? <Stack>
                        <Inline justify="between">
                          <Text tone="muted" size="sm">{result.edge ? `To ${graphTitle(string(result.edge.to))}` : `To End · ${endLabels[result.end!.result]}`}</Text>
                          <IconButton label={`Remove connection from ${result.title}`} icon={<TrashIcon />} disabled={!editable}
                            onClick={() => removeResultConnection(result.edgeIndex, result.endIndex)} />
                        </Inline>
                        {result.edge && <NumberField label="Max rounds" min={0} fullWidth disabled={!editable}
                          value={typeof result.edge.maxRounds === "number" ? result.edge.maxRounds : 0}
                          unit={typeof result.edge.maxRounds === "number" ? undefined : "No limit"}
                          labelAction={<FieldHelp title="Max rounds">How many times this arrow can send the job here. When it is reached, the job pauses and asks you whether to allow more rounds or end it. 0 means no limit.</FieldHelp>}
                          onValueChange={(next) => update({ edges: edges.map((item, index) => index === result.edgeIndex ? { ...object(item), maxRounds: next ? next : undefined } : item) })} />}
                        {result.end && !standardEndResult(result.end.on) && <Select label="Job result" value={result.end.result} disabled={!editable}
                          options={endOptions}
                          onValueChange={(value) => {
                            const next = WorkflowEndResult.safeParse(value);
                            if (next.success) updateGraph({ ends: ends.map((item, index) => index === result.endIndex ? { ...item, result: next.data } : item) });
                          }} />}
                      </Stack> : <Text tone="muted" size="sm">No outgoing connection.</Text>}
                    </FieldGroup>)}
                  </RowList>
                </FieldGroup>}
                {canUnblockChildJobs && <FieldGroup label="Advanced">
                  <Switch label="Unblock child jobs" detail="Child jobs can start from this commit." checked={selectedNode.unblockChildJobs === true} disabled={!editable}
                    onCheckedChange={(checked) => updateNode("unblockChildJobs", checked ? true : undefined)} />
                </FieldGroup>}
              </> : <>
                <TextField label="Name" required disabled={!editable} value={typeof draft.title === "string" ? draft.title : templateTitle(string(draft.name))}
                  error={highlight("name") || highlight("title") ? true : undefined}
                  onValueChange={(title) => update(creation ? { title, name: title.trim() ? uniqueName(title, takenNames, "workflow") : "" } : { title })} />
                <TextArea label="Description" required disabled={!editable} value={string(draft.description)}
                  onValueChange={(description) => update({ description })} />
                <DefinitionIconField icons={icons.data} type="workflow" name={string(draft.name)} value={string(draft.icon)} disabled={!editable}
                  onChange={(icon) => update({ icon })} />
              </>}
            </Stack>}
           </EditorInspector>
        </EditorWorkspace>
      </> : <ErrorText error="Unable to read the workflow definition." />}
      <DefinitionToasts id={`workflow-errors:${path}`} errors={file.errors} showPath={false} title="Workflow issue" />
    </EditorCanvasPanel>}
    <Dialog open={!!connection} onOpenChange={(open) => { if (!open) setConnection(undefined); }} title={connection?.reconnect ? "Reconnect nodes" : "Connect nodes"}
      description={connection && `${graphTitle(connection.from)} → ${graphTitle(connection.to)}`}
      footer={<>
        <Button onClick={() => setConnection(undefined)}>Cancel</Button>
        <Button variant="primary" type="submit" form="workflow-connection"
          disabled={!connection || !editable || !Outcome.safeParse(connection.on).success || (connectionEnd && !selectedEndResult)}>{connection?.reconnect ? "Reconnect" : "Connect"}</Button>
      </>}>
      {connection && <form id="workflow-connection" onSubmit={(event) => {
        event.preventDefault();
        if (!editable || !Outcome.safeParse(connection.on).success) return;
        writeConnection(connection, selectedEndResult);
      }}><Stack>
        {!connection.reconnect && (outcomes.length
          ? <Select label="Result" disabled={!editable} value={connection.on || null} options={outcomes}
            onValueChange={(on) => chooseOutcome(on ?? "")} />
          : <TextField label="Result" disabled={!editable} value={connection.on} onValueChange={chooseOutcome} />)}
        {connectionEnd && !standardResult && connection.on && <Select label="Job result" options={endOptions} value={connection.result ?? null} disabled={!editable}
          onValueChange={(value) => setConnection({ ...connection, result: WorkflowEndResult.safeParse(value).data })} />}
      </Stack></form>}
    </Dialog>
    {warn}
  </Page>;
}

function useTemplates(section: "workflows" | "nodes", enabled: boolean) {
  const dir: string = `templates/${section}`;
  return useData(() => enabled ? call("listDefinitions", { query: { dir } }) : Promise.resolve([]), [dir, enabled],
    (event) => event.type === "definition.changed" && event.path.startsWith(dir + "/"));
}

function templateOptions(entries: DefinitionEntry[] | undefined): { value: string; label: string }[] {
  return (entries ?? []).flatMap(({ path, value, errors }) => {
    const name: string = string(object(value).name);
    return path.endsWith(".json") && name && !errors.length ? [{ value: name, label: definitionTitle(name, object(value).title) }] : [];
  });
}

export function WorkflowEditor({ newTemplate = false }: { newTemplate?: boolean }) {
  const { id, "*": path = "" } = useParams();
  const [query] = useSearchParams();
  const projectContext: string | undefined = !newTemplate ? ProjectId.safeParse(query.get("project")).data : undefined;
  return <WorkflowFile key={newTemplate ? "new-template" : `${id ?? path}:${projectContext ?? ""}`} path={path} project={id} projectContext={projectContext} newTemplate={newTemplate} />;
}
