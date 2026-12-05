import { AgentSession, accountEnabled, harnesses, harnessLogo, isLatestModel, modelLogo, modelName } from "@pecore/schemas";
import type { ReactNode } from "react";
import type { Account, HarnessStatus, ModelAccount } from "@pecore/schemas";
import { AiLogo } from "./ai-logo";
import { IconButton } from "./button";
import { Spinner } from "./feedback";
import { TextField } from "./field";
import { RefreshIcon } from "./icons";
import { Columns, FieldRow } from "./layout";
import { FieldHelp } from "./overlay";
import { Combobox, Select } from "./select";

export type ModelChoice = { account: string; model: string; effort: string | null };

export function AgentSessionField({ value, disabled, description, error, onChange }: {
  value: AgentSession;
  disabled: boolean;
  description?: string;
  error?: string;
  onChange(value: AgentSession): void;
}) {
  return <Select label="Agent session" value={value} disabled={disabled} description={description} error={error}
    labelAction={<FieldHelp title="Agent session">
      Job: the agent, while working on this node, uses a session shared across the whole job, in every node it works on. Different agents never share a session.<br />
      Node: the agent uses the same session each time it works on this node. The session is not shared outside it.<br />
      New: the agent starts a new session every time it works on this node.
    </FieldHelp>}
    options={[{ value: "job", label: "Job" }, { value: "node", label: "Node" }, { value: "new", label: "New" }]}
    onValueChange={(next) => {
      const session: AgentSession | undefined = AgentSession.safeParse(next).data;
      if (session) onChange(session);
    }} />;
}

export function harnessName(account: Account, all: Account[]): string {
  if (account.kind !== "model") return account.id;
  const name: string = harnesses.find(({ id }) => id === account.connector)?.name ?? account.connector;
  return all.filter((other) => other.kind === "model" && other.connector === account.connector).length > 1 ? `${name} · ${account.id}` : name;
}

function unavailableReason(account: ModelAccount, status: HarnessStatus | undefined): string {
  if (!accountEnabled(account)) return "Unavailable";
  if (status?.state === "no_models") return "No models";
  if (status?.state === "not_ready") return status.reason === "logged_out" ? "Not logged in" : "Not ready";
  return "Not checked";
}

export function ModelPickerFields({ accounts, working, statuses, choice, onChoice, disabled, options, offered, loading, readingEfforts, refreshing, onRefresh }: {
  accounts: ModelAccount[];
  working: string[];
  statuses: Record<string, HarnessStatus>;
  choice: ModelChoice | null;
  onChoice(choice: ModelChoice | null): void;
  disabled: boolean;
  options: { models: string[]; names?: Record<string, string> } | undefined;
  offered: { efforts: string[] } | undefined;
  loading: boolean;
  readingEfforts: boolean;
  refreshing: boolean;
  onRefresh(): void;
}) {
  const available: boolean = working.some((id) => accounts.some((account) => account.id === id && accountEnabled(account)));
  const account: string = available ? choice?.account ?? "" : "";
  const model: string = available ? choice?.model ?? "" : "";
  const current: ModelAccount | undefined = accounts.find((entry) => entry.id === account);
  const fallback = current ? harnessLogo(current.connector) : null;
  const listed: string[] = [...new Set([...(options?.models ?? []), ...(model ? [model] : [])])];
  const names: Record<string, string> = options?.names ?? {};
  const labels: Set<string> = new Set();
  const models: { value: string; label: string; icon: ReactNode }[] = [...listed.filter(isLatestModel), ...listed.filter((item) => !isLatestModel(item))]
    .map((value) => ({ value, label: modelName(value, names[value]), icon: <AiLogo logo={modelLogo(value, fallback)} /> }))
    .filter(({ value, label }) => (value === model || !labels.has(label)) && labels.add(label));
  const efforts: string[] = [...new Set([...(offered?.efforts ?? []).filter((effort) => effort !== "default"), ...(choice?.effort ? [choice.effort] : [])])];
  const reading: boolean = !!account && (loading || refreshing);
  const readingEffortOptions: boolean = !!model && (readingEfforts || refreshing);
  return <Columns>
    <Select label="Provider" value={account || null} disabled={disabled || !available} placeholder={available ? "Choose a provider" : "Unavailable"}
      onValueChange={(next) => {
        if (next && next !== account) onChoice({ account: next, model: "", effort: null });
      }}
      options={accounts.filter((item) => (working.includes(item.id) && accountEnabled(item)) || item.id === account).map((item) => {
        const icon = <AiLogo logo={harnessLogo(item.connector)} />;
        return working.includes(item.id) && accountEnabled(item)
          ? { value: item.id, label: harnessName(item, accounts), icon }
          : { value: item.id, label: `${harnessName(item, accounts)} · ${unavailableReason(item, statuses[item.id])}`, icon, disabled: true };
      })} />
    <FieldRow fields={1} action={<IconButton label="Read the models again" icon={<RefreshIcon />} disabled={disabled || !account || reading} onClick={onRefresh} />}>
      {reading
        ? <TextField label="Model" leading={<Spinner />} value="" placeholder={`Reading models from ${current ? harnessName(current, accounts) : account}…`} readOnly />
        : <Combobox label="Model" value={model || null} disabled={disabled || !account} placeholder="Choose a model"
          onValueChange={(next) => { if (choice && next && next !== model) onChoice({ ...choice, model: next, effort: null }); }}
          options={models} />}
    </FieldRow>
    {reading || readingEffortOptions
      ? <TextField label="Effort" leading={<Spinner />} value="" placeholder="Reading…" readOnly />
      : <Select label="Effort" value={choice?.effort ?? "default"} disabled={disabled || !model}
        onValueChange={(effort) => { if (choice) onChoice({ ...choice, effort: !effort || effort === "default" ? null : effort }); }}
        options={[{ value: "default", label: "Default" }, ...efforts.map((effort) => ({ value: effort, label: effort }))]} />}
  </Columns>;
}
