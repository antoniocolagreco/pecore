import { builtInAgentNames, defaultAgentColor, defaultAgentId, hueVar } from "@pecore/schemas";
import type { Node, NodeAgent } from "@pecore/schemas";
import type { CSSProperties, ReactNode } from "react";
import { IconTile } from "./data";
import { Badge, Card } from "./feedback";
import { ClockIcon, FinishIcon, StartIcon } from "./icons";
import { Tooltip } from "./overlay";
import { duration } from "./format";
import s from "./node-card.module.css";

export type WorkflowNodeKind = Node["kind"];
export type NodeWait = { intervalSec: number; timeoutSec: number };

export function nodeWait(value: unknown): NodeWait | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { intervalSec, timeoutSec } = value as Record<string, unknown>;
  return typeof intervalSec === "number" && typeof timeoutSec === "number" ? { intervalSec, timeoutSec } : undefined;
}

function waitDescription(wait: NodeWait): string {
  return `Checks every ${duration(wait.intervalSec * 1000, "long")}, up to ${duration(wait.timeoutSec * 1000, "long")}`;
}

export const nodeKindLabels: Record<Node["kind"], string> = { agent: "Agent", command: "Command", human: "Human" };

export function workflowNodeKind(kind: unknown): WorkflowNodeKind | undefined {
  if (kind === "agent" || kind === "command" || kind === "human") return kind;
  if (kind === "human-decision" || kind === "human-review") return "human";
  return undefined;
}

export type NodeAgentBadge = Pick<NodeAgent, "name" | "color">;

export function WorkflowNodeKindBadge({ kind, agent }: { kind: WorkflowNodeKind; agent?: NodeAgentBadge }) {
  const label: string = kind === "agent" ? agent?.name ?? builtInAgentNames.get(defaultAgentId)! : nodeKindLabels[kind];
  const color: string | undefined = kind === "agent" ? hueVar(agent?.color ?? defaultAgentColor) : undefined;
  const style: CSSProperties | undefined = color ? { "--badge-kind-color": color } as CSSProperties : undefined;
  return <span className={`${s.kindBadge} ${s[kind]}`} style={style} title={label}><Badge><span className={s.badgeLabel}>{label}</span></Badge></span>;
}

export function NodeCard({ icon, title, kind, badge, agent, accentStripe, wait }: { icon: ReactNode; title: string; kind?: WorkflowNodeKind; badge?: ReactNode; agent?: NodeAgentBadge; accentStripe?: boolean; wait?: NodeWait }) {
  const description: string | undefined = wait && waitDescription(wait);
  return <Card className={[s.card, kind && s[kind], accentStripe && s.accentStripe].filter(Boolean).join(" ")}>
    {description && <Tooltip content={description} side="top">
      <span className={s.wait} aria-label={description} tabIndex={0}><ClockIcon size="md" /></span>
    </Tooltip>}
    <span className={s.glyph}>{icon}</span>
    <strong title={title}><span>{title}</span></strong>
    {(badge || kind) && <div className={s.kind}>{badge ?? (kind && <WorkflowNodeKindBadge kind={kind} agent={agent} />)}</div>}
  </Card>;
}

export function BoundaryCard({ boundary }: { boundary: "start" | "end" }) {
  const icon: ReactNode = boundary === "start" ? <StartIcon size="md" /> : <FinishIcon size="md" />;
  return <NodeCard icon={<IconTile size="md">{icon}</IconTile>} title={boundary === "start" ? "Start" : "End"} accentStripe />;
}
