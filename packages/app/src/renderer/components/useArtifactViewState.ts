import { useViewState } from "./useViewState";

export type ArtifactViewState = {
  pages: Readonly<Record<string, number>>;
  onPageChange(list: string, page: number): void;
  collapsedFiles: ReadonlySet<number>;
  onCollapseChange(index: number, collapsed: boolean): void;
  limit: number;
  onLimitChange(limit: number): void;
};

export function useArtifactViewState(view: string): ArtifactViewState {
  const [pages, setPages] = useViewState<Readonly<Record<string, number>>>(`artifact.pages:${view}`, {});
  const [collapsedFiles, setCollapsedFiles] = useViewState<ReadonlySet<number>>(`diff.collapsed:${view}`, () => new Set<number>());
  const [limit, setLimit] = useViewState(`diff.limit:${view}`, 30);
  return {
    pages,
    onPageChange: (list, page) => setPages((current) => ({ ...current, [list]: page })),
    collapsedFiles,
    onCollapseChange: (index, collapsed) => setCollapsedFiles((current) => {
      if (current.has(index) === collapsed) return current;
      const next = new Set(current);
      if (collapsed) next.add(index);
      else next.delete(index);
      return next;
    }),
    limit,
    onLimitChange: setLimit,
  };
}
