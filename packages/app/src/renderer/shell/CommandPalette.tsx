import { appName } from "@pecore/schemas";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { JobView } from "@pecore/schemas";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ErrorText } from "../ds/feedback";
import { Button } from "../ds/button";
import { SearchTrigger } from "../ds/field";
import { Dialog } from "../ds/overlay";
import { definitionTitle } from "../components/templateTitle";
import { definitionUrl, object, string } from "../screens/NodeEditor";
import { Kbd } from "../ds/feedback";
import { Inline } from "../ds/layout";
import { CommandEmpty, CommandInput, CommandResults, CommandRow, CommandSurface } from "../ds/command";

const screens: { name: string; path: string }[] = [
  { name: "Factory", path: "/" }, { name: "Jobs", path: "/jobs" }, { name: "Usage", path: "/usage" }, { name: "Notifications", path: "/notifications" },
  { name: "Projects", path: "/projects" }, { name: "New project", path: "/projects/new" }, { name: "Nodes", path: "/nodes" },
  { name: "Workflows", path: "/workflows" }, { name: "Agents", path: "/agents" }, { name: "Settings", path: "/settings" },
  { name: "Showcase", path: "/showcase" },
];

const controls = [
  { label: "Pause", route: "pauseJob", states: ["running", "waiting"], effect: "Finishes the running node, then holds." },
  { label: "Play", route: "playJob", states: ["paused"], effect: "Continues from the next node." },
  { label: "Stop", route: "stopJob", states: ["queued", "running", "waiting", "paused"], effect: "Stops the job and kills its running node." },
  { label: "Resume", route: "resumeJob", states: ["failed", "stopped"], effect: "Restarts the failed or stopped node in the same workdir." },
  { label: "Archive", route: "archiveJob", states: ["succeeded", "not_delivered", "stopped", "failed"], effect: "Hides the job from default lists." },
] as const;

type Control = (typeof controls)[number]["route"];

function PaletteContent({ close }: { close(): void }) {
  const navigate = useNavigate();
  const connected: boolean = useConnected();
  const jobs = useData(() => call("listJobs", { query: {} }), [], (message) => message.type === "job.updated");
  const catalog = useData(async () => {
    const projects = await call("listProjects");
    const scopes: string[] = ["templates", ...projects.map(({ id }) => "projects/" + id)];
    const definitions = await Promise.allSettled(scopes.flatMap((scope) => (["node", "recipe"] as const).map(async (kind) => {
      const items = await call("listDefinitions", { query: { dir: scope + "/" + kind + "s" } });
      return items.filter((item) => item.path.endsWith(".json")).map((item) => ({
        path: definitionUrl(kind, item.path), name: definitionTitle(string(object(item.value).name) || item.path.split("/").at(-1) || "", object(item.value).title),
        scope, kind,
      }));
    })));
    return { projects, items: definitions.flatMap((result) => result.status === "fulfilled" ? result.value : []), failed: definitions.some((result) => result.status === "rejected") };
  }, [], (message) => message.type === "project.updated" || message.type === "definition.changed");
  const [selected, select] = useState<JobView>();
  const [highlighted, setHighlighted] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const navigateTo = (path: string): void => { close(); void navigate(path); };
  const action = useAction(async (route: Control) => {
    if (!selected) return;
    await call(route, { params: { id: selected.id } });
    navigateTo("/jobs/" + encodeURIComponent(selected.id));
  });
  const job = jobs.data?.find(({ id }) => selected?.id === id);
  const options = [
    ...screens.map((screen) => ({ ...screen, detail: "Screen", job: undefined })),
    ...(catalog.data?.projects ?? []).map((item) => ({ name: item.project?.name ?? item.id, path: "/projects/" + encodeURIComponent(item.id), detail: "Project", job: undefined })),
    ...(jobs.data ?? []).map((item) => ({ name: item.title, path: "/jobs/" + encodeURIComponent(item.id), detail: "Job · " + item.projectId, job: item })),
    ...(catalog.data?.items ?? []).map((item) => ({ ...item, detail: (item.kind === "node" ? "Node" : "Workflow") + " · " + item.scope, job: undefined })),
  ].filter((item) => (item.name + " " + item.detail).toLowerCase().includes(search.trim().toLowerCase()));
  const start: number = Math.min(offset, Math.max(0, Math.ceil(options.length / 120) - 1) * 120);
  const highlightedJob: JobView | undefined = options.slice(start, start + 120).find((item) => item.path === highlighted)?.job;

  return <CommandSurface key={selected ? "actions" : "search"} label={`Search ${appName}`}
    onValueChange={selected ? undefined : setHighlighted}
    onKeyDown={(event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && connected && !selected && highlightedJob) {
        event.preventDefault();
        event.stopPropagation();
        select(highlightedJob);
      }
    }}>
    <ErrorText error={action.error ?? jobs.error ?? catalog.error ?? (catalog.data?.failed ? "Some definitions could not be loaded." : null)} />
    {selected ? <>
      <Inline><Button disabled={!connected || action.busy} onClick={() => select(undefined)}>Back</Button><strong>{selected.title}</strong></Inline>
      <CommandResults label="Job actions">
        <CommandRow value="open-job" disabled={!connected || action.busy} onSelect={() => navigateTo("/jobs/" + encodeURIComponent(selected.id))}>Open job</CommandRow>
        {controls.map(({ route, label, states, effect }) => <CommandRow key={route} value={route} title={effect}
          disabled={!connected || action.busy || !job || job.archived || !states.some((state) => state === job.state)}
          onSelect={() => void action.run(route)}>{label}</CommandRow>)}
      </CommandResults>
    </> : <>
      <CommandInput disabled={!connected} value={search} onValueChange={(value) => { setSearch(value); setOffset(0); }} placeholder="Search jobs, projects, nodes, workflows and screens" />
      <CommandResults label="Search results">
        <CommandEmpty>{jobs.loading || catalog.loading ? "Loading…" : "No matches"}</CommandEmpty>
        {start > 0 && <CommandRow value="previous" disabled={!connected} onSelect={() => setOffset(start - 120)}>Previous</CommandRow>}
        {options.slice(start, start + 120).map((item) => <CommandRow value={item.path} key={item.path} disabled={!connected} onSelect={() => navigateTo(item.path)}>
          <span>{item.name}</span><small>{item.detail}</small>
        </CommandRow>)}
        {options.length > start + 120 && <CommandRow value="show-more" disabled={!connected} onSelect={() => setOffset(start + 120)}>Show more</CommandRow>}
      </CommandResults>
      {highlightedJob && <Inline><Button disabled={!connected} onClick={() => select(highlightedJob)} aria-keyshortcuts="Control+Enter Meta+Enter">Job actions <Kbd>Ctrl/⌘ Enter</Kbd></Button></Inline>}
    </>}
  </CommandSurface>;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const connected: boolean = useConnected();
  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if (!connected || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.repeat) return;
      event.preventDefault();
      setOpen((previous) => !previous);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [connected]);
  return <>
    <SearchTrigger label="Search" shortcut="Ctrl K" disabled={!connected} onClick={() => setOpen(true)} />
    <Dialog open={open} onOpenChange={setOpen} title="Command palette" width={640}>
      {open && <PaletteContent close={() => setOpen(false)} />}
    </Dialog>
  </>;
}
