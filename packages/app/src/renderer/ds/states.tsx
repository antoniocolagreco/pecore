import type { JobView, NodeRunView } from "@pecore/schemas";
import { Badge } from "./feedback";
import type { Tone as BadgeTone } from "./feedback";
import { time } from "./format";

export type Tone = "running" | "success" | "failed" | "warning" | "inactive" | "none";

export type StateInfo = { label: string; tone: Tone; icon: string; detail: string | null; pulse: boolean };

const needsYouRun = new Set(["human", "confirmation", "round_limit", "auth"]);

const reasonText: Record<string, string> = {
  concurrency: "No free slot",
  quota: "Quota",
  rate_limit: "Rate limit",
  services: "Services starting",
  network: "Forge unreachable",
  disk: "Low disk",
  parent_job: "Parent job running",
  parent_failed: "Parent job failed",
  human: "Review",
  confirmation: "Confirmation",
  round_limit: "Round limit",
  auth: "Login needed",
  HARNESS_ERROR: "Engine error",
  TIMEOUT: "Timed out",
  INVALID_OUTPUT: "Invalid output",
  READ_ONLY_VIOLATION: "Files changed unexpectedly",
  PROCESS_KILLED: "Process killed",
  COMMAND_NOT_FOUND: "Command not found",
  AGENT_UNAVAILABLE: "Agent unavailable",
  AGENT_FAILED_JOB: "Failed by agent",
  STALE_REVIEW: "Files changed during review",
};

export function reasonLabel(reason: string | null, until?: number | null): string | null {
  if (!reason) return null;
  if (reason === "node_wait") return until == null ? null : `next check ${time(until)}`;
  const base = reasonText[reason] ?? reason;
  return until ? `${base} until ${time(until)}` : base;
}

export function jobState(job: Pick<JobView, "state" | "waitingReason" | "failureReason">): StateInfo {
  const r = job.waitingReason;
  switch (job.state) {
    case "running":
      return { label: "Working", tone: "running", icon: "●", detail: null, pulse: true };
    case "waiting":
      return needsYouRun.has(r ?? "")
        ? { label: "Needs you", tone: "warning", icon: "!", detail: reasonLabel(r), pulse: false }
        : { label: "Waiting", tone: "warning", icon: "◷", detail: reasonLabel(r), pulse: false };
    case "queued":
      return r === "parent_failed"
        ? { label: "Needs you", tone: "warning", icon: "!", detail: reasonLabel(r), pulse: false }
        : { label: "Queued", tone: "warning", icon: "…", detail: reasonLabel(r), pulse: false };
    case "paused":
      return { label: "Paused", tone: "inactive", icon: "❚❚", detail: r === "quit" ? "app quit" : "by you", pulse: false };
    case "succeeded":
      return { label: "Success", tone: "success", icon: "✓", detail: null, pulse: false };
    case "not_delivered":
      return { label: "Not delivered", tone: "inactive", icon: "○", detail: reasonLabel(job.failureReason), pulse: false };
    case "failed":
      return { label: "Failed", tone: "failed", icon: "✕", detail: reasonLabel(job.failureReason), pulse: false };
    case "stopped":
      return { label: "Stopped", tone: "inactive", icon: "■", detail: reasonLabel(job.failureReason), pulse: false };
  }
}

export function needsYou(job: Pick<JobView, "state" | "waitingReason" | "failureReason">): boolean {
  return jobState(job).label === "Needs you";
}

export function nodeRunState(run: Pick<NodeRunView, "state" | "outcome" | "waitingReason" | "failureReason" | "resetAt">, outcomeTone: (outcome: string) => Tone): StateInfo {
  switch (run.state) {
    case "pending":
      return { label: "Pending", tone: "inactive", icon: "○", detail: null, pulse: false };
    case "running":
      return { label: "Working", tone: "running", icon: "●", detail: null, pulse: true };
    case "waiting":
      return { label: needsYouRun.has(run.waitingReason ?? "") ? "Needs you" : "Waiting", tone: "warning", icon: "◷", detail: reasonLabel(run.waitingReason, run.waitingReason === "node_wait" ? run.resetAt : null), pulse: false };
    case "failed":
      return { label: "Failed", tone: "failed", icon: "✕", detail: reasonLabel(run.failureReason), pulse: false };
    case "interrupted":
      return { label: "Interrupted", tone: "inactive", icon: "■", detail: null, pulse: false };
    case "completed":
      return { label: run.outcome ?? "done", tone: outcomeTone(run.outcome ?? ""), icon: "◆", detail: null, pulse: false };
  }
}

export function toneColor(tone: Tone): string {
  return toneColors[tone];
}

const badgeTones: Record<Tone, BadgeTone> = { running: "accent", success: "success", failed: "danger", warning: "warning", inactive: "neutral", none: "neutral" };

const toneColors: Record<Tone, string> = {
  running: "var(--accent)",
  success: "var(--success)",
  failed: "var(--danger)",
  warning: "var(--warning)",
  inactive: "var(--text-3)",
  none: "var(--text-2)",
};

export function StateLabel({ info }: { info: StateInfo }) {
  return (
    <span title={info.detail ?? info.label}>
      <Badge tone={badgeTones[info.tone]} dot pulse={info.pulse}>
        {info.label}
        {info.detail ? <span style={{ fontWeight: 400 }}>· {info.detail}</span> : null}
      </Badge>
    </span>
  );
}
