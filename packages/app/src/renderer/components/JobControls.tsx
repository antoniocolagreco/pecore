import type { JobView } from "@pecore/schemas";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { JobControls as JobControlsView } from "../ds/job-controls";
import type { JobControlAction } from "../ds/job-controls";
import { ErrorText } from "../ds/feedback";
import { readRecipe } from "./useRecipe";

export function isFinal(job: JobView): boolean {
  return job.state === "succeeded" || job.state === "failed" || job.state === "not_delivered" || job.state === "stopped";
}

export function JobControls({ job, compact }: { job: JobView; compact?: boolean }) {
  const connected: boolean = useConnected();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const { pathname } = useLocation();
  const path: string = `projects/${job.projectId}/recipes/${job.recipe}.json`;
  const final: boolean = isFinal(job);
  const [inspecting, setInspecting] = useState<boolean>(false);
  const inspect: boolean = final && (!compact || inspecting);
  const recipe = useData(() => inspect ? readRecipe(job) : Promise.resolve(null), [inspect, path], (m) => m.type === "definition.changed" && m.path === path);
  const children = useData(async () => {
    if (!inspect) return null;
    const jobs: JobView[] = await call("listJobs", { query: { project: job.projectId } });
    return jobs.some((child) => child.parentJobId === job.id && !isFinal(child));
  }, [inspect, job.id, job.projectId], (m) => m.type === "job.updated" && m.projectId === job.projectId);
  const enabled: Record<JobControlAction, boolean> = {
    pauseJob: job.state === "running" || job.state === "waiting",
    playJob: job.state === "paused",
    stopJob: !final,
    resumeJob: !job.archived && (job.state === "failed" || job.state === "stopped"),
    realignJob: job.state === "queued" || (final && !recipe.error && Boolean(recipe.data?.onBaseChanged)),
    archiveJob: final && !job.archived,
    deleteJob: final && !children.error && children.data === false,
  };
  const action = useAction(async (route: JobControlAction, target?: string) => {
    const params = { id: job.id };
    if (route === "realignJob") await call(route, { params, body: { target } });
    else await call(route, { params });
    if (route === "deleteJob" && pathname === `/jobs/${encodeURIComponent(job.id)}`) void navigate("/jobs", { replace: true });
  });
  return <JobControlsView job={job} compact={compact} connected={connected} busy={action.busy} enabled={enabled}
    error={action.error} hasInspectError={inspect && Boolean(recipe.error || children.error)}
    inspectError={inspect ? <><ErrorText error={recipe.error} /><ErrorText error={children.error} /></> : undefined}
    onRun={(route, target) => action.run(route, target)} onClear={action.clear} onInspectChange={setInspecting} />;
}
