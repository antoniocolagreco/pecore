import type { ArtifactViewState } from "../ds/artifacts";
import { useViewState } from "./useViewState";

export function useArtifactViewState(view: string): ArtifactViewState {
  const [pages, setPages] = useViewState<Readonly<Record<string, number>>>(`artifact.pages:${view}`, {});
  const [collapsedFiles, setCollapsedFiles] = useViewState<ReadonlySet<string>>(`diff.collapsed:${view}`, () => new Set<string>());
  const [limit, setLimit] = useViewState(`diff.limit:${view}`, 30);
  return {
    pages,
    onPageChange: (list, page) => setPages((current) => ({ ...current, [list]: page })),
    collapsedFiles,
    onCollapseChange: (name, collapsed) => setCollapsedFiles((current) => {
      if (current.has(name) === collapsed) return current;
      const next = new Set(current);
      if (collapsed) next.add(name);
      else next.delete(name);
      return next;
    }),
    limit,
    onLimitChange: setLimit,
  };
}
