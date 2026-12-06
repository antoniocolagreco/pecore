import { useEffect, useMemo, useRef } from "react";
import { BaseEdge, MarkerType, Position, ReactFlow } from "@xyflow/react";
import type { Edge, EdgeProps, Node, ReactFlowInstance } from "@xyflow/react";
import { defaultAgentId, definitionTitle, Node as NodeDefinition, Workflow, templateTitle } from "@pecore/schemas";
import type { NodeAgent, NodeRunView } from "@pecore/schemas";
import { DefinitionIcon } from "./definition-icon";
import { BoundaryCard, NodeCard, workflowNodeKind } from "./node-card";
import { nodeRunState, StateLabel, toneColor } from "./states";
import type { Tone } from "./states";
import { EmptyState } from "./feedback";
import "@xyflow/react/dist/style.css";
import s from "./job-graph.module.css";

export function latestRuns(runs: NodeRunView[]): Map<string, NodeRunView> {
  return new Map<string, NodeRunView>(runs.map((run) => [run.node, run]));
}

function backEdge({ id, sourceX, sourceY, targetX, targetY, label, markerEnd, style }: EdgeProps) {
  const right: number = Math.max(sourceX, targetX) + 180;
  const path: string = `M ${sourceX},${sourceY} C ${right},${sourceY + 32} ${right},${targetY - 32} ${targetX},${targetY}`;
  return <BaseEdge id={id} path={path} label={label} labelX={right - 45} labelY={(sourceY + targetY) / 2} markerEnd={markerEnd} style={style} />;
}

const edgeTypes = { back: backEdge };

function arrange(workflow: Workflow) {
  const visited = new Set<string>();
  const active = new Set<string>();
  const back = new Set<number>();
  const order: string[] = [];
  const outgoing = new Map<string, number[]>();
  for (const [index, edge] of workflow.edges.entries()) {
    const indexes: number[] = outgoing.get(edge.from) ?? [];
    indexes.push(index);
    outgoing.set(edge.from, indexes);
    if (edge.maxRounds !== undefined) back.add(index);
  }
  function visit(node: string): void {
    if (visited.has(node)) return;
    visited.add(node);
    active.add(node);
    for (const index of outgoing.get(node) ?? []) {
      const target: string = workflow.edges[index]!.to;
      if (active.has(target)) back.add(index);
      else if (!back.has(index)) visit(target);
    }
    active.delete(node);
    order.push(node);
  }
  if (workflow.start) visit(workflow.start);
  for (const id of Object.keys(workflow.nodes)) visit(id);
  const levels = new Map<string, number>();
  const positions = new Map<string, { x: number; y: number }>();
  const rows = new Map<number, number>();
  for (const id of order.toReversed()) {
    const level: number = levels.get(id) ?? 0;
    const column: number = rows.get(level) ?? 0;
    positions.set(id, { x: column * 240, y: level * 176 });
    rows.set(level, column + 1);
    for (const index of outgoing.get(id) ?? []) {
      if (back.has(index)) continue;
      const target: string = workflow.edges[index]!.to;
      levels.set(target, Math.max(level + 1, levels.get(target) ?? 0));
    }
  }
  return { back, positions };
}

export function JobGraph({ workflow, definitions, runs, selected, onSelect, connected, icons, agents }: {
  workflow: Workflow;
  definitions: ReadonlyMap<string, NodeDefinition>;
  runs: NodeRunView[];
  selected: string | null;
  onSelect(id: string): void;
  connected: boolean;
  icons: ReadonlyMap<string, string> | undefined;
  agents: NodeAgent[] | undefined;
}) {
  const { back, positions } = useMemo(() => arrange(workflow), [workflow]);
  const latest: Map<string, NodeRunView> = latestRuns(runs);
  const backTargets = new Set<string>([...back].map((index) => workflow.edges[index]!.to));
  const nodes: Node[] = Object.entries(workflow.nodes).map(([id, definition]) => {
    const run: NodeRunView | undefined = latest.get(id);
    const node: NodeDefinition | undefined = definitions.get(definition.use);
    const tone = (outcome: string): Tone => {
      const result = workflow.ends?.find(({ from, on }) => from === id && on === outcome)?.result;
      if (result === "succeeded") return "success";
      if (result === "failed") return "failed";
      return result === "not_delivered" ? "inactive" : "none";
    };
    const info = nodeRunState(run ?? { state: "pending", outcome: null, waitingReason: null, failureReason: null, resetAt: null }, tone);
    return {
      id,
      position: workflow.layout?.[id] ?? positions.get(id)!,
      data: { label: <>
        <NodeCard icon={<DefinitionIcon icons={icons} type="node" name={definition.use} selected={node?.icon} size="lg" />}
          title={definitionTitle(definition.use, node?.title)} kind={workflowNodeKind(node?.kind)} agent={agents?.find(({ id }) => id === (definition.agentId ?? defaultAgentId))} />
        <div className={s.caption}>
          <StateLabel info={info} />
          {templateTitle(id) !== templateTitle(definition.use) && <small title={templateTitle(id)}>{templateTitle(id)}</small>}
          {run && backTargets.has(id) && <small>Round {run.round}</small>}
        </div>
      </> },
      className: s.node,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      selected: run !== undefined && run.id === selected,
      selectable: connected && run !== undefined,
      focusable: connected && run !== undefined,
      ariaLabel: `${id}, ${info.label}`,
    };
  });
  const edges: Edge[] = workflow.edges.map((edge, index) => ({
    id: `edge-${index}`,
    source: edge.from,
    target: edge.to,
    type: back.has(index) ? "back" : "smoothstep",
    label: edge.on,
    markerEnd: { type: MarkerType.ArrowClosed, color: "var(--text-2)" },
    style: { stroke: "var(--text-2)" },
    selectable: false,
    focusable: false,
  }));
  if (workflow.ends !== undefined) {
    const first: number = Math.min(0, ...nodes.map(({ position }) => position.y));
    const last: number = Math.max(first, ...nodes.map(({ position }) => position.y));
    const x: number = nodes.find(({ id }) => id === workflow.start)?.position.x ?? 0;
    nodes.push(
      { id: "@start", position: workflow.layout?.["@start"] ?? { x, y: first - 176 }, data: { label: <BoundaryCard boundary="start" /> },
        className: s.node, sourcePosition: Position.Bottom, selectable: false },
      { id: "@end", position: workflow.layout?.["@end"] ?? { x, y: last + 176 }, data: { label: <BoundaryCard boundary="end" /> },
        className: s.node, targetPosition: Position.Top, selectable: false },
    );
    edges.push({
      id: "start", source: "@start", target: workflow.start ?? "@end", type: "smoothstep",
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--text-2)" },
    });
    for (const [index, end] of workflow.ends.entries()) {
      const color: string = toneColor(end.result === "succeeded" ? "success" : end.result === "failed" ? "failed" : "inactive");
      edges.push({
        id: `end-${index}`, source: end.from, target: "@end", type: "smoothstep", label: end.on,
        markerEnd: { type: MarkerType.ArrowClosed, color }, style: { stroke: color }, selectable: false, focusable: false,
      });
    }
  }
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(() => void flow.current?.fitView({ maxZoom: 1, duration: 220 }));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  if (!nodes.length) return <EmptyState title="This workflow has no nodes." />;
  return (
    <div ref={box} className={s.graph}>
      <ReactFlow
        onInit={(instance) => { flow.current = instance; }}
        nodes={nodes}
        edges={edges}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        minZoom={0.2}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={connected}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={connected ? "Space" : null}
        zoomOnScroll={connected}
        zoomOnPinch={connected}
        zoomOnDoubleClick={connected}
        panOnDrag={connected}
        onNodeClick={(_, node) => {
          const run: NodeRunView | undefined = latest.get(node.id);
          if (connected && run) onSelect(run.id);
        }}
        onNodesChange={(changes) => {
          const choice = changes.find((change) => change.type === "select" && change.selected);
          const run: NodeRunView | undefined = choice?.type === "select" ? latest.get(choice.id) : undefined;
          if (connected && run && run.id !== selected) onSelect(run.id);
        }}
      />
    </div>
  );
}
