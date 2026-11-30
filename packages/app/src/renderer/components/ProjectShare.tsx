import { ProjectId } from "@pecore/schemas";
import type { ImportProjectPreview, ImportProjectSelection } from "@pecore/schemas";
import { useState } from "react";

export function useImportSelection(preview: ImportProjectPreview | null) {
  const [selection, setSelection] = useState<ImportProjectSelection>({ accounts: {} });
  const idRequired: boolean = preview?.suggestedId != null;
  const id: string | undefined = idRequired ? (selection.id ?? preview?.suggestedId ?? "").trim() : undefined;
  const accounts: ImportProjectSelection["accounts"] = Object.fromEntries((preview?.accounts ?? []).flatMap((account) => {
    const chosen: string | undefined = Object.hasOwn(selection.accounts, account.id) ? selection.accounts[account.id] : undefined;
    const value: string | undefined = account.choices.length === 1 ? account.choices[0]?.id : chosen;
    return value ? [[account.id, value]] : [];
  }));
  const valid: boolean = preview !== null
    && (!idRequired || (ProjectId.safeParse(id).success && id !== preview.review.projectId))
    && preview.accounts.every((account) => account.choices.some((choice) => Object.hasOwn(accounts, account.id) && choice.id === accounts[account.id]));
  const value: ImportProjectSelection = { ...(id === undefined ? {} : { id }), accounts };
  return { value, selection, setSelection, valid };
}
