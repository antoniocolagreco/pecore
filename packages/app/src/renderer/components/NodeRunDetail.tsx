import { useEffect, useState } from "react";
import { builtInAgentNames } from "@pecore/schemas";
import type { Artifact, AttemptView, JobDetail, NodeRunView } from "@pecore/schemas";
import { useConnected } from "../api/live";
import { artifactKey, ArtifactLoader, latestCodeReview } from "./ArtifactView";
import { useDefinitionIcons } from "./useDefinitionIcons";
import type { NodeRunDetailArtifact, NodeRunDetailAttempt } from "../ds/node-run-detail";
import { NodeRunDetail as NodeRunDetailView } from "../ds/node-run-detail";
import { LogView } from "./LogView";
import { duration } from "../ds/format";
import { useViewState } from "./useViewState";
import { Button } from "../ds/button";
import { Inline } from "../ds/layout";
import { reasonLabel } from "../ds/states";

const pageSize: number = 25;

function Pages({ page, count, onChange }: { page: number; count: number; onChange(page: number): void }) {
  const connected: boolean = useConnected();
  if (count <= pageSize) return null;
  return (
    <Inline>
      <Button disabled={!connected || page === 0} onClick={() => onChange(page - 1)}>Previous</Button>
      <Button disabled={!connected || (page + 1) * pageSize >= count} onClick={() => onChange(page + 1)}>Show more</Button>
    </Inline>
  );
}

export function NodeRunDetail({ detail, run, nodeName, icon, onSelect }: {
  detail: JobDetail; run: NodeRunView; nodeName: string; icon?: string; onSelect(id: string): void;
}) {
  const connected: boolean = useConnected();
  const icons = useDefinitionIcons();
  const [selected, setSelected] = useViewState<string | null>(`run.artifact:${run.id}`, null);
  const [attemptPage, setAttemptPage] = useViewState(`run.attemptPage:${run.id}`, 0);
  const [runPage, setRunPage] = useViewState(`run.runPage:${run.id}`, 0);
  const [artifactPage, setArtifactPage] = useViewState(`run.artifactPage:${run.id}`, 0);
  const [now, setNow] = useState<number>(Date.now);
  useEffect(() => {
    if (run.endedAt !== null || run.startedAt === null) return;
    const timer: ReturnType<typeof setInterval> = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [run.startedAt, run.endedAt]);
  const attempts: AttemptView[] = detail.attempts.filter((attempt) => attempt.nodeRunId === run.id);
  const latest: AttemptView | undefined = attempts.at(-1);
  const newest: AttemptView[] = attempts.toReversed();
  const index: number = detail.nodeRuns.findIndex((entry) => entry.id === run.id);
  const earlier: NodeRunView[] = detail.nodeRuns.slice(0, index).filter((entry) => entry.node === run.node).toReversed();
  const artifactRun: string | undefined = run.id.split("/")[1]?.replace("#", "-");
  const artifacts: Artifact[] = detail.artifacts.filter((artifact) => artifact.run === artifactRun);
  const artifact: Artifact | undefined = artifacts.find((entry) => artifactKey(entry) === selected);
  const review: Artifact | undefined = artifact?.type === "diff" ? latestCodeReview(detail.artifacts, artifact.filesHash) : undefined;
  const earlierPage: NodeRunView[] = earlier.slice(runPage * pageSize, (runPage + 1) * pageSize);
  const attemptItems: NodeRunDetailAttempt[] = newest.slice(attemptPage * pageSize, (attemptPage + 1) * pageSize).map((attempt, offset) => ({
    id: attempt.id,
    label: `Attempt ${attempts.length - attemptPage * pageSize - offset}`,
    profile: builtInAgentNames.get(attempt.profile?.split(":", 1)[0] ?? "") ?? attempt.profile ?? "—",
    model: attempt.model ?? "—",
    tokens: `${attempt.tokens.input.toLocaleString()} in · ${attempt.tokens.output.toLocaleString()} out · ${attempt.tokens.cacheRead.toLocaleString()} cache read · ${attempt.tokens.cacheWrite.toLocaleString()} cache write`,
    cost: attempt.cost === null ? "—" : `$${attempt.cost.toLocaleString(undefined, { maximumFractionDigits: 6 })}`,
    endReason: attempt.endReason ?? "—",
  }));
  const artifactItems: NodeRunDetailArtifact[] = artifacts
    .slice(artifactPage * pageSize, (artifactPage + 1) * pageSize)
    .map((entry) => ({ key: artifactKey(entry), label: entry.type }));
  return (
    <NodeRunDetailView
      summary={{
        title: `${run.node} · Round ${run.round}`,
        duration: run.startedAt === null ? "—" : duration((run.endedAt ?? now) - run.startedAt),
        state: run.state,
        outcome: run.outcome,
        failure: run.failureReason ? reasonLabel(run.failureReason) : null,
        waiting: run.waitingReason ? reasonLabel(run.waitingReason, run.resetAt) : null,
      }}
      nodeName={nodeName}
      icon={icon}
      icons={icons.data}
      connected={connected}
      earlier={earlierPage.map((entry) => ({ id: entry.id, label: `Round ${entry.round} · ${entry.outcome ?? entry.state}` }))}
      hasEarlier={earlier.length > 0}
      earlierPages={<Pages page={runPage} count={earlier.length} onChange={setRunPage} />}
      onSelectRun={onSelect}
      attempts={attemptItems}
      hasAttempts={attempts.length > 0}
      attemptPages={<Pages page={attemptPage} count={attempts.length} onChange={setAttemptPage} />}
      artifacts={artifactItems}
      hasArtifacts={artifacts.length > 0}
      artifactPages={<Pages page={artifactPage} count={artifacts.length} onChange={setArtifactPage} />}
      selectedArtifact={selected}
      onSelectArtifact={(key) => setSelected(key === selected ? null : key)}
      artifactContent={artifact && <ArtifactLoader key={artifactKey(artifact)} artifact={artifact} review={review} />}
      log={latest && <LogView key={latest.id} attemptId={latest.id} running={run.state === "running" && latest.endedAt === null} />}
    />
  );
}
