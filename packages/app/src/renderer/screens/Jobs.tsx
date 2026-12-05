import { useEffect, useState } from "react";
import type { JobView } from "@pecore/schemas";
import { useNavigate, useSearchParams } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { projectChatQuestionLink } from "../components/chatLinks";
import { isFinal, JobControls } from "../components/JobControls";
import { jobState, needsYou, reasonLabel, StateLabel } from "../ds/states";
import { dateTime, duration } from "../components/ui";
import { ErrorText } from "../ds/feedback";
import { Page } from "../components/Page";
import { useViewState } from "../components/useViewState";
import { Button, IconButton } from "../ds/button";
import { IndentedCell, TextTable } from "../ds/data";
import { Card, EmptyState, Skeleton } from "../ds/feedback";
import { SearchField } from "../ds/field";
import { ChevronDownIcon } from "../ds/icons";
import { Toolbar } from "../ds/layout";
import { Select } from "../ds/select";
import { VisuallyHidden } from "../ds/text";
import { Segmented } from "../ds/values";

const labels: string[] = ["Working", "Needs you", "Waiting", "Queued", "Paused", "Success", "Not delivered", "Failed", "Stopped"];
const pageSize: number = 30;
type ArchiveFilter = "false" | "true" | "all";
type JobRow = { job: JobView; depth: number; hasChildren: boolean };

export function useJobs(archived: ArchiveFilter, project: string | null) {
  return useData(
    () => call("listJobs", { query: { project: project ?? undefined, archived: archived === "all" ? undefined : archived } }),
    [archived, project],
    (m) => m.type === "project.updated" || (m.type === "job.updated" && (!project || m.projectId === project)),
  );
}

function treeRows(jobs: JobView[], collapsed: ReadonlySet<string>): JobRow[] {
  const sorted: JobView[] = [...jobs].sort((a, b) => b.updatedAt - a.updatedAt);
  const ids = new Set<string>(sorted.map((job) => job.id));
  const children = new Map<string | null, JobView[]>();
  for (const job of sorted) {
    const parent: string | null = job.parentJobId && ids.has(job.parentJobId) ? job.parentJobId : null;
    const siblings: JobView[] = children.get(parent) ?? [];
    siblings.push(job);
    children.set(parent, siblings);
  }
  const rows: JobRow[] = [];
  const pending: { job: JobView; depth: number }[] = (children.get(null) ?? []).toReversed().map((job) => ({ job, depth: 0 }));
  while (pending.length > 0) {
    const entry = pending.pop()!;
    const nested: JobView[] = children.get(entry.job.id) ?? [];
    rows.push({ ...entry, hasChildren: nested.length > 0 });
    if (!collapsed.has(entry.job.id)) {
      for (const job of nested.toReversed()) pending.push({ job, depth: entry.depth + 1 });
    }
  }
  return rows;
}

function Row({ row, factory, project, collapsed, toggle, now }: { row: JobRow; factory: boolean; project: boolean; collapsed: boolean; toggle(): void; now: number }) {
  const { job, depth, hasChildren } = row;
  const connected: boolean = useConnected();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const detail = useData(
    () => call("getJob", { params: { id: job.id } }),
    [job.id],
    (m) => (m.type === "node_run.updated" || m.type === "job.updated") && m.jobId === job.id,
  );
  const runs = detail.data?.nodeRuns;
  const current = runs?.findLast((run) => run.state === "running" || run.state === "waiting" || run.state === "pending") ?? runs?.at(-1);
  const last = runs?.findLast((run) => run.outcome !== null);
  const info = jobState(job);
  const open = useAction(async () => {
    let to: string = `/jobs/${encodeURIComponent(job.id)}`;
    if (factory && needsYou(job)) {
      if (job.waitingReason === "auth") to = "/settings?section=accounts";
      else if (job.waitingReason === "parent_failed" && job.parentJobId) to = `/jobs/${encodeURIComponent(job.parentJobId)}`;
      else {
        const { reasons } = await call("whyJob", { params: { id: job.id } });
        const reason = reasons.find((entry) => entry.queueItemId);
        const item: string | null | undefined = reason?.queueItemId;
        if (item && reason?.queueKind === "agent-question" && reason.queueEscalated) to = projectChatQuestionLink(job.projectId, item);
        else if (item) to = `/notifications/${encodeURIComponent(item)}`;
      }
    }
    await navigate(to);
  });
  const openRow = () => { if (connected && !open.busy) void open.run(); };
  return (
    <tr onClick={openRow}>
      <IndentedCell depth={depth}>
        {!factory && hasChildren && (
          <IconButton size="sm" label={collapsed ? "Expand stacked jobs" : "Collapse stacked jobs"} aria-expanded={!collapsed} disabled={!connected} icon={<ChevronDownIcon style={collapsed ? { rotate: "-90deg" } : undefined} />} onClick={(event) => { event.stopPropagation(); toggle(); }} />
        )}
        <Button variant="link" disabled={!connected || open.busy} onClick={(event) => { event.stopPropagation(); openRow(); }}>{job.title}</Button>
        <ErrorText error={open.error ?? detail.error} />
      </IndentedCell>
      {project && <td>{job.projectId}</td>}
      <td><StateLabel info={{ ...info, detail: job.state === "paused" ? info.detail : null }} /></td>
      <td>{isFinal(job) ? (job.failureReason ? reasonLabel(job.failureReason) : job.state === "stopped" ? null : last?.outcome) ?? "—" : current?.node ?? (detail.loading ? "…" : "—")}</td>
      <td>{job.state !== "paused" ? reasonLabel(job.waitingReason, current?.state === "waiting" ? current.resetAt : null) ?? "—" : "—"}</td>
      {!factory && <><td>{duration((isFinal(job) ? job.updatedAt : now) - job.createdAt)}</td><td>{dateTime(job.updatedAt)}</td></>}
      <td><JobControls job={job} compact /></td>
    </tr>
  );
}

export function JobTable({ jobs, factory = false, project = true, loading, empty, filterKey = "" }: { jobs: JobView[]; factory?: boolean; project?: boolean; loading: boolean; empty?: string; filterKey?: string }) {
  const connected: boolean = useConnected();
  const [collapsed, setCollapsed] = useViewState<ReadonlySet<string>>(`jobTable.collapsed:${filterKey}`, () => new Set<string>());
  const [page, setPage] = useViewState(`jobTable.page:${filterKey}`, 0);
  const [now, setNow] = useState<number>(Date.now);
  useEffect(() => {
    if (factory) return;
    const timer: ReturnType<typeof setInterval> = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [factory]);
  const rows: JobRow[] = treeRows(jobs, collapsed);
  const currentPage: number = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const headings: string[] = ["Title", ...(project ? ["Project"] : []), "State", factory ? "Node" : "Node or outcome", "Waiting reason", ...(factory ? [] : ["Duration", "Updated"]), "Actions"];
  return (
    <Card padded={false} footer={rows.length > pageSize && <>
      <Button disabled={!connected || currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
      <Button disabled={!connected || (currentPage + 1) * pageSize >= rows.length} onClick={() => setPage(currentPage + 1)}>Show more</Button>
    </>}>
      <TextTable hover>
          <thead><tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
          <tbody>
            {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((row) => (
              <Row key={row.job.id} row={row} factory={factory} project={project} now={now} collapsed={collapsed.has(row.job.id)} toggle={() => {
                const next = new Set<string>(collapsed);
                if (next.has(row.job.id)) next.delete(row.job.id);
                else next.add(row.job.id);
                setCollapsed(next);
              }} />
            ))}
            {rows.length === 0 && loading && [0, 1, 2].map((index) => (
              <tr key={index} aria-hidden="true">{headings.map((heading) => <td key={heading}><Skeleton width="60%" height={12} /></td>)}</tr>
            ))}
          </tbody>
      </TextTable>
      {rows.length === 0 && (loading ? <VisuallyHidden role="status">Loading jobs…</VisuallyHidden> : <EmptyState title={empty ?? (factory ? "No active jobs." : "No jobs match these filters.")} />)}
    </Card>
  );
}

export function Jobs() {
  const connected: boolean = useConnected();
  const [query, setQuery] = useSearchParams();
  const label: string = query.get("label") ?? "";
  const project: string | null = query.get("project");
  const [archived, setArchived] = useViewState<ArchiveFilter>("jobs.archived", "false");
  const [search, setSearch] = useViewState("jobs.search", "");
  const jobs = useJobs(archived, project);
  const projects = useData(() => call("listProjects"), [], (m) => m.type === "project.updated");
  const setFilter = (name: string, value: string | null): void => {
    const next = new URLSearchParams(query);
    if (value && value !== "all") next.set(name, value);
    else next.delete(name);
    void setQuery(next, { replace: true });
  };
  const visible: JobView[] = (jobs.data ?? []).filter((job) => (!label || jobState(job).label === label) && job.title.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Page title="Jobs">
      <Toolbar>
        <SearchField placeholder="Search job titles" value={search} disabled={!connected} onValueChange={setSearch} />
        <Select
          ariaLabel="Project"
          disabled={!connected}
          value={project ?? "all"}
          onValueChange={(value) => setFilter("project", value)}
          options={[{ value: "all", label: "All projects" }, ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.project?.name ?? p.id }))]}
        />
        <Select
          ariaLabel="State"
          disabled={!connected}
          value={label || "all"}
          onValueChange={(value) => setFilter("label", value)}
          options={[{ value: "all", label: "All states" }, ...labels.map((item) => ({ value: item, label: item }))]}
        />
        <Segmented
          label="Archived"
          value={archived}
          onValueChange={(value) => setArchived(value as ArchiveFilter)}
          options={[{ value: "false", label: "Active" }, { value: "true", label: "Archived" }, { value: "all", label: "All" }]}
        />
      </Toolbar>
      <ErrorText error={jobs.error} />
      <JobTable filterKey={JSON.stringify([project, label, archived, search])} jobs={visible} loading={jobs.loading && !jobs.data} />
    </Page>
  );
}
