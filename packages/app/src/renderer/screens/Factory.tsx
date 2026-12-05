import { appName } from "@pecore/schemas";
import type { JobView } from "@pecore/schemas";
import { useNavigate } from "react-router";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { isFinal } from "../components/JobControls";
import { jobState } from "../ds/states";
import { ErrorText } from "../ds/feedback";
import { Page } from "../components/Page";
import { Stat, Stats } from "../ds/data";
import { useToastMessage } from "../ds/overlay";
import type { ToastMessage } from "../ds/overlay";
import { JobTable, useJobs } from "./Jobs";

const labels: string[] = ["Needs you", "Failed", "Working", "Waiting"];

export function Factory() {
  const connected: boolean = useConnected();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const status = useData(() => call("getStatus"), [], (m) => m.type === "queue.updated" || m.type === "job.updated" || m.type === "questions.changed");
  const jobs = useJobs("false", null);
  const visible: JobView[] = jobs.data ?? [];
  const play = useAction(async () => {
    await call("playInterrupted");
    status.reload();
    jobs.reload();
  });
  const interrupted: number = status.data?.interrupted ?? 0;
  const interruptedToast: ToastMessage | null = interrupted > 0 ? {
    id: "factory-interrupted", title: `Jobs were interrupted when ${appName} closed`,
    description: `${interrupted} ${interrupted === 1 ? "job is" : "jobs are"} waiting to continue.`,
    tone: "warning", timeout: 0,
    action: { label: "Play interrupted jobs", onClick: () => void play.run(), disabled: !connected || play.busy },
  } : null;
  useToastMessage(interruptedToast);
  useToastMessage(play.error ? {
    id: "factory-play-error", title: "Could not play interrupted jobs",
    description: play.error, tone: "danger", timeout: 0,
  } : null);
  const counters: { label: string; value: string | number | undefined; to: string }[] = [
    { label: "Notifications", value: status.data?.notifications, to: "/notifications" },
    ...labels.map((label) => ({ label, value: jobs.data && !jobs.loading ? visible.filter((job) => jobState(job).label === label).length : undefined, to: `/jobs?${new URLSearchParams({ label })}` })),
  ];
  return (
    <Page title="Factory">
      <Stats>
        {counters.map(({ label, value, to }) => (
          <Stat
            key={label}
            value={value ?? "—"}
            label={label}
            tone={label === "Failed" && Number(value) > 0 ? "danger" : (label === "Needs you" || label === "Notifications") && Number(value) > 0 ? "attention" : undefined}
            onClick={connected ? () => void navigate(to) : undefined}
          />
        ))}
      </Stats>
      <ErrorText error={status.error} />
      <ErrorText error={jobs.error} />
      <JobTable jobs={visible.filter((job) => !isFinal(job))} factory loading={jobs.loading} />
    </Page>
  );
}
