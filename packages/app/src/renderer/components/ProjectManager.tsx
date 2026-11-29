import { hueVar } from "@pecore/schemas";
import type { ProjectManagerIdentity } from "@pecore/schemas";
import { Avatar } from "../ds/data";
import { SparkIcon } from "../ds/icons";

export function ProjectManagerAvatar({ pm, compact = false }: { pm: ProjectManagerIdentity; compact?: boolean }) {
  return <Avatar color={hueVar(pm.color)} compact={compact}>{pm.name.slice(0, 1).toUpperCase()}</Avatar>;
}

export function AssistantAvatar({ compact = false }: { compact?: boolean }) {
  return <Avatar color="var(--accent)" compact={compact}><SparkIcon /></Avatar>;
}
