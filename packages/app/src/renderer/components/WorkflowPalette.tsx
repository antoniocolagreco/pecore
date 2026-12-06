import type { ReactNode } from "react";
import type { XYPosition } from "@xyflow/react";
import { usePageScroll } from "./usePageScroll";
import { useViewState } from "./useViewState";
import { WorkflowPalette as WorkflowPaletteView } from "../ds/workflow-palette";
import type { PaletteNode } from "../ds/workflow-palette";

export function WorkflowPalette({ nodes, disabled, loading, onAdd, children }: {
  nodes: PaletteNode[];
  disabled: boolean;
  loading: boolean;
  onAdd(name: string, point: XYPosition): void;
  children?: ReactNode;
}) {
  const [query, setQuery] = useViewState("workflow.palette.search", "");
  const { page: rail } = usePageScroll<HTMLUListElement>("workflow.palette");
  return <WorkflowPaletteView nodes={nodes} disabled={disabled} loading={loading} onAdd={onAdd}
    query={query} onQueryChange={(next) => {
      setQuery(next);
      if (rail.current) rail.current.scrollLeft = 0;
    }} railRef={rail}>{children}</WorkflowPaletteView>;
}
