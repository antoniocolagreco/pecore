import { useEffect, useState } from "react";
import type { JobView } from "@pecore/schemas";
import type { ReactNode } from "react";
import { Button, IconButton } from "./button";
import { TextField } from "./field";
import { ErrorText } from "./feedback";
import { ArrowRightIcon, BoxIcon, MoreIcon, PauseIcon, PlayIcon, RefreshIcon, StopIcon, TrashIcon } from "./icons";
import { Dialog, Menu } from "./overlay";
import { RowActions } from "./data";

export type JobControlAction = "pauseJob" | "playJob" | "stopJob" | "resumeJob" | "restartJob" | "realignJob" | "archiveJob" | "deleteJob";
type Confirm = "deleteJob" | "restartJob" | "realignJob";

const controls: Record<JobControlAction, { label: string; effect: string; icon: ReactNode }> = {
  pauseJob: { label: "Pause", effect: "Finishes the running step, then holds. No work is lost.", icon: <PauseIcon /> },
  playJob: { label: "Play", effect: "Continues from the next step.", icon: <PlayIcon /> },
  stopJob: { label: "Stop", effect: "Kills the running step now and ends the job as Stopped. Resume restarts it.", icon: <StopIcon /> },
  resumeJob: { label: "Resume", effect: "Restarts the failed or stopped step from scratch in the same folder; with a pending pull request change, restarts from Start.", icon: <RefreshIcon /> },
  restartJob: { label: "Restart", effect: "Throws away the workdir, commits, artifacts, logs and agent sessions, then runs the job from Start with the current workflow and the same request.", icon: <RefreshIcon /> },
  realignJob: { label: "Realign", effect: "Moves a queued job onto the current head of a target branch.", icon: <ArrowRightIcon /> },
  archiveJob: { label: "Archive", effect: "Hides the job from default lists.", icon: <BoxIcon /> },
  deleteJob: { label: "Delete", effect: "Removes the folder, local branch, artifacts, logs and history. The forge is untouched.", icon: <TrashIcon /> },
};

const primary: JobControlAction[] = ["pauseJob", "playJob", "resumeJob", "stopJob"];
const secondary: JobControlAction[] = ["restartJob", "realignJob", "archiveJob", "deleteJob"];

export function JobControls({ job, compact, connected, busy, enabled, error, hasInspectError, inspectError, onRun, onClear, onInspectChange }: {
  job: Pick<JobView, "title" | "target">;
  compact?: boolean;
  connected: boolean;
  busy: boolean;
  enabled: Record<JobControlAction, boolean>;
  error: string | null;
  hasInspectError?: boolean;
  inspectError?: ReactNode;
  onRun(route: JobControlAction, target?: string): Promise<boolean>;
  onClear(): void;
  onInspectChange?(inspect: boolean): void;
}) {
  const [hovered, setHovered] = useState<boolean>(false);
  const [focused, setFocused] = useState<boolean>(false);
  const [dialog, setDialog] = useState<Confirm | null>(null);
  const [target, setTarget] = useState<string>("");
  const inspect: boolean = !compact || hovered || focused || dialog !== null;
  useEffect(() => { onInspectChange?.(inspect); }, [inspect, onInspectChange]);
  const disabled: boolean = !connected || busy;
  const run = (route: JobControlAction): void => {
    if (route === "deleteJob" || route === "restartJob" || route === "realignJob") {
      onClear();
      setTarget("");
      setDialog(route);
    } else onRun(route);
  };
  const confirm = async (): Promise<void> => {
    if (!dialog) return;
    await onRun(dialog, dialog === "realignJob" ? target.trim() || undefined : undefined);
    setDialog(null);
  };
  const shown: JobControlAction[] = primary.filter((route) => enabled[route]);
  const dialogTitle: string = dialog === "deleteJob" ? `Delete “${job.title}”?`
    : dialog === "restartJob" ? `Restart “${job.title}”?` : "Realign job";
  const dialogDescription: string = dialog === "deleteJob" ? controls.deleteJob.effect
    : dialog === "restartJob" ? controls.restartJob.effect : controls.realignJob.effect;
  return (
    <RowActions
      compact={compact}
      error={Boolean(error || hasInspectError)}
      data-job-controls
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      onClick={(event) => event.stopPropagation()}
    >
      {shown.map((route) => compact
        ? <IconButton key={route} size="sm" label={controls[route].label} icon={controls[route].icon} disabled={disabled} onClick={() => run(route)} />
        : <Button key={route} icon={controls[route].icon} disabled={disabled} title={controls[route].effect} onClick={() => run(route)}>{controls[route].label}</Button>)}
      <Menu
        align="end"
        trigger={<Button variant="ghost" size={compact ? "sm" : "md"} icon={<MoreIcon />} aria-label="More actions" disabled={!connected} />}
        items={secondary.map((route) => ({
          label: controls[route].label,
          icon: controls[route].icon,
          danger: route === "deleteJob" || route === "restartJob",
          disabled: disabled || !enabled[route],
          onSelect: () => run(route),
        }))}
      />
      {!compact && <ErrorText error={dialog ? null : error} />}
      {inspect && inspectError}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => { if (!open && !busy) setDialog(null); }}
        title={dialogTitle}
        description={dialogDescription}
        width={440}
        footer={dialog && (dialog === "realignJob" ? <>
          <Button onClick={() => setDialog(null)} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!connected || !enabled[dialog]} onClick={() => void confirm()}>Realign</Button>
        </> : <>
          <Button variant="danger" loading={busy} disabled={!connected || !enabled[dialog]} onClick={() => void confirm()}>{dialog === "deleteJob" ? "Delete" : "Restart"}</Button>
          <Button onClick={() => setDialog(null)} disabled={busy}>Cancel</Button>
        </>)}
      >
        {dialog === "realignJob" && <TextField label={`Target branch (leave blank to keep ${job.target})`} value={target} onValueChange={setTarget} disabled={disabled} mono autoFocus />}
        {dialog && <ErrorText error={error} />}
      </Dialog>
    </RowActions>
  );
}
