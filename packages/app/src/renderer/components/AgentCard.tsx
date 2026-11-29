import { agentKindColor, builtInAgentNames, defaultAgentId, displayName, harnessLogo, harnesses, modelLogo, modelName, providerLogo } from "@pecore/schemas";
import type { ModelAccount, NodeAgent } from "@pecore/schemas";
import type { CSSProperties } from "react";
import { Link } from "react-router";
import { Card, Badge } from "../ds/feedback";
import { LockIcon, SparkIcon } from "../ds/icons";
import { AiLogo } from "./AiLogo";
import s from "./AgentCard.module.css";

export function AgentCard({ agent, account, names, to, unavailable = false }: {
  agent: NodeAgent;
  account?: ModelAccount;
  names?: Record<string, string>;
  to?: string;
  unavailable?: boolean;
}) {
  const harness: string = harnesses.find(({ id }) => id === account?.connector)?.name ?? (account ? displayName(account.connector) : "Not set");
  const model: string | undefined = agent.model?.model;
  const provider: string | undefined = model?.includes("/") ? model.split("/")[0] : account?.provider;
  const toolLogo = harnessLogo(account?.connector ?? "");
  const pictureLogo = modelLogo(model ?? "", toolLogo);
  const providerKey: string = (provider ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const connectorKey: string = (account?.connector ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const companyLogo = providerLogo(provider ?? "") ?? (providerKey !== "" && providerKey === connectorKey ? toolLogo : null);
  const color: string = agent.id === defaultAgentId && agent.color === agentKindColor ? "var(--agent-kind-color)" : agent.color;
  const style: CSSProperties = { "--agent-color": color } as CSSProperties;
  const protectedAgent: boolean = builtInAgentNames.has(agent.id);
  const protectionLabel: string = "Cannot be deleted";
  const contents = <Card className={s.card}>
    <header className={s.header}>
      <h2 title={agent.name}>{agent.name}</h2>
      <div className={s.marks}>
        {unavailable && <Badge>Unavailable</Badge>}
        {protectedAgent && <span className={s.lock} role="img" aria-label={protectionLabel} title={protectionLabel}><LockIcon size="md" /></span>}
      </div>
    </header>
    <div className={s.art}>
      <div className={s.emblem} aria-hidden="true">{pictureLogo ? <AiLogo logo={pictureLogo} size="md" /> : <SparkIcon size="md" />}</div>
    </div>
    <div className={s.details}>
      <dl className={s.settings}>
        <dt>Harness</dt><dd className={s.withLogo}><AiLogo logo={toolLogo} size="sm" />{harness}</dd>
        <dt>Provider</dt><dd className={s.withLogo}><AiLogo logo={companyLogo} size="sm" />{provider ? displayName(provider) : "Not set"}</dd>
        <dt>Model</dt><dd title={model}>{model ? modelName(model, names?.[model]) : "Not set"}</dd>
        <dt>Effort</dt><dd>{agent.model ? agent.model.effort ? displayName(agent.model.effort) : "Default" : "Not set"}</dd>
      </dl>
      <dl className={s.context}>
        <div><dt>Idle compaction</dt><dd>{agent.compaction.auto / 1024}K tokens</dd></div>
        <div><dt>Maximum context</dt><dd>{agent.compaction.max / 1024}K tokens</dd></div>
      </dl>
    </div>
  </Card>;

  return to
    ? <Link className={s.entry} style={style} to={to} aria-label={protectedAgent ? `${agent.name}, ${protectionLabel}` : agent.name}>{contents}</Link>
    : <div className={s.entry} style={style}>{contents}</div>;
}
