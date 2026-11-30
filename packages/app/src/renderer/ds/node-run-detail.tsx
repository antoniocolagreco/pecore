import type { ReactNode } from "react";
import { Button } from "./button";
import { Details } from "./data";
import { Card, EmptyState } from "./feedback";
import { FieldGroup } from "./field";
import { DefinitionIcon } from "./definition-icon";
import { Inline, Stack } from "./layout";

export type NodeRunDetailSummary = {
  title: string;
  duration: string;
  state: string;
  outcome: string | null;
  failure: string | null;
  waiting: string | null;
};

export type NodeRunDetailAttempt = {
  id: string;
  label: string;
  profile: string;
  model: string;
  tokens: string;
  cost: string;
  endReason: string;
};

export type NodeRunDetailLink = { id: string; label: string };
export type NodeRunDetailArtifact = { key: string; label: string };

export function NodeRunDetail({ summary, nodeName, icon, icons, connected, earlier, hasEarlier, earlierPages, onSelectRun, attempts, hasAttempts, attemptPages, artifacts, hasArtifacts, artifactPages, selectedArtifact, onSelectArtifact, artifactContent, log }: {
  summary: NodeRunDetailSummary;
  nodeName: string;
  icon?: string;
  icons: ReadonlyMap<string, string> | undefined;
  connected: boolean;
  earlier: NodeRunDetailLink[];
  hasEarlier: boolean;
  earlierPages: ReactNode;
  onSelectRun(id: string): void;
  attempts: NodeRunDetailAttempt[];
  hasAttempts: boolean;
  attemptPages: ReactNode;
  artifacts: NodeRunDetailArtifact[];
  hasArtifacts: boolean;
  artifactPages: ReactNode;
  selectedArtifact: string | null;
  onSelectArtifact(key: string): void;
  artifactContent?: ReactNode;
  log?: ReactNode;
}) {
  return (
    <Card title={summary.title} leading={<DefinitionIcon icons={icons} type="node" name={nodeName} selected={icon} />} headingLevel={2}>
      <Stack label="Node run detail">
        <Details>
          <dt>Duration</dt><dd>{summary.duration}</dd>
          <dt>State</dt><dd>{summary.state}</dd>
          {summary.outcome && <><dt>Outcome</dt><dd>{summary.outcome}</dd></>}
          {summary.failure && <><dt>Failure</dt><dd>{summary.failure}</dd></>}
          {summary.waiting && <><dt>Waiting</dt><dd>{summary.waiting}</dd></>}
        </Details>
        {hasEarlier && (
          <FieldGroup label="Earlier runs">
            <Inline>
              {earlier.map((entry) => (
                <Button key={entry.id} disabled={!connected} onClick={() => onSelectRun(entry.id)}>{entry.label}</Button>
              ))}
            </Inline>
            {earlierPages}
          </FieldGroup>
        )}
        <FieldGroup label="Attempts">
          {!hasAttempts ? <EmptyState title="No attempts for this run." /> : attempts.map((attempt) => (
            <FieldGroup key={attempt.id} label={attempt.label}>
              <Details>
                <dt>Profile</dt><dd>{attempt.profile}</dd>
                <dt>Model</dt><dd>{attempt.model}</dd>
                <dt>Tokens</dt><dd>{attempt.tokens}</dd>
                <dt>Cost</dt><dd>{attempt.cost}</dd>
                <dt>End reason</dt><dd>{attempt.endReason}</dd>
              </Details>
            </FieldGroup>
          ))}
          {attemptPages}
        </FieldGroup>
        {hasArtifacts && (
          <FieldGroup label="Artifacts">
            <Inline>
              {artifacts.map((entry) => (
                <Button key={entry.key} disabled={!connected} aria-pressed={entry.key === selectedArtifact} onClick={() => onSelectArtifact(entry.key)}>{entry.label}</Button>
              ))}
            </Inline>
            {artifactPages}
            {artifactContent}
          </FieldGroup>
        )}
        {log}
      </Stack>
    </Card>
  );
}
