import { ApiError } from "@pecore/schemas";
import type { Artifact, AttemptView, JobDetail, JobView as Job, NodeRunView, WhyReason } from "@pecore/schemas";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { artifactKey, ArtifactLoader, diffFiles, latestAnalysis, readArtifact, useDelivery } from "../components/ArtifactView";
import { projectChatQuestionLink } from "../components/chatLinks";
import { PullRequestLink } from "../ds/artifacts";
import { isFinal, JobControls } from "../components/JobControls";
import { useRecipe } from "../components/useRecipe";
import { useDefinitionIcons } from "../components/useDefinitionIcons";
import { useNodeAgents } from "../components/useNodeAgents";
import { JobGraph, latestRuns } from "../ds/job-graph";
import { NodeRunDetail } from "../components/NodeRunDetail";
import { jobState, reasonLabel, StateLabel } from "../ds/states";
import { duration, time } from "../ds/format";
import { useToastMessage, useToastMessages } from "../ds/overlay";
import type { ToastMessage } from "../ds/overlay";
import { Page } from "../components/Page";
import { useViewState } from "../components/useViewState";
import { Button } from "../ds/button";
import { Item, ItemList, Tabs, TextTable } from "../ds/data";
import { Badge, Card, EmptyState, ErrorText, Section, Spinner } from "../ds/feedback";
import { FieldGroup } from "../ds/field";
import { ArrowRightIcon, BranchIcon, FolderIcon } from "../ds/icons";
import { Inline, Split, Stack } from "../ds/layout";
import { IconText, Text } from "../ds/text";

type Tab = "graph" | "history" | "request";
type HistoryEntry = { run: NodeRunView; attempt: AttemptView | null; index: number };
const historyPageSize: number = 40;

function deliveredBranch(runs: NodeRunView[], snapshot: ReturnType<typeof useRecipe>["data"]): boolean {
  return runs.some(({ node, outcome }) => {
    if (outcome !== "success") return false;
    const use: string | undefined = snapshot?.recipe.nodes[node]?.use;
    const definition = use ? snapshot?.definitions.get(use) : undefined;
    return use === "open-pr" && definition?.kind === "command" && !!definition.account && definition.outputs.success === undefined;
  });
}

function reasonTarget(reason: WhyReason, projectId: string): string | null {
  if (reason.queueItemId && reason.queueKind === "agent-question") return reason.queueEscalated ? projectChatQuestionLink(projectId, reason.queueItemId) : null;
  if (reason.queueItemId) return `/notifications/${encodeURIComponent(reason.queueItemId)}`;
  if (reason.account || reason.reason === "auth") {
    const query = new URLSearchParams({ section: "accounts" });
    if (reason.account) query.set("account", reason.account);
    return `/settings?${query}`;
  }
  return reason.jobId ? `/jobs/${encodeURIComponent(reason.jobId)}` : null;
}

function reasonText(reason: WhyReason): string {
  return reason.until === null ? reason.text : `${reason.text}${reason.reason === "node_wait" ? "" : " until"} ${time(reason.until)}`;
}

function Result({ detail, definitions }: { detail: JobDetail; definitions: ReturnType<typeof useRecipe>["data"] }) {
  const connected: boolean = useConnected();
  const [patchOpen, setPatchOpen] = useViewState("job.result.diff", false);
  const [fileLimit, setFileLimit] = useViewState("job.result.fileLimit", 40);
  const { job, artifacts, nodeRuns } = detail;
  const diff: Artifact | undefined = artifacts.findLast((artifact) => artifact.type === "diff");
  const risk: Artifact | undefined = latestAnalysis(artifacts, diff?.filesHash ?? null);
  const review: Artifact | undefined = artifacts.findLast((artifact) => artifact.type === "code_review");
  const files = useData(async () => diff ? diffFiles((await readArtifact(diff)).content) : null, [diff && artifactKey(diff), diff?.sha256]);
  const delivered = useDelivery(artifacts);
  const last: NodeRunView | undefined = nodeRuns.at(-1);
  const branchDelivered: boolean = deliveredBranch(nodeRuns, definitions);
  const outcome: string | null = job.failureReason ? reasonLabel(job.failureReason)
    : job.state === "stopped" ? null : last?.outcome ?? (last?.failureReason ? reasonLabel(last.failureReason) : null);
  const checks: NodeRunView[] = [...latestRuns(nodeRuns).values()].filter((run) => {
    const use: string | undefined = definitions?.recipe.nodes[run.node]?.use;
    const node = use ? definitions?.definitions.get(use) : undefined;
    return node?.kind === "command" && node.outcomes.some((outcome) => outcome === "success");
  });
  return (
    <Section title="Result">
        <Inline><StateLabel info={{ ...jobState(job), detail: null }} />{outcome && <Badge>{outcome}</Badge>}</Inline>
        {diff && (
          <FieldGroup label="Files changed" error={files.error?.message}>
            {files.data?.length === 0 && <Text tone="muted">No changed files in the diff.</Text>}
            {!!files.data?.length && <ItemList label="Files changed">
              {files.data.slice(0, fileLimit).map((name) => <Item key={name} title={<Text mono size="sm">{name}</Text>} />)}
            </ItemList>}
            <Inline>
              {!!files.data && files.data.length > fileLimit && <Button disabled={!connected} onClick={() => setFileLimit(fileLimit + 40)}>Show more</Button>}
              <Button disabled={!connected} onClick={() => setPatchOpen(!patchOpen)} aria-expanded={patchOpen}>Diff</Button>
            </Inline>
            {patchOpen && <ArtifactLoader scope="result" artifact={diff} analysis={risk} />}
          </FieldGroup>
        )}
        {!!checks.length && <FieldGroup label="Checks">
          <ItemList label="Checks">{checks.map((run) => <Item key={run.node} title={run.node} detail={run.outcome ?? run.failureReason ?? run.state} />)}</ItemList>
        </FieldGroup>}
        {review && <FieldGroup label="Latest code review"><ArtifactLoader scope="result" artifact={review} /></FieldGroup>}
        {(delivered.data || branchDelivered) && <FieldGroup label="Delivery">{delivered.data ? <PullRequestLink url={delivered.data} linked={connected} /> : <Text mono>{job.branch}</Text>}</FieldGroup>}
        <ErrorText error={delivered.error} />
    </Section>
  );
}

function History({ detail, selected, onSelect }: { detail: JobDetail; selected: string | null; onSelect(id: string): void }) {
  const connected: boolean = useConnected();
  const [page, setPage] = useViewState("job.history.page", 0);
  const attemptsByRun = new Map<string, AttemptView[]>();
  for (const attempt of detail.attempts) {
    const entries: AttemptView[] = attemptsByRun.get(attempt.nodeRunId) ?? [];
    entries.push(attempt);
    attemptsByRun.set(attempt.nodeRunId, entries);
  }
  const entries: HistoryEntry[] = detail.nodeRuns.flatMap<HistoryEntry>((run) => {
    const attempts: AttemptView[] | undefined = attemptsByRun.get(run.id);
    return attempts?.length ? attempts.map((attempt, index) => ({ run, attempt, index })) : [{ run, attempt: null, index: 0 }];
  });
  if (!entries.length) return <EmptyState title="No runs yet." />;
  const now: number = Date.now();
  return (
    <Stack>
      <TextTable hover>
        <thead><tr><th>Node</th><th>Attempt</th><th>Outcome</th><th>Duration</th><th>Failure reason</th></tr></thead>
        <tbody>{entries.slice(page * historyPageSize, (page + 1) * historyPageSize).map(({ run, attempt, index }) => {
          const start: number | null = attempt?.startedAt ?? run.startedAt;
          const end: number | null = attempt ? attempt.endedAt : run.endedAt;
          return (
            <tr key={attempt?.id ?? run.id}>
              <td><Button variant="link" disabled={!connected} aria-pressed={run.id === selected} onClick={() => onSelect(run.id)}>{run.node} · Round {run.round}</Button></td>
              <td>{attempt ? index + 1 : "—"}</td>
              <td>{run.outcome ?? run.state}{attempt?.endReason && ` · ${attempt.endReason}`}</td>
              <td>{start === null ? "—" : duration((end ?? now) - start)}</td>
              <td>{reasonLabel(run.failureReason) ?? "—"}</td>
            </tr>
          );
        })}</tbody>
      </TextTable>
      {entries.length > historyPageSize && (
        <Inline>
          <Button disabled={!connected || page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button disabled={!connected || (page + 1) * historyPageSize >= entries.length} onClick={() => setPage(page + 1)}>Show more</Button>
        </Inline>
      )}
    </Stack>
  );
}

function GraphContent({ snapshot, runs, selection, onSelect }: {
  snapshot: NonNullable<ReturnType<typeof useRecipe>["data"]>;
  runs: NodeRunView[];
  selection: string | null;
  onSelect(id: string): void;
}) {
  const connected: boolean = useConnected();
  const icons = useDefinitionIcons();
  const agents = useNodeAgents();
  return <JobGraph recipe={snapshot.recipe} definitions={snapshot.definitions} runs={runs} selected={selection} onSelect={onSelect}
    connected={connected} icons={icons.data} agents={agents} />;
}

function Graph({ snapshot, error, runs, selection, onSelect }: {
  snapshot: ReturnType<typeof useRecipe>["data"];
  error: Error | null;
  runs: NodeRunView[];
  selection: string | null;
  onSelect(id: string): void;
}) {
  return (
    <Stack>
      {snapshot
        ? <GraphContent snapshot={snapshot} runs={runs} selection={selection} onSelect={onSelect} />
        : !error && <Spinner />}
      <ErrorText error={error} />
    </Stack>
  );
}

function Loaded({ detail, error, reasons, whyError, reload }: { detail: JobDetail; error: Error | null; reasons: WhyReason[]; whyError: Error | null; reload(): void }) {
  const connected: boolean = useConnected();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const { job, nodeRuns, artifacts } = detail;
  const [tab, setTab] = useViewState<Tab>("job.tab", "graph");
  const [selection, setSelection] = useViewState<string | null>("job.selection", null);
  const firstBase = useRef<string | null>(job.base);
  const firstTarget = useRef<string>(job.target);
  const checked = useRef<boolean>(false);
  const [mergeStatus, setMergeStatus] = useState<string | null>(null);
  useEffect(() => {
    if (firstBase.current === null && job.base !== null) firstBase.current = job.base;
  }, [job.base]);
  const baseChanged: boolean = (firstBase.current !== null && job.base !== null && job.base !== firstBase.current) || job.target !== firstTarget.current ||
    (job.parentJobId === null && job.target !== job.baseBranch);
  const recipe = useRecipe(job);
  const delivery = useDelivery(artifacts);
  const branchDelivered: boolean = deliveredBranch(nodeRuns, recipe.data);
  const canCheck: boolean = job.mergedAt === null && Boolean(delivery.data || branchDelivered);
  const merge = useAction(async (manual: boolean) => {
    setMergeStatus(null);
    const result = await call("checkMerge", { params: { id: job.id } });
    if (manual && !result.merged) setMergeStatus("Merge not detected.");
    reload();
  });
  useEffect(() => {
    if (!connected || !canCheck || checked.current) return;
    checked.current = true;
    void merge.run(false);
  }, [connected, canCheck]);
  const selected: NodeRunView | undefined = selection ? nodeRuns.find((run) => run.id === selection) : undefined;
  const selectedNodeName: string | undefined = selected ? recipe.data?.recipe.nodes[selected.node]?.use : undefined;
  const info = jobState(job);
  const graph = <Graph snapshot={recipe.data} error={recipe.error} runs={nodeRuns} selection={selection} onSelect={setSelection} />;
  useToastMessage(mergeStatus ? { id: `job-merge:${job.id}`, title: "Merge check", description: mergeStatus, tone: "accent" } : null);
  useToastMessage(merge.error ? {
    id: `job-merge-error:${job.id}`, title: "Could not check the merge",
    description: merge.error, tone: "danger", timeout: 0,
  } : null);
  useToastMessage(baseChanged ? {
    id: `job-base:${job.id}`, title: "Base changed",
    description: `Base changed to ${job.base ?? job.target} on ${job.target}.`, tone: "accent", timeout: 0,
  } : null);
  useToastMessages(reasons.map((reason): ToastMessage => ({
    id: `job-wait:${job.id}:${reason.reason}:${reason.nodeRunId ?? ""}`,
    title: job.state === "stopped" ? "Agent unavailable" : "Why it is waiting",
    description: reasonText(reason), tone: "warning", timeout: 0,
    action: reasonTarget(reason, job.projectId) && connected ? {
      label: "Open", onClick: () => void navigate(reasonTarget(reason, job.projectId)!),
    } : undefined,
  })));
  return (
    <Page
      title={job.title}
      actions={<>
        {canCheck && <Button disabled={!connected || merge.busy} onClick={() => void merge.run(true)}>Check merge</Button>}
        <JobControls job={job} />
      </>}
    >
      <Inline>
        <StateLabel info={info} />
        <IconText icon={<FolderIcon />} tone="muted">{job.projectId}</IconText>
        <Inline><Badge><BranchIcon />{job.branch}</Badge><ArrowRightIcon size="xs" /><Badge><BranchIcon />{job.target}</Badge></Inline>
        {job.mergedAt !== null && <Badge tone="success">Merged</Badge>}
      </Inline>
      <ErrorText error={error} />
      <ErrorText error={whyError} />
      {isFinal(job) && <Result detail={detail} definitions={recipe.data} />}
      <Split aside={selected && <NodeRunDetail key={selected.id} detail={detail} run={selected} nodeName={selectedNodeName ?? selected.node}
          icon={selectedNodeName ? recipe.data?.definitions.get(selectedNodeName)?.icon : undefined} onSelect={setSelection} />}>
        <Card padded>
          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value as Tab)}
            tabs={[
              { value: "graph", label: "Graph", content: graph },
              { value: "history", label: "History", content: <History detail={detail} selected={selection} onSelect={setSelection} /> },
              { value: "request", label: "Request", content: <Stack><Text>{detail.request}</Text>{artifacts.filter(({ type }) => type === "attachment").map((artifact) => <Text key={artifactKey(artifact)}>{artifact.name}</Text>)}</Stack> },
            ]}
          />
        </Card>
      </Split>
    </Page>
  );
}

function JobLoader({ id }: { id: Job["id"] }) {
  const detail = useData(() => call("getJob", { params: { id } }), [id], (m) => (m.type === "job.updated" || m.type === "node_run.updated") && m.jobId === id);
  const why = useData(() => call("whyJob", { params: { id } }), [id], (m) => (m.type === "job.updated" || m.type === "node_run.updated") && m.jobId === id);
  if (detail.error instanceof ApiError && detail.error.status === 404) return <Page title="Job"><EmptyState title="Job not found." /></Page>;
  return detail.data
    ? <Loaded detail={detail.data} error={detail.error} whyError={why.error} reasons={why.data?.reasons ?? []} reload={detail.reload} />
    : <Page title="Job"><ErrorText error={detail.error} />{detail.loading && <EmptyState title="Loading job…" />}</Page>;
}

export function JobView() {
  const { id } = useParams();
  return id ? <JobLoader key={id} id={id} /> : <Page title="Job"><EmptyState title="Job not found." /></Page>;
}
