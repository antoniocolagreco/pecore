import type { ModelAccount } from "@pecore/schemas";
import { accountEnabled } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { ModelPickerFields } from "../ds/agent-fields";
import type { ModelChoice } from "../ds/agent-fields";

export { AgentSessionField, harnessName } from "../ds/agent-fields";
export type { ModelChoice } from "../ds/agent-fields";

export function ModelPicker({ accounts, working, choice, onChoice, disabled }: { accounts: ModelAccount[]; working: string[]; choice: ModelChoice | null; onChoice(choice: ModelChoice | null): void; disabled: boolean }) {
  const account: string = working.some((id) => accounts.some((entry) => entry.id === id && accountEnabled(entry))) ? choice?.account ?? "" : "";
  const model: string = account ? choice?.model ?? "" : "";
  const options = useData(() => account ? call("accountOptions", { params: { id: account }, query: {} }) : Promise.resolve(null), [account]);
  const offered = useData(() => account && model ? call("accountOptions", { params: { id: account }, query: { model } }) : Promise.resolve(null), [account, model]);
  const refresh = useAction(async () => {
    await call("refreshAccountOptions", { params: { id: account } });
    options.reload();
    offered.reload();
  });
  return <ModelPickerFields accounts={accounts} working={working} choice={choice} onChoice={onChoice} disabled={disabled}
    options={options.data ?? undefined} offered={offered.data ?? undefined}
    loading={options.loading} readingEfforts={offered.loading} refreshing={refresh.busy} onRefresh={() => void refresh.run()} />;
}
