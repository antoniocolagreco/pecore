import { AgentSession, accountEnabled, harnessLogo, isLatestModel, modelLogo, modelName } from "@pecore/schemas";
import type { ReactNode } from "react";
import type { Account, BuiltInHarness, ModelAccount } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { IconButton } from "../ds/button";
import { Spinner } from "../ds/feedback";
import { TextField } from "../ds/field";
import { RefreshIcon } from "../ds/icons";
import { FieldHelp } from "../ds/overlay";
import { Combobox, Select } from "../ds/select";
import { install } from "../shell/SetupBanner";
import s from "../screens/Settings.module.css";
import { AiLogo } from "./AiLogo";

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
  const name: string = install[account.connector as BuiltInHarness]?.name ?? account.connector;
  return all.filter((other) => other.kind === "model" && other.connector === account.connector).length > 1 ? `${name} · ${account.id}` : name;
}

type ModelChoice = { account: string; model: string; effort: string | null };

export function ModelPicker({ accounts, working, choice, onChoice, disabled }: { accounts: ModelAccount[]; working: string[]; choice: ModelChoice | null; onChoice(choice: ModelChoice | null): void; disabled: boolean }) {
  const available: boolean = working.some((id) => accounts.some((account) => account.id === id && accountEnabled(account)));
  const account: string = available ? choice?.account ?? "" : "";
  const model: string = available ? choice?.model ?? "" : "";
  const options = useData(() => account ? call("accountOptions", { params: { id: account }, query: {} }) : Promise.resolve(null), [account]);
  const offered = useData(() => account && model ? call("accountOptions", { params: { id: account }, query: { model } }) : Promise.resolve(null), [account, model]);
  const refresh = useAction(async () => {
    await call("refreshAccountOptions", { params: { id: account } });
    options.reload();
    offered.reload();
  });
  const current: ModelAccount | undefined = accounts.find((entry) => entry.id === account);
  const fallback = current ? harnessLogo(current.connector) : null;
  const listed: string[] = [...new Set([...(options.data?.models ?? []), ...(model ? [model] : [])])];
  const names: Record<string, string> = options.data?.names ?? {};
  const labels: Set<string> = new Set();
  const models: { value: string; label: string; icon: ReactNode }[] = [...listed.filter(isLatestModel), ...listed.filter((item) => !isLatestModel(item))]
    .map((value) => ({ value, label: modelName(value, names[value]), icon: <AiLogo logo={modelLogo(value, fallback)} /> }))
    .filter(({ value, label }) => (value === model || !labels.has(label)) && labels.add(label));
  const efforts: string[] = [...new Set([...(offered.data?.efforts ?? []).filter((effort) => effort !== "default"), ...(choice?.effort ? [choice.effort] : [])])];
  const loading: boolean = !!account && (options.loading || refresh.busy);
  const readingEfforts: boolean = !!model && (offered.loading || refresh.busy);
  return <div className={s.modelGrid}>
    <Select label="Provider" value={account || null} disabled={disabled || !available} placeholder={available ? "Choose a provider" : "Unavailable"}
      onValueChange={(next) => {
        if (next && next !== account) onChoice({ account: next, model: "", effort: null });
      }}
      options={accounts.filter((item) => (working.includes(item.id) && accountEnabled(item)) || item.id === account).map((item) => {
        const icon = <AiLogo logo={harnessLogo(item.connector)} />;
        return working.includes(item.id) && accountEnabled(item)
          ? { value: item.id, label: harnessName(item, accounts), icon }
          : { value: item.id, label: `${harnessName(item, accounts)} · ${accountEnabled(item) ? "Not logged in" : "Unavailable"}`, icon, disabled: true };
      })} />
    <div className={s.withButton}>
      {loading
        ? <TextField label="Model" leading={<Spinner />} value="" placeholder={`Reading models from ${current ? harnessName(current, accounts) : account}…`} readOnly />
        : <Combobox label="Model" value={model || null} disabled={disabled || !account} placeholder="Choose a model"
          onValueChange={(next) => { if (choice && next && next !== model) onChoice({ ...choice, model: next, effort: null }); }}
          options={models} />}
      <IconButton label="Read the models again" icon={<RefreshIcon />} disabled={disabled || !account || loading} onClick={() => void refresh.run()} />
    </div>
    {loading || readingEfforts
      ? <TextField label="Effort" leading={<Spinner />} value="" placeholder="Reading…" readOnly />
      : <Select label="Effort" value={choice?.effort ?? "default"} disabled={disabled || !model}
        onValueChange={(effort) => { if (choice) onChoice({ ...choice, effort: !effort || effort === "default" ? null : effort }); }}
        options={[{ value: "default", label: "Default" }, ...efforts.map((effort) => ({ value: effort, label: effort }))]} />}
  </div>;
}
