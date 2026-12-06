import type { XYPosition } from "@xyflow/react";
import { workflowStart } from "@pecore/schemas";
import type { Edge } from "@pecore/schemas";

export type WorkflowLayout = Record<string, XYPosition>;
export type WorkflowLink = Edge;

export const workflowGrid: [number, number] = [272, 176];
export { workflowStart };
export const workflowEnd: string = "@end";

export function withWorkflowBoundaries(layout: WorkflowLayout, start: string): WorkflowLayout {
  const steps: XYPosition[] = Object.values(layout);
  const first: number = Math.min(0, ...steps.map(({ x }) => x));
  const last: number = Math.max(first, ...steps.map(({ x }) => x));
  return {
    ...layout,
    [workflowStart]: { x: first - workflowGrid[0], y: layout[start]?.y ?? 0 },
    [workflowEnd]: { x: steps.length ? last + workflowGrid[0] : first, y: 0 },
  };
}

export function snapWorkflowPosition(point: XYPosition): XYPosition {
  return {
    x: Math.round(point.x / workflowGrid[0]) * workflowGrid[0],
    y: Math.round(point.y / workflowGrid[1]) * workflowGrid[1],
  };
}

export function samePosition(first: XYPosition, second: XYPosition): boolean {
  return first.x === second.x && first.y === second.y;
}

export function slotTaken(layout: WorkflowLayout, point: XYPosition, except?: string): boolean {
  return Object.entries(layout).some(([id, position]) => id !== except && samePosition(point, position));
}

export function freeWorkflowSlot(layout: WorkflowLayout, preferred: XYPosition): XYPosition {
  const point: XYPosition = { ...preferred };
  while (slotTaken(layout, point)) point.y += workflowGrid[1];
  return point;
}

export function arrangeWorkflow(
  ids: string[],
  edges: WorkflowLink[],
  start: string,
): WorkflowLayout {
  const outgoing = new Map<string, WorkflowLink[]>(ids.map((id) => [id, []]));
  for (const edge of edges) outgoing.get(edge.from)?.push(edge);
  for (const links of outgoing.values()) {
    links.sort((first, second) => Number(first.maxRounds !== undefined) - Number(second.maxRounds !== undefined));
  }
  const visited = new Set<string>();
  const rankedEdges = new Set<WorkflowLink>();
  const layout: WorkflowLayout = Object.create(null);

  for (const root of [start, ...ids]) {
    if (!outgoing.has(root) || visited.has(root)) continue;
    const active = new Set<string>();
    const order: string[] = [];
    const levels = new Map<string, number>();
    const firstRow: number = Object.keys(layout).length ? Math.max(...Object.values(layout).map(({ y }) => y)) + workflowGrid[1] : 0;
    let entryColumn: number | undefined;

    function visit(id: string): void {
      if (visited.has(id)) return;
      visited.add(id);
      active.add(id);
      for (const edge of outgoing.get(id) ?? []) {
        if (active.has(edge.to) || !outgoing.has(edge.to)) continue;
        if (Object.hasOwn(layout, edge.to)) {
          const targetColumn: number = layout[edge.to]!.x / workflowGrid[0];
          const column: number = Math.max(0, targetColumn - 1);
          entryColumn = Math.min(entryColumn ?? column, column);
          continue;
        }
        rankedEdges.add(edge);
        visit(edge.to);
      }
      active.delete(id);
      order.push(id);
    }

    visit(root);
    for (const id of order.reverse()) {
      const level: number = levels.get(id) ?? 0;
      layout[id] = freeWorkflowSlot(layout, { x: ((entryColumn ?? 0) + level) * workflowGrid[0], y: firstRow });
      for (const edge of outgoing.get(id) ?? []) {
        if (rankedEdges.has(edge)) levels.set(edge.to, Math.max(level + 1, levels.get(edge.to) ?? 0));
      }
    }
  }
  return layout;
}

export function workflowLayout(automatic: WorkflowLayout, saved: WorkflowLayout): WorkflowLayout {
  const layout: WorkflowLayout = Object.create(null);
  for (const id of Object.keys(automatic)) {
    if (!Object.hasOwn(saved, id)) continue;
    const point: XYPosition | undefined = saved[id];
    if (point) {
      const slot: XYPosition = snapWorkflowPosition(point);
      if (!slotTaken(layout, slot)) layout[id] = slot;
    }
  }
  for (const [id, point] of Object.entries(automatic)) {
    if (!Object.hasOwn(layout, id)) layout[id] = freeWorkflowSlot(layout, point);
  }
  return layout;
}
