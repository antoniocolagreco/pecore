import type { ReactNode } from "react";
import type { XYPosition } from "@xyflow/react";
import { usePageScroll } from "./usePageScroll";
import { useViewState } from "./useViewState";
import { RecipePalette as RecipePaletteView } from "../ds/recipe-palette";
import type { PaletteNode } from "../ds/recipe-palette";

export function RecipePalette({ nodes, disabled, loading, onAdd, children }: {
  nodes: PaletteNode[];
  disabled: boolean;
  loading: boolean;
  onAdd(name: string, point: XYPosition): void;
  children?: ReactNode;
}) {
  const [query, setQuery] = useViewState("recipe.palette.search", "");
  const { page: rail } = usePageScroll<HTMLUListElement>("recipe.palette");
  return <RecipePaletteView nodes={nodes} disabled={disabled} loading={loading} onAdd={onAdd}
    query={query} onQueryChange={(next) => {
      setQuery(next);
      if (rail.current) rail.current.scrollLeft = 0;
    }} railRef={rail}>{children}</RecipePaletteView>;
}
