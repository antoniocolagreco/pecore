import { agentKindColor, builtInAgentNames, defaultAgentId } from "@pecore/schemas";
import type { Node, NodeAgent } from "@pecore/schemas";
import type { CSSProperties, ReactNode } from "react";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { Badge, Card } from "../ds/feedback";
import { ClockIcon } from "../ds/icons";
import { Tooltip } from "../ds/overlay";
import { duration } from "./ui";
import s from "./NodeCard.module.css";

export type RecipeNodeKind = Node["kind"];
export type NodeWait = { intervalSec: number; timeoutSec: number };

export function nodeWait(value: unknown): NodeWait | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { intervalSec, timeoutSec } = value as Record<string, unknown>;
  return typeof intervalSec === "number" && typeof timeoutSec === "number" ? { intervalSec, timeoutSec } : undefined;
}

export function waitDescription(wait: NodeWait): string {
  return `Checks every ${duration(wait.intervalSec * 1000, "long")}, up to ${duration(wait.timeoutSec * 1000, "long")}`;
}

export const nodeKindLabels: Record<Node["kind"], string> = { agent: "Agent", command: "Command", human: "Human" };

export function recipeNodeKind(kind: unknown): RecipeNodeKind | undefined {
  if (kind === "agent" || kind === "command" || kind === "human") return kind;
  if (kind === "human-decision" || kind === "human-review") return "human";
  return undefined;
}

export type NodeAgentBadge = Pick<NodeAgent, "name" | "color">;

export function useNodeAgents(): NodeAgent[] | undefined {
  const catalog = useData(() => call("getAgents"), [], (event) => event.type === "configuration.changed" && event.kind === "agents");
  return catalog.data?.value.agents;
}

export function useDefaultNodeAgent(): NodeAgentBadge | undefined {
  return useNodeAgents()?.find(({ id }) => id === defaultAgentId);
}

export function RecipeNodeKindBadge({ kind, agent }: { kind: RecipeNodeKind; agent?: NodeAgentBadge }) {
  const label: string = kind === "agent" ? (agent?.name ?? builtInAgentNames.get(defaultAgentId)!) : nodeKindLabels[kind];
  const style: CSSProperties | undefined = kind === "agent" && agent && agent.color !== agentKindColor
    ? { "--recipe-node-kind": agent.color } as CSSProperties : undefined;
  return <span className={`${s.kindBadge} ${s[kind]}`} style={style} title={label}><Badge><span className={s.badgeLabel}>{label}</span></Badge></span>;
}

export function NodeCard({ icon, title, kind, badge, agent, wait }: { icon: ReactNode; title: string; kind?: RecipeNodeKind; badge?: ReactNode; agent?: NodeAgentBadge; wait?: NodeWait }) {
  const description: string | undefined = wait && waitDescription(wait);
  return <Card className={[s.card, kind && s[kind]].filter(Boolean).join(" ")}>
    {description && <Tooltip content={description} side="top">
      <span className={s.wait} aria-label={description} tabIndex={0}><ClockIcon size="xs" /></span>
    </Tooltip>}
    <span className={s.glyph}>{icon}</span>
    <strong title={title}><span>{title}</span></strong>
    {(badge || kind) && <div className={s.kind}>{badge ?? (kind && <RecipeNodeKindBadge kind={kind} agent={agent} />)}</div>}
  </Card>;
}

export function BoundaryCard({ boundary }: { boundary: "start" | "end" }) {
  return <Card className={`${s.boundary} ${s[boundary]}`}>
    <strong>{boundary === "start" ? "Start" : "End"}</strong>
  </Card>;
}
