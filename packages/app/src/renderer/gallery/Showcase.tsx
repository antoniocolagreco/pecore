import { useEffect, useRef, useState } from "react";
import type { Hue } from "@pecore/schemas";
import { LoginPanel } from "../ds/login";
import { scrollToSection } from "../components/usePageScroll";
import { Page } from "../components/Page";
import { useViewState } from "../components/useViewState";
import { SidebarItem, SidebarSection } from "../shell/sidebar";
import { Sidebar, SidebarBrand, SidebarSections } from "../ds/nav";
import { applyTheme, builtInThemes, defaultTheme } from "../theme/themes";
import type { Mode } from "../theme/themes";
import { AccountRow, AccountStateBadge, HarnessStatusBadge } from "../ds/account-row";
import { Button, IconButton } from "../ds/button";
import { Checkbox, Chip, Chips, RadioGroup, Switch } from "../ds/choice";
import { Details, IndentedCell, ItemList, List, ListItem, Stat, Stats, Table, Tabs, TextTable } from "../ds/data";
import { Badge, Card, Count, EmptyState, ErrorText, Kbd, Notice, Progress, Skeleton, Spinner } from "../ds/feedback";
import { FieldFrame, FieldLabel, PasswordField, ReadOnlyField, SearchField, TextArea, TextField } from "../ds/field";
import { ArrowUpIcon, BellIcon, BookIcon, BoxIcon, ChatIcon, FolderIcon, InboxIcon, LinkIcon, MonitorIcon, MoonIcon, MoreIcon, PauseIcon, PlayIcon, PlusIcon, RefreshIcon, SparkIcon, StopIcon, SunIcon, TrashIcon } from "../ds/icons";
import { Dialog, Menu, ToastViewport, Tooltip, usePersistentErrorToast, useToastMessage, useToasts } from "../ds/overlay";
import { Combobox, IconSelect, MultiCombobox, Select } from "../ds/select";
import { ColorPicker, NumberField, Segmented, Slider } from "../ds/values";
import { QuotaWindows } from "../ds/quota";
import { Editor } from "../ds/editor";
import { Text } from "../ds/text";
import { Colors, Example, Icons, Rules, Section, Sizes, Spacing, Surfaces, Typography, slug } from "./foundations";
import { Layouts, Lists } from "./patterns";
import { Chat } from "./chat";
import { Artifacts, JobGraphs, Shell } from "./components";
import { Domain } from "./domain";
import g from "./gallery.module.css";

type PreviewMode = "app" | Mode;
type Saved = { theme: string | undefined; palette: string | undefined };

function restore(saved: Saved): void {
  const root = document.documentElement;
  if (saved.theme === undefined) delete root.dataset.theme;
  else root.dataset.theme = saved.theme;
  if (saved.palette === undefined) delete root.dataset.palette;
  else root.dataset.palette = saved.palette;
}

function ThemePreview() {
  const [saved] = useState<Saved>(() => {
    const root = document.documentElement;
    return { theme: root.dataset.theme, palette: root.dataset.palette };
  });
  const [mode, setMode] = useState<PreviewMode>("app");
  const [theme, setTheme] = useState<string>(() => saved.palette ? `builtin:${saved.palette.replace(/-(light|dark)$/, "")}` : defaultTheme);
  useEffect(() => {
    if (mode === "app") {
      restore(saved);
      return;
    }
    applyTheme(mode, theme);
  }, [mode, theme, saved]);
  useEffect(() => () => restore(saved), [saved]);
  return (
    <>
      <Select ariaLabel="Theme" options={builtInThemes} value={theme} onValueChange={(v) => v && setTheme(v)} disabled={mode === "app"} />
      <Segmented
        label="Theme preview"
        value={mode}
        onValueChange={(v) => setMode(v as PreviewMode)}
        options={[
          { value: "app", label: <><span className={g.themeIcon}><MonitorIcon /></span>App</> },
          { value: "light", label: <><span className={g.themeIcon}><SunIcon /></span>Light</> },
          { value: "dark", label: <><span className={g.themeIcon}><MoonIcon /></span>Dark</> },
        ]}
      />
    </>
  );
}

const sections: string[] = [
  "Rules", "Colours", "Typography", "Sizes", "Spacing", "Icons", "Cards and panels", "Layout", "Lists and text", "Chat",
  "Text fields", "Text areas, password, search", "Select and combobox", "Checkbox, radio, switch", "Numbers and ranges",
  "Buttons", "Status and feedback", "Login panel", "Overlays", "Data", "Artifacts and code", "Job graph and controls", "Knowledge, logs and editors", "Search, setup and login",
];

function SectionLinks() {
  return <>{sections.map((title) => (
    <SidebarItem key={title} onClick={() => scrollToSection(slug(title), "smooth")}>{title}</SidebarItem>
  ))}</>;
}

const recipes = [
  { value: "bugfix", label: "Bug fix" },
  { value: "feature", label: "Feature" },
  { value: "refactor", label: "Refactor" },
  { value: "docs", label: "Documentation" },
];

const models = [
  {
    label: "Claude Code",
    options: [
      { value: "claude-opus", label: "Opus", detail: "frontier" },
      { value: "claude-sonnet", label: "Sonnet", detail: "strong" },
      { value: "claude-haiku", label: "Haiku", detail: "cheap" },
    ],
  },
  {
    label: "Codex",
    options: [
      { value: "gpt-pro", label: "GPT Pro", detail: "frontier" },
      { value: "gpt", label: "GPT", detail: "strong" },
      { value: "gpt-mini", label: "GPT Mini", detail: "cheap" },
    ],
  },
  {
    label: "OpenCode",
    options: [
      { value: "big-pickle", label: "Big Pickle", detail: "standard" },
      { value: "deepseek-flash", label: "DeepSeek Flash", detail: "cheap", disabled: true },
    ],
  },
];

const projects = [
  { value: "pippo", label: "pippo", detail: "~/code/pippo" },
  { value: "shop", label: "shop", detail: "~/code/shop" },
  { value: "game", label: "space-game", detail: "~/code/space-game" },
  { value: "blog", label: "blog", detail: "~/code/blog" },
  { value: "api", label: "payments-api", detail: "~/work/payments-api" },
  { value: "cli", label: "dotfiles", detail: "~/dotfiles" },
];

const labels = [
  { value: "bug", label: "bug" },
  { value: "feature", label: "feature" },
  { value: "security", label: "security" },
  { value: "ui", label: "ui" },
  { value: "docs", label: "docs" },
  { value: "performance", label: "performance" },
  { value: "good-first-issue", label: "good first issue" },
];

const efforts = ["low", "medium", "high", "xhigh", "max"];

function projectNameError(name: string): string | undefined {
  if (name === "") return undefined;
  if (!/^[a-z0-9-]+$/.test(name)) return "Use lowercase letters, digits and dashes.";
  if (name.length > 40) return "Keep it under 40 characters.";
  return undefined;
}

export function Showcase({ standalone = false }: { standalone?: boolean }) {
  const [name, setName] = useState("Pippo 2");
  const [recipe, setRecipe] = useState<string | null>(null);
  const [effort, setEffort] = useState(2);
  const [freeDisk, setFreeDisk] = useState<number | null>(10);
  const [color, setColor] = useState<Hue>("red");
  const [mode, setMode] = useState("ask");
  const [all, setAll] = useState<boolean[]>([true, false, true]);
  const [filters, setFilters] = useViewState<string[]>("showcase.filters", ["Running"]);
  const [search, setSearch] = useViewState("showcase.search", "");
  const [filterText, setFilterText] = useViewState("showcase.filterText", "");
  const someChecked = all.some(Boolean);
  const allChecked = all.every(Boolean);

  const page = (
    <Page title="Showcase" actions={standalone ? undefined : <ThemePreview />}>
      {!standalone && <SidebarSection title="Showcase"><SectionLinks /></SidebarSection>}
      <Rules />
      <Colors />
      <Typography />
      <Sizes />
      <Spacing />
      <Icons />
      <Surfaces />
      <Layouts />
      <Lists />
      <Chat />

      <Section title="Text fields" note="Focus ring, hover, validation after leaving the field or saving the form, prefix, suffix and icon.">
        <Example caption="Default">
          <TextField label="Title" placeholder="What should be done?" />
        </Example>
        <Example caption="Description">
          <TextField label="Repository" placeholder="owner/name" description="The GitHub repository the jobs push to." />
        </Example>
        <Example caption="Validation after leaving or saving">
          <form className={g.stack} onSubmit={(event) => event.preventDefault()}>
            <TextField label="Project name" value={name} onValueChange={setName} error={projectNameError(name)} description="Used for the folder and the branch prefix." />
            <Button type="submit" size="sm">Save</Button>
          </form>
        </Example>
        <Example caption="Disabled">
          <TextField label="Home folder" defaultValue="~/.pecore" disabled />
        </Example>
        <Example caption="Read-only value">
          <ReadOnlyField label="Kind" description="Chosen when the node was created.">Command</ReadOnlyField>
        </Example>
        <Example caption="Read-only block">
          <ReadOnlyField label="Weekly" block>
            <div className={g.stack}>
              <Text size="sm" weight="strong">61% used</Text>
              <Progress value={61} label="Weekly quota" />
              <Text size="sm" tone="muted">Resets 24 Nov, 08:00</Text>
            </div>
          </ReadOnlyField>
        </Example>
        <Example caption="Field frame around another control">
          <FieldFrame label="Mode" description="How the app follows the system theme.">
            <span className={g.output}>System</span>
          </FieldFrame>
        </Example>
        <Example caption="Prefix and icon">
          <TextField label="Website" prefix="https://" placeholder="example.com" type="url" />
        </Example>
        <Example caption="Leading icon and suffix">
          <TextField label="Work folder" leading={<FolderIcon />} defaultValue="~/code/pippo" suffix=".git" />
        </Example>
        <Example caption="Monospace">
          <TextField label="Branch" defaultValue="pecore/fix-login-redirect" mono />
        </Example>
        <Example caption="Small">
          <TextField label="Tag" size="sm" leading={<LinkIcon />} placeholder="v1.2.0" />
        </Example>
        <Example caption="Field label">
          <div className={g.stack}>
            <FieldLabel>Repository</FieldLabel>
            <FieldLabel disabled>Repository</FieldLabel>
          </div>
        </Example>
      </Section>

      <Section title="Text areas, password, search" note="The text area grows with its content. Search: Ctrl K focuses it, Esc clears it.">
        <Example caption="Text area with counter">
          <TextArea label="Ticket" placeholder="Describe the change…" maxLength={280} description="Markdown is supported." />
        </Example>
        <Example caption="Monospace text area">
          <TextArea label="Prompt" mono defaultValue={"You are reviewing a pull request.\nList only real bugs."} />
        </Example>
        <Example caption="Password">
          <PasswordField label="Token" placeholder="ghp_…" description="The eye shows or hides it. Warns when Caps Lock is on." />
        </Example>
        <Example caption="Search">
          <div className={g.stack}>
            <SearchField placeholder="Search jobs, projects, nodes" shortcut="Ctrl K" value={search} onValueChange={setSearch} />
            <SearchField size="sm" placeholder="Filter" value={filterText} onValueChange={setFilterText} />
          </div>
        </Example>
      </Section>

      <Section title="Select and combobox" note="The select opens over its trigger with the chosen item aligned, as on macOS. Type to jump; the combobox filters.">
        <Example caption="Select">
          <Select label="Workflow" options={recipes} value={recipe} onValueChange={setRecipe} placeholder="Choose a workflow" />
          <span className={g.output}>value: {String(recipe)}</span>
        </Example>
        <Example caption="Groups, details, disabled item">
          <Select label="Model" options={models} defaultValue="claude-sonnet" />
        </Example>
        <Example caption="Error">
          <Select label="Account" options={[{ value: "work", label: "work" }]} error="This account is logged out." />
        </Example>
        <Example caption="Disabled">
          <Select label="Harness" options={[{ value: "claude", label: "Claude Code" }]} defaultValue="claude" disabled />
        </Example>
        <Example caption="Combobox">
          <Combobox label="Project" options={projects} placeholder="Find a project" empty="No project with that name" />
        </Example>
        <Example caption="Multiple with chips">
          <MultiCombobox label="Labels" options={labels} defaultValue={["bug", "ui"]} placeholder="Add labels" />
        </Example>
        <Example caption="Icon select">
          <IconSelect label="Icon" value="app-box" onValueChange={() => undefined} options={[
            { value: "app-box", label: "Box", icon: <BoxIcon /> },
            { value: "app-book", label: "Book", icon: <BookIcon /> },
            { value: "app-spark", label: "Spark", icon: <SparkIcon /> },
          ]} />
        </Example>
      </Section>

      <Section title="Checkbox, radio, switch" note="Spring animations on press and on change; keyboard focus ring only when using the keyboard.">
        <Example caption="Checkboxes">
          <div className={g.stack}>
            <Checkbox
              label="All notifications"
              checked={allChecked}
              indeterminate={someChecked && !allChecked}
              onCheckedChange={(c) => setAll(all.map(() => c))}
            />
            {["Job finished", "Job needs you", "Quota low"].map((l, i) => (
              <Checkbox key={l} label={l} checked={all[i]} onCheckedChange={(c) => setAll(all.map((v, j) => (j === i ? c : v)))} />
            ))}
            <Checkbox label="Disabled" disabled defaultChecked />
          </div>
        </Example>
        <Example caption="Radio group">
          <RadioGroup
            label="When a job needs a decision"
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "ask", label: "Ask me", detail: "The job waits in the Inbox." },
              { value: "pm", label: "Let the Project Manager decide", detail: "You can review it later." },
              { value: "stop", label: "Stop the job", disabled: true },
            ]}
          />
        </Example>
        <Example caption="Switches">
          <div className={g.stack}>
            <Switch label="Pause all jobs" />
            <Switch label="Disabled" disabled />
          </div>
        </Example>
        <Example caption="Chips">
          <Chips label="Job status">
            {["Running", "Waiting", "Failed"].map((status) => (
              <Chip key={status} pressed={filters.includes(status)} onClick={() => setFilters(filters.includes(status) ? filters.filter((value) => value !== status) : [...filters, status])}>{status}</Chip>
            ))}
            <Chip pressed={false} aria-disabled>Blocked</Chip>
          </Chips>
        </Example>
      </Section>

      <Section title="Numbers and ranges" note="Drag the number field label left or right to change the value.">
        <Example caption="Number field">
          <NumberField label="Minimum free disk" value={freeDisk} onValueChange={setFreeDisk} min={0} max={100} step={0.5} unit="GB" />
          <span className={g.output}>value: {String(freeDisk)}</span>
        </Example>
        <Example caption="Number field, small range">
          <NumberField label="Concurrent jobs" defaultValue={2} min={1} max={8} />
        </Example>
        <Example caption="Slider with steps">
          <Slider label="Effort" value={effort} onValueChange={setEffort} min={0} max={4} format={(v) => efforts[v]!} ticks={efforts} />
        </Example>
        <Example caption="Slider">
          <Slider label="Volume" defaultValue={40} format={(v) => `${v}%`} />
          <Slider label="Disabled" defaultValue={70} disabled />
        </Example>
        <Example caption="Segmented control" double>
          <div className={g.stack}>
            <Segmented options={[{ value: "all", label: "All" }, { value: "running", label: "Running" }, { value: "waiting", label: "Waiting" }, { value: "done", label: "Done" }]} />
            <Segmented options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} defaultValue="week" />
            <Segmented wide label="Repository" options={[
              { value: "local", label: <><FolderIcon />Local only</> },
              { value: "remote", label: <><LinkIcon />Existing remote repository</> },
            ]} />          </div>
        </Example>
        <Example caption="Code editor" double>
          <FieldFrame label="Script">
            <Editor content="cargo check --all-targets" disabled={false} change={() => undefined} isMarkdown={false} />
          </FieldFrame>
        </Example>
        <Example caption="Colour">
          <ColorPicker label="Colour" description="One of the 18 hues." value={color} onValueChange={setColor} />
        </Example>
      </Section>

      <MoreComponents />
      <Artifacts />
      <JobGraphs />
      <Domain />
      <Shell />
    </Page>
  );
  if (!standalone) return page;
  return (
    <div className={g.standaloneFrame}>
      <aside className={g.standaloneSidebar}>
        <Sidebar label="Showcase navigation">
          <SidebarBrand>Showcase</SidebarBrand>
          <div className={g.standaloneControls}><ThemePreview /></div>
          <div className={g.standaloneSections}>
            <SidebarSections title="Sections" label="Showcase sections">
              <List><SectionLinks /></List>
            </SidebarSections>
          </div>
        </Sidebar>
      </aside>
      <div className={g.standaloneContent}>
        {page}
        <ToastViewport />
      </div>
    </div>
  );
}

type DemoJob = { id: string; title: string; project: string; state: "running" | "waiting" | "failed" | "succeeded"; node: string; age: string };

const demoJobs: DemoJob[] = [
  { id: "1", title: "Fix login redirect loop", project: "shop", state: "running", node: "write", age: "4m" },
  { id: "2", title: "Add dark mode to settings", project: "pippo", state: "waiting", node: "human-code-review", age: "12m" },
  { id: "3", title: "Upgrade to React 19", project: "blog", state: "failed", node: "test", age: "1h" },
  { id: "4", title: "Rust check for clippy warnings", project: "space-game", state: "succeeded", node: "commit", age: "3h" },
];

function StateBadge({ state }: { state: DemoJob["state"] }) {
  if (state === "running") return <Badge tone="accent" dot pulse>Running</Badge>;
  if (state === "waiting") return <Badge tone="warning" dot>Needs you</Badge>;
  if (state === "failed") return <Badge tone="danger" dot>Failed</Badge>;
  return <Badge tone="success" dot>Done</Badge>;
}

type StickyDemoRow = DemoJob & { step: string; waiting: string; duration: string; updated: string; branch: string };

const stickyDemoRows: StickyDemoRow[] = [
  { id: "1", title: "Fix login redirect loop", project: "shop", state: "running", node: "write", age: "4m", step: "Write code", waiting: "No free slot until 14:32", duration: "18m", updated: "2m ago", branch: "factory/job-1" },
  { id: "2", title: "Add dark mode to settings", project: "pippo", state: "waiting", node: "human-code-review", age: "12m", step: "Human code review", waiting: "Review", duration: "42m", updated: "12m ago", branch: "factory/job-2" },
  { id: "3", title: "Upgrade to React 19", project: "blog", state: "failed", node: "test", age: "1h", step: "Vitest", waiting: "HARNESS_ERROR", duration: "1h 08m", updated: "1h ago", branch: "factory/job-3" },
  { id: "4", title: "Rust check for clippy warnings", project: "space-game", state: "succeeded", node: "commit", age: "3h", step: "Git commit", waiting: "Delivered", duration: "3h 24m", updated: "3h ago", branch: "factory/job-4" },
  { id: "5", title: "Keep the requested page after login", project: "shop", state: "running", node: "test", age: "5m", step: "Vitest", waiting: "Next check 14:32", duration: "5m", updated: "now", branch: "factory/job-5" },
];

function StickyColumnDemo() {
  const [opened, setOpened] = useState<StickyDemoRow | null>(null);
  return (
    <>
      <div className={g.stickyDemo}>
        <TextTable hover stickyLastColumn label="Jobs with a sticky last column">
          <thead>
            <tr>
              <th scope="col">Job</th>
              <th scope="col">Project</th>
              <th scope="col">State</th>
              <th scope="col">Step</th>
              <th scope="col">Waiting for</th>
              <th scope="col">Duration</th>
              <th scope="col">Updated</th>
              <th scope="col">Branch</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {stickyDemoRows.map((row) => (
              <tr key={row.id}>
                <td>{row.title}</td>
                <td>{row.project}</td>
                <td><StateBadge state={row.state} /></td>
                <td>{row.step}</td>
                <td>{row.waiting}</td>
                <td>{row.duration}</td>
                <td>{row.updated}</td>
                <td><Text mono size="sm">{row.branch}</Text></td>
                <td><Button size="sm" onClick={() => setOpened(row)}>Open demo</Button></td>
              </tr>
            ))}
          </tbody>
        </TextTable>
      </div>
      <Dialog
        open={opened !== null}
        onOpenChange={(open) => { if (!open) setOpened(null); }}
        title={opened?.title ?? "Job"}
        description="Opened from the sticky last column."
        footer={<Button variant="primary" onClick={() => setOpened(null)}>Close</Button>}
      >
        {opened && <Details>
          <dt>Project</dt><dd>{opened.project}</dd>
          <dt>State</dt><dd><StateBadge state={opened.state} /></dd>
          <dt>Step</dt><dd>{opened.step}</dd>
          <dt>Waiting for</dt><dd>{opened.waiting}</dd>
          <dt>Branch</dt><dd><Text mono size="sm">{opened.branch}</Text></dd>
        </Details>}
      </Dialog>
    </>
  );
}

function MoreComponents() {
  const toasts = useToasts();
  const [showSaveError, setShowSaveError] = useState(false);
  const [validationRun, setValidationRun] = useState(0);
  usePersistentErrorToast("Settings not saved", showSaveError ? "table settings has 9 columns but 8 values were supplied" : null);
  useToastMessage(validationRun > 0 ? {
    id: "showcase-validation", title: "Workflow issue",
    description: `Run ${validationRun}: GitHub PR needs the spec from Review Spec.`,
    tone: "warning", timeout: 0,
  } : null);
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState("brand.md");
  const [tab, setTab] = useViewState("showcase.tab", "graph");
  const [loginCode, setLoginCode] = useState("");
  return (
    <>
      <Section title="Buttons" note="Press any button: it gives a little under the finger. Hover the icon buttons for tooltips.">
        <Example caption="Variants" double>
          <div className={g.guide}>
            <Button variant="primary" icon={<PlusIcon />}>New job</Button>
            <Text tone="muted">Primary: the one main action of a page or dialog. At most one per view.</Text>
            <Button>Cancel</Button>
            <Text tone="muted">Secondary: the default for every other action, such as Cancel, Edit or Retry.</Text>
            <Button variant="ghost">Skip</Button>
            <Text tone="muted">Ghost: minor actions inside lists, rows and toolbars, where a frame would add noise.</Text>
            <Button variant="danger" icon={<TrashIcon />}>Delete</Button>
            <Text tone="muted">Danger: actions that destroy or cannot be undone. Ask for confirmation first.</Text>
            <Button variant="link">Open parent job</Button>
            <Text tone="muted">Link: navigation to another page, inline with text or details.</Text>
          </div>
        </Example>
        <Example caption="Order in a dialog or form footer" double>
          <div className={g.guide}>
            <div className={g.confirmFooter}>
              <Button variant="danger">Discard</Button>
              <div className={g.row}><Button>Cancel</Button><Button variant="primary">Save and leave</Button></div>
            </div>
            <Text tone="muted">Danger sits alone on the left; Cancel and the one primary action sit last on the right. Labels are verbs, never OK or Yes.</Text>
            <div className={g.row}>
              <Button>Request changes</Button>
              <Button>Reject</Button>
              <Button variant="primary">Approve</Button>
            </div>
            <Text tone="muted">Negative decisions are secondary, not danger: rejecting is a normal choice and destroys nothing.</Text>
          </div>
        </Example>
        <Example caption="Sizes and states">
          <div className={g.row}>
            <Button size="sm">Small</Button>
            <Button>Medium (default)</Button>
            <Button size="lg">Large</Button>
            <Button disabled>Disabled</Button>
            <Button variant="primary" loading={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 1600); }}>Click to load</Button>
          </div>
        </Example>
        <Example caption="Icon buttons with tooltip">
          <div className={g.row}>
            <IconButton label="Pause" shortcut="Space" icon={<PauseIcon />} />
            <IconButton label="Resume" icon={<PlayIcon />} />
            <IconButton label="Stop" icon={<StopIcon />} />
            <IconButton label="Retry" icon={<RefreshIcon />} />
            <Menu
              align="end"
              trigger={<Button variant="ghost" icon={<MoreIcon />} aria-label="More" />}
              items={[
                { label: "Open in terminal", onSelect: () => undefined, shortcut: "Ctrl T" },
                { label: "Copy branch name", onSelect: () => undefined },
                "separator",
                { label: "Archive", onSelect: () => undefined },
                { label: "Delete job", icon: <TrashIcon />, danger: true, onSelect: () => setConfirm(true) },
              ]}
            />
          </div>
        </Example>
      </Section>

      <Section title="Status and feedback" note="Badges for job states, counters, inline errors, progress and loading placeholders. Page messages are toasts.">
        <Example caption="Job states">
          <div className={g.row}>
            <StateBadge state="running" />
            <StateBadge state="waiting" />
            <StateBadge state="failed" />
            <StateBadge state="succeeded" />
            <Badge>Paused</Badge>
          </div>
        </Example>
        <Example caption="Counters and keys">
          <div className={g.row}>
            <span className={g.inline}><InboxIcon /> Inbox <Count value={3} /></span>
            <span className={g.inline}><ChatIcon /> Project Manager <Count value={12} /></span>
            <span className={g.inline}>Search <Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
          </div>
        </Example>
        <Example caption="Progress and loading">
          <div className={g.stack}>
            <Progress value={62} label="Example progress" />
            <Progress value={null} label="Loading progress" />
            <div className={g.row}><Spinner /> <span className={g.output}>Checking the login…</span></div>
            <Skeleton width="70%" />
            <Skeleton width="45%" />
          </div>
        </Example>
        <Example caption="Provider quota windows" double>
          <QuotaWindows windows={[
            { kind: "five_hour", usedPercent: 38, resetsAt: null, resetText: "18 Nov, 15:40" },
            { kind: "weekly", usedPercent: 78, resetsAt: null, resetText: "24 Nov, 08:00" },
          ]} />
        </Example>
        <Example caption="Quota near the limit" double>
          <QuotaWindows windows={[
            { kind: "five_hour", usedPercent: 94, resetsAt: null, resetText: "18 Nov, 15:40" },
          ]} />
        </Example>
        <Example caption="Quota unavailable">
          <QuotaWindows windows={[]} />
        </Example>
        <Example caption="Inline error">
          <div className={g.stack}>
            <ErrorText error="The job could not start." />
            <ErrorText error={["The job could not start.", "The workflow has no start node."]} />
          </div>
        </Example>
        <Example caption="Inline notices">
          <div className={g.stack}>
            <Notice tone="accent" title="Accounts were checked">Claude Code and Codex are working.</Notice>
            <Notice tone="success">PE/CORE set up Claude Code and Codex: 8 profiles added.</Notice>
            <Notice tone="warning" title="Log in to github.com" action={<Button size="sm" variant="primary">Log in</Button>}>
              The project's Git host has no login yet.
            </Notice>
            <Notice tone="danger" title="Codex is logged out">Jobs that use it wait until you log in again.</Notice>
          </div>
        </Example>
        <Example caption="Text tones">
          <div className={g.stack}>
            <Text tone="accent">Running</Text>
            <Text tone="success">Succeeded</Text>
            <Text tone="warning">Waiting for you</Text>
            <Text tone="danger">Failed</Text>
            <Text tone="neutral">Rejected</Text>
            <Text tone="muted">Muted</Text>
          </div>
        </Example>
      </Section>

      <Section title="Login panel" note="The Settings rows show this panel. Output stays under Details, Cancel stops the login, and a failure is an inline error.">
        <Example caption="Waiting for the browser">
          <LoginPanel
            show
            active
            checking={false}
            failure={null}
            lines={["Starting login…", "Open the page and sign in."]}
            readsCode={false}
            url="https://claude.example.test/login"
            code=""
            onCodeChange={() => undefined}
            onSend={() => undefined}
            onOpen={() => undefined}
            onCopy={() => undefined}
            onCancel={() => undefined}
          />
        </Example>
        <Example caption="Asking for a code">
          <LoginPanel
            show
            active
            checking={false}
            failure={null}
            lines={["Enter the code from the page."]}
            readsCode
            url="https://opencode.example.test/login"
            code={loginCode}
            onCodeChange={setLoginCode}
            onSend={() => setLoginCode("")}
            onOpen={() => undefined}
            onCopy={() => undefined}
            onCancel={() => undefined}
          />
        </Example>
        <Example caption="Error">
          <LoginPanel
            show
            active={false}
            checking={false}
            failure="The login did not complete. Try again."
            lines={["login ended (exit 1); state: logged_out"]}
            readsCode={false}
            code=""
            onCodeChange={() => undefined}
            onSend={() => undefined}
            onOpen={() => undefined}
            onCopy={() => undefined}
            onCancel={() => undefined}
          />
        </Example>
      </Section>

      <Section title="Overlays" note="Dialogs scale in over a blurred backdrop; toasts stack and expand on hover, swipe right to dismiss. An error the user must act on stays until it is fixed or dismissed.">
        <Example caption="Dialog">
          <div className={g.row}>
            <Button onClick={() => setDialog(true)}>New project…</Button>
            <Button variant="danger" onClick={() => setConfirm(true)}>Delete job…</Button>
          </div>
        </Example>
        <Example caption="Toasts">
          <div className={g.row}>
            <Button
              icon={<BellIcon />}
              onClick={() => toasts.add({ title: "Job finished", description: `“Fix login redirect loop” is ready for review.`, type: "success" })}
            >
              Success toast
            </Button>
            <Button
              onClick={() => toasts.add({
                title: "Log in to github.com", description: "The project's Git host has no login yet.", type: "warning", timeout: 0,
                actionProps: { children: "Log in", onClick: () => undefined },
              })}
            >
              Actionable toast
            </Button>
            <Button
              onClick={() => toasts.add({ title: "Workflow issue", description: "GitHub PR needs the spec from Review Spec.", type: "danger", timeout: 0, priority: "high" })}
            >
              Persistent error
            </Button>
            <Button
              onClick={() => toasts.add({ title: "Item resolved", description: "Nothing else waits for you.", type: "neutral" })}
            >
              Neutral toast
            </Button>
            <Button onClick={() => setValidationRun((run) => run + 1)}>Update the same toast</Button>
            {validationRun > 0 && <Button variant="ghost" onClick={() => setValidationRun(0)}>Clear validation toast</Button>}
          </div>
        </Example>
        <Example caption="Settings save error">
          <Button onClick={() => setShowSaveError((shown) => !shown)}>
            {showSaveError ? "Simulate successful save" : "Show save error"}
          </Button>
        </Example>
        <Example caption="Tooltip">
          <Tooltip content="Runs the workflow from the first step" shortcut="Enter"><Button>Run</Button></Tooltip>
        </Example>
      </Section>

      <Section title="Data" note="Stats link to their list; rows are keyboard focusable; tabs slide their indicator; a long table can keep its last column in place.">
        <div className={g.wide}>
          <Stats>
            <Stat value={3} label="Need you" tone="attention" onClick={() => undefined} />
            <Stat value={2} label="Running" />
            <Stat value={1} label="Failed" tone="danger" onClick={() => undefined} />
            <Stat value="184k" label="Tokens today" />
            <Stat value="$1.92" label="Cost today" />
          </Stats>
        </div>
        <div className={g.wide}>
          <Card title="Active jobs" actions={<Button size="sm" variant="ghost">View all</Button>} padded={false}>
            <Table
              label="Active jobs"
              rows={demoJobs}
              rowKey={(j) => j.id}
              onRowClick={() => undefined}
              columns={[
                { key: "title", header: "Title", cell: (j) => j.title },
                { key: "project", header: "Project", cell: (j) => j.project, muted: true, width: 120 },
                { key: "state", header: "State", cell: (j) => <StateBadge state={j.state} />, width: 120 },
                { key: "node", header: "Step", cell: (j) => j.node, muted: true, width: 130 },
                { key: "age", header: "Started", cell: (j) => j.age, muted: true, align: "end", width: 80 },
              ]}
            />
          </Card>
        </div>
        <div className={g.wide}>
          <TextTable>
            <thead><tr><th>Agent</th><th>Model</th><th>Effort</th></tr></thead>
            <tbody>
              <tr><td>Agent A</td><td><code>opus</code></td><td>high</td></tr>
              <tr><td>Agent B</td><td><code>gpt-6.2-sol</code></td><td>high</td></tr>
            </tbody>
          </TextTable>
        </div>
        <div className={g.wide}>
          <TextTable hover>
            <thead><tr><th>Title</th><th>State</th></tr></thead>
            <tbody>
              <tr><IndentedCell depth={0}>Parent job</IndentedCell><td><Badge tone="success">Done</Badge></td></tr>
              <tr><IndentedCell depth={1}>Child job</IndentedCell><td><Badge tone="accent">Running</Badge></td></tr>
              <tr><IndentedCell depth={2}>Grandchild job</IndentedCell><td><Badge>Queued</Badge></td></tr>
            </tbody>
          </TextTable>
        </div>
        <div className={g.wide}>
          <Example caption="Sticky last column with horizontal overflow and a working action">
            <StickyColumnDemo />
          </Example>
        </div>
        <Example caption="Details (label and value)">
          <Details>
            <dt>Model</dt><dd>opus</dd>
            <dt>Tokens</dt><dd>12,400 in · 1,830 out</dd>
            <dt>Cost</dt><dd>$0.21</dd>
          </Details>
        </Example>
        <Example caption="Account row">
          <Card padded>
            <ItemList label="Account row example">
              <AccountRow name="GitHub" logo="github" badges={<AccountStateBadge state="logged_in" />} detail="ada · github.com"
                actions={<Button size="sm">Check</Button>} enabled switchLabel="Enable GitHub" onEnabledChange={() => undefined} />
              <AccountRow name="OpenCode" logo="opencode" badges={<HarnessStatusBadge status={{ state: "no_models" }} />} detail="OpenCode offers no usable models."
                actions={<Button size="sm" disabled>No models available</Button>} enabled switchLabel="Enable OpenCode" onEnabledChange={() => undefined} />
              <AccountRow name="Codex" logo="openai" badges={<HarnessStatusBadge status={{ state: "not_ready", reason: "error" }} />} detail="The model check failed."
                actions={<Button size="sm">Retry</Button>} enabled switchLabel="Enable Codex" onEnabledChange={() => undefined} />
            </ItemList>
          </Card>
        </Example>
        <Example caption="List">
          <List label="Knowledge files">
            {["brand.md", "glossary.md", "release-notes.md"].map((name) => <ListItem key={name} mono active={file === name} onClick={() => setFile(name)}>{name}</ListItem>)}
            <ListItem disabled>Disabled</ListItem>
          </List>
        </Example>
        <div className={g.wide}>
          <Tabs
            value={tab}
            onValueChange={setTab}
            tabs={[
              { value: "graph", label: "Graph", content: <span className={g.output}>The workflow graph goes here.</span> },
              { value: "history", label: "History", content: <span className={g.output}>Every attempt with its logs.</span> },
              { value: "diff", label: "Changes", content: <span className={g.output}>The diff against the target branch.</span> },
            ]}
          />
        </div>
        <div className={g.wide}>
          <Card padded>
            <EmptyState
              icon={<InboxIcon />}
              title="Nothing needs you"
              action={<Button variant="primary" icon={<ArrowUpIcon />}>Give the Assistant a task</Button>}
            >
              When a job waits for a review or a decision, it shows up here.
            </EmptyState>
          </Card>
        </div>
        <Example caption="Empty state, compact">
          <EmptyState size="compact" title="No matching nodes" />
        </Example>
      </Section>

      <Dialog
        open={dialog}
        onOpenChange={setDialog}
        title="New project"
        description="PE/CORE creates the folder and the repository for you."
        footer={<><Button onClick={() => setDialog(false)}>Cancel</Button><Button variant="primary" onClick={() => setDialog(false)}>Create</Button></>}
      >
        <TextField label="Name" defaultValue="space-game" autoFocus />
        <Select label="Workflow" options={recipes} defaultValue="feature" />
      </Dialog>
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete “Upgrade to React 19”?"
        description="Its branch, logs and artifacts are removed. This cannot be undone."
        width={400}
        initialFocus={cancelRef}
        footerLayout="split"
        footer={<><Button variant="danger" onClick={() => setConfirm(false)}>Delete</Button><Button ref={cancelRef} onClick={() => setConfirm(false)}>Cancel</Button></>}
      />
    </>
  );
}
