import type { LogEvent } from "@pecore/schemas";
import type { ReactNode, Ref } from "react";
import { Button } from "./button";
import { CodeBlock } from "./data";
import { EmptyState } from "./feedback";
import { FieldGroup } from "./field";
import { Inline, Stack } from "./layout";
import { Text } from "./text";

export function LogUnavailable() {
  return <EmptyState title="Log unavailable" />;
}

function LogEventLine({ event }: { event: LogEvent }) {
  switch (event.type) {
    case "tool_call":
      return <div>{event.title || event.toolCallId}{event.kind && ` · ${event.kind}`}{event.status && ` · ${event.status}`}</div>;
    case "permission":
      return <div>Permission · {event.toolCallId || "Tool call"}{event.optionId && ` · ${event.optionId}`}</div>;
    case "stderr":
      return <div><Text tone="warning">stderr · {event.text}</Text></div>;
    case "output":
      return <div>Output · {event.text}</div>;
    case "text":
      return <span>{event.text}</span>;
  }
}

export function LogEventLines({ events, offset, scrollRef }: { events: LogEvent[]; offset: number; scrollRef?: Ref<HTMLDivElement> }) {
  return <CodeBlock ref={scrollRef} label="Log events">
    {events.map((event, index) => <LogEventLine key={`${offset + index}-${event.at}`} event={event} />)}
  </CodeBlock>;
}

export function LogPageButtons({ page, pages, connected, onPage }: { page: number; pages: number; connected: boolean; onPage(page: number): void }) {
  if (!pages) return null;
  return (
    <Inline>
      <Button disabled={!connected || page >= pages} onClick={() => onPage(page + 1)}>Show more (older)</Button>
      <Button disabled={!connected || page === 0} onClick={() => onPage(page - 1)}>Newer</Button>
    </Inline>
  );
}

export function RawLogLines({ text, scrollRef }: { text: string; scrollRef?: Ref<HTMLDivElement> }) {
  return <CodeBlock ref={scrollRef}>{text}</CodeBlock>;
}

export function LogPanel({ raw, connected, onRawChange, children }: {
  raw: boolean;
  connected: boolean;
  onRawChange(raw: boolean): void;
  children: ReactNode;
}) {
  return (
    <FieldGroup label="Log" action={<Button size="sm" disabled={!connected} aria-pressed={raw} onClick={() => onRawChange(!raw)}>Raw</Button>}>
      <Stack label="Attempt log">{children}</Stack>
    </FieldGroup>
  );
}
