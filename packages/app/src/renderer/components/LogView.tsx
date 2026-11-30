import { ApiError } from "@pecore/schemas";
import type { LogEvent } from "@pecore/schemas";
import { useEffect, useState } from "react";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { onLive, subscribeLog, useConnected } from "../api/live";
import { ErrorText, EmptyState } from "../ds/feedback";
import { usePageScroll } from "./usePageScroll";
import { useViewState } from "./useViewState";
import { LogEventLines, LogPageButtons, LogPanel, LogUnavailable, RawLogLines } from "../ds/log";

const pageSize: number = 150;

function EventLines({ attemptId, events, offset }: { attemptId: string; events: LogEvent[]; offset: number }) {
  const { page } = usePageScroll(`log.events:${attemptId}`);
  return <LogEventLines events={events} offset={offset} scrollRef={page} />;
}

function RawLines({ attemptId, text }: { attemptId: string; text: string }) {
  const { page } = usePageScroll(`log.raw:${attemptId}`);
  return <RawLogLines text={text} scrollRef={page} />;
}

function withoutOverlap(history: LogEvent[], live: LogEvent[]): LogEvent[] {
  const counts = new Map<string, number>();
  const first: number | undefined = live[0]?.at;
  if (first === undefined) return history;
  for (const event of history) {
    if (event.at < first) continue;
    const key: string = JSON.stringify(event);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return history.concat(live.filter((event) => {
    const key: string = JSON.stringify(event);
    const count: number = counts.get(key) ?? 0;
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  }));
}

function Events({ attemptId, running }: { attemptId: string; running: boolean }) {
  const connected: boolean = useConnected();
  const [history, setHistory] = useState<LogEvent[]>([]);
  const [live, setLive] = useState<LogEvent[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [page, setPage] = useViewState(`log.events:${attemptId}`, 0);
  useEffect(() => {
    let current: boolean = true;
    let pending: LogEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listen = connected && running;
    const off = listen ? onLive((message) => {
      if (message.type !== "log.line" || message.attemptId !== attemptId) return;
      pending.push(message.event);
      timer ??= setTimeout(() => {
        const batch: LogEvent[] = pending;
        pending = [];
        timer = undefined;
        setLive((previous) => previous.concat(batch));
      }, 100);
    }) : undefined;
    const unsubscribe = listen ? subscribeLog(attemptId) : undefined;
    setLoading(true);
    void call("getLog", { params: { id: attemptId }, query: { view: "events" } }).then(
      (result) => {
        if (!current || result.view !== "events") return;
        setHistory(result.events);
        setError(null);
        setLoading(false);
      },
      (reason: Error) => {
        if (!current) return;
        setError(reason);
        setLoading(false);
      },
    );
    return () => {
      current = false;
      off?.();
      unsubscribe?.();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [attemptId, connected, running]);
  const unavailable: boolean = error instanceof ApiError && error.status === 410;
  const events: LogEvent[] = withoutOverlap(history, live);
  const pages: number = Math.max(0, Math.ceil(events.length / pageSize) - 1);
  const offset: number = Math.min(page, pages);
  const end: number = Math.max(0, events.length - offset * pageSize);
  if (unavailable) return <LogUnavailable />;
  return (
    <>
      {(!running || events.length === 0) && <ErrorText error={error} />}
      {!events.length && <EmptyState title={loading ? "Loading log…" : "No log events."} />}
      {!!events.length && (
        <EventLines attemptId={attemptId} events={events.slice(Math.max(0, end - pageSize), end)} offset={Math.max(0, end - pageSize)} />
      )}
      <LogPageButtons page={offset} pages={pages} connected={connected} onPage={setPage} />
    </>
  );
}

function RawLog({ attemptId, running }: { attemptId: string; running: boolean }) {
  const connected: boolean = useConnected();
  const log = useData(() => call("getLog", { params: { id: attemptId }, query: { view: "raw" } }), [attemptId, running]);
  const [page, setPage] = useViewState(`log.rawPage:${attemptId}`, 0);
  const lines: unknown[] = log.data?.view === "raw" ? log.data.lines : [];
  const pages: number = Math.max(0, Math.ceil(lines.length / pageSize) - 1);
  const offset: number = Math.min(page, pages);
  const end: number = Math.max(0, lines.length - offset * pageSize);
  if (log.error instanceof ApiError && log.error.status === 410) return <LogUnavailable />;
  return (
    <>
      <ErrorText error={log.error} />
      {lines.length ? <RawLines attemptId={attemptId} text={lines.slice(Math.max(0, end - pageSize), end).map((line) => JSON.stringify(line)).join("\n")} /> : <EmptyState title={log.loading ? "Loading log…" : "No log lines."} />}
      <LogPageButtons page={offset} pages={pages} connected={connected} onPage={setPage} />
    </>
  );
}

export function LogView({ attemptId, running }: { attemptId: string; running: boolean }) {
  const connected: boolean = useConnected();
  const [raw, setRaw] = useViewState(`log.raw:${attemptId}`, false);
  return (
    <LogPanel raw={raw} connected={connected} onRawChange={setRaw}>
      {raw ? <RawLog key={attemptId} attemptId={attemptId} running={running} /> : <Events key={attemptId} attemptId={attemptId} running={running} />}
    </LogPanel>
  );
}
