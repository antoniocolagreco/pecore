import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { agentColors, commandFilesAccessNote } from "@pecore/schemas";
import type { ModelAccount, NodeAgent, ProjectManagerIdentity } from "@pecore/schemas";
import { AgentCard } from "../ds/agent-card";
import { BoundaryCard, NodeCard } from "../ds/node-card";
import { AssistantAvatar, ProjectManagerAvatar } from "../ds/project-manager";
import { AiLogo } from "../ds/ai-logo";
import { DefinitionIcon, DefinitionIconField } from "../ds/definition-icon";
import { Button, IconButton } from "../ds/button";
import { Page, PageContent } from "../ds/page";
import { FieldHelp } from "../ds/overlay";
import { Switch } from "../ds/choice";
import { Alert, Badge, Card, Section as FormSection } from "../ds/feedback";
import { FieldFrame, FieldGroup, FieldLabel, TextField } from "../ds/field";
import { Columns, FieldRow, RowList, Stack } from "../ds/layout";
import * as icons from "../ds/icons";
import { EyeIcon, EyeOffIcon, PlusIcon, RefreshIcon, SparkIcon, TrashIcon } from "../ds/icons";import { Select } from "../ds/select";
import { NumberField, Segmented } from "../ds/values";
import g from "./gallery.module.css";

export function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section id={slug(title)} className={g.section}>
      <h2 className={g.sectionTitle}>{title}</h2>
      {note && <p className={g.sectionNote}>{note}</p>}
      <div className={g.grid}>{children}</div>
    </section>
  );
}

export function Example({ caption, double, children }: { caption: string; double?: boolean; children: ReactNode }) {
  return (
    <div className={double ? `${g.example} ${g.double}` : g.example}>
      <span className={g.caption}>{caption}</span>
      {children}
    </div>
  );
}

function useRootChanges(): number {
  const [version, setVersion] = useState<number>(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "style"] });
    return () => observer.disconnect();
  }, []);
  return version;
}

function tokenValue(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const rules: { title: string; items: ReactNode[] }[] = [
  {
    title: "Components",
    items: [
      <>Build screens only from <code>ds/</code> (this page). The <code>Page</code> visual shell, <code>PageContent</code> and <code>pageWidth</code> live in <code>ds/page.tsx</code>; the app container <code>components/Page.tsx</code> adds scroll restoration. Every other visual component, domain ones included, lives in <code>ds/</code>. Screens only compose them. One component per kind: a button is <code>Button</code> (<code>variant="link"</code> for a link inside text or a table), a pick list is <code>List</code> with <code>ListItem</code>, an on/off tag is <code>Chip</code>, a frame is <code>Card</code>, fields one under another are <code>Stack</code>, fields side by side are <code>Columns</code>, a row of fields with a remove action is <code>FieldRow</code>, buttons in a row are <code>Inline</code>, a read-only value is <code>ReadOnlyField</code>, a popup is <code>Dialog</code>, an empty list is <code>EmptyState</code>, a notice is <code>Alert</code>, a table is <code>Table</code> or <code>TextTable</code>, a label and value list is <code>Details</code>.</>,
      <>No screen CSS sets a colour, font, spacing or border. It only places elements. No native <code>&lt;button&gt;</code>, <code>&lt;input&gt;</code>, <code>&lt;select&gt;</code> or <code>&lt;textarea&gt;</code> in screens. A colour is chosen with <code>ColorPicker</code>: one of the 18 hues.</>,
      <>Before writing a new component, look here. If one is close, extend it in <code>ds/</code> instead of copying it into a screen.</>,
      <>A new or changed component is added to this page in the same commit.</>,
    ],
  },
  {
    title: "Tokens",
    items: [
      <>Colours only as <code>var(--token)</code> from the Colours section. No hex, <code>rgb()</code> or named colours in screens: every theme must still work.</>,
      <>Text, control, row, icon and radius sizes only from the size tokens. No text smaller than <code>--text-size-sm</code> (14 px).</>,
      <>Spacing uses the role tokens; the <code>--space-1</code> to <code>--space-8</code> scale is only for internal details without a role. Screen CSS places elements and writes no spacing, colour, font or border; anything visual moves into <code>ds/</code>. No padding, gap or margin writes its own px value.</>,
      <>Font weights: 400 body, 500 controls and emphasis, 600 titles and labels, 650 page titles.</>,
      <>Colour is never the only signal: a state also has its icon or dot and its label.</>,
    ],
  },
  {
    title: "Messages",
    items: [
      <>Every message for the user is an <code>Alert</code> with its tone: <code>accent</code> for information, <code>success</code> for success, <code>warning</code> for warnings, <code>danger</code> for errors, <code>neutral</code> for neutral statuses.</>,
      <>A healthy, lasting state is a row, an icon or a badge, never an <code>Alert</code>. An <code>Alert</code> marks a problem or the result of an action the user just took.</>,
      <>A save confirmation (“Saved”) disappears three seconds after the save.</>,
      <>Use <code>ErrorText</code> for an error: it renders the danger <code>Alert</code> and shows the error's message, never a raw JSON object or an <code>Error</code> object.</>,
      <>Inline validation stays under its field with the field's <code>error</code> prop. Descriptions, help text and empty states are not messages.</>,
    ],
  },
  {
    title: "Pages",
    items: [
      <>Every page uses <code>Page</code>: the title at the top left, the actions at the top right. The visual shell is in <code>ds/page.tsx</code>; the app container adds scroll restoration. Fixed-width content inside a full-width page uses <code>PageContent</code>.</>,
      <>One main action, primary style with an icon (“New job”). Every other action is secondary or ghost.</>,
      <>Work definitions (nodes, recipes, knowledge, project settings) have Save at the top right, disabled until something changes. App preferences save by themselves.</>,
      <>Full-width pages use the whole content column. Forms, wizards and fixed-width tab content are narrow and centred, with their buttons at the bottom; a full-width page keeps its title, actions and tabs full width. Only editors with a work area fill the window height.</>,
      <>Each setting is changed on one page; other pages show it read-only with a link to that page.</>,
    ],
  },
  {
    title: "Words",
    items: [
      <>Short labels in sentence case: “New job”, not “Create New Job”.</>,
      <>Say what the user sees and can do, not how the engine works. No internal names (tables, events, states) in the UI.</>,
      <>Empty states name the next action. Errors say what failed and what to do.</>,
    ],
  },
];

export function Rules() {
  return (
    <Section title="Rules" note="Read these before changing any screen. They apply to people and to coding agents; docs/ui-design.md has the full page rules.">
      {rules.map((group) => (
        <Example key={group.title} caption={group.title}>
          <ul className={g.rules}>
            {group.items.map((item, i) => <li key={i}>{item}</li>)}
          </ul>
        </Example>
      ))}
    </Section>
  );
}

type Token = { name: string; use: string };

const colorGroups: { title: string; kind: "fill" | "text" | "line" | "shadow"; tokens: Token[] }[] = [
  {
    title: "Accent",
    kind: "fill",
    tokens: [
      { name: "--accent", use: "focus, links, highlighted text, running" },
      { name: "--accent-hover", use: "hover of accent text" },
      { name: "--accent-fill", use: "primary buttons, selected items" },
      { name: "--accent-fill-hover", use: "hover of accent fills" },
      { name: "--on-accent", use: "text on accent fills" },
    ],
  },
  {
    title: "Hues",
    kind: "fill",
    tokens: agentColors.map(({ hue, name }) => ({ name: `--hue-${hue}`, use: name })),
  },
  {
    title: "Status",
    kind: "fill",
    tokens: [
      { name: "--success", use: "succeeded, success outcomes" },
      { name: "--warning", use: "needs you, waiting, queued" },
      { name: "--danger", use: "failed, validation errors, delete" },
      { name: "--text-3", use: "paused, stopped, skipped, disabled" },
    ],
  },
  {
    title: "Surfaces",
    kind: "fill",
    tokens: [
      { name: "--bg", use: "page background" },
      { name: "--surface", use: "cards and panels" },
      { name: "--control-bg", use: "fields and secondary buttons" },
      { name: "--fill", use: "hover background" },
      { name: "--fill-strong", use: "selected background" },
      { name: "--material", use: "popovers, menus, sticky bars (with --blur)" },
    ],
  },
  {
    title: "Code",
    kind: "text",
    tokens: [
      { name: "--code-name", use: "names and properties in code" },
      { name: "--code-string", use: "strings in code" },
      { name: "--code-number", use: "numbers in code" },
      { name: "--code-keyword", use: "keywords and literals in code" },
      { name: "--code-comment", use: "comments and punctuation in code" },
    ],
  },
  {
    title: "Text",
    kind: "text",
    tokens: [
      { name: "--text", use: "body text" },
      { name: "--text-2", use: "secondary text, descriptions" },
      { name: "--text-3", use: "hints, placeholders, captions" },
      { name: "--accent", use: "links" },
    ],
  },
  {
    title: "Lines and focus",
    kind: "line",
    tokens: [
      { name: "--separator", use: "dividers, card outlines, table rows" },
      { name: "--recipe-grid", use: "recipe editor grid, quieter than --separator in dark themes" },
      { name: "--control-border", use: "field and button borders" },
      { name: "--control-border-hover", use: "hovered field borders" },
      { name: "--ring", use: "keyboard focus ring" },
      { name: "--ring-danger", use: "focus ring of a field with an error" },
    ],
  },
  {
    title: "Shadows",
    kind: "shadow",
    tokens: [
      { name: "--control-shadow", use: "fields and secondary buttons" },
      { name: "--popover-shadow", use: "menus, selects, dialogs" },
      { name: "--knob-shadow", use: "switch and slider knobs" },
    ],
  },
];

function Swatch({ token, kind }: { token: Token; kind: "fill" | "text" | "line" | "shadow" }) {
  const style: CSSProperties =
    kind === "fill" ? { background: `var(${token.name})` }
    : kind === "text" ? { color: `var(${token.name})` }
    : kind === "line" ? { boxShadow: token.name.startsWith("--ring") ? `0 0 0 3px var(${token.name})` : `inset 0 0 0 1.5px var(${token.name})` }
    : { boxShadow: `var(${token.name})`, background: "var(--control-bg)" };
  return (
    <div className={g.token}>
      <span className={`${g.swatch} ${kind === "text" ? g.swatchText : ""}`} style={style}>{kind === "text" ? "Aa" : null}</span>
      <span className={g.tokenText}>
        <code>{token.name}</code>
        <span className={g.tokenUse}>{token.use}</span>
        {kind !== "shadow" && <span className={g.tokenValue}>{tokenValue(token.name)}</span>}
      </span>
    </div>
  );
}

export function Colors() {
  useRootChanges();
  return (
    <Section title="Colours" note="Every colour is a token. The values below are the current theme's; switch theme above to see them change.">
      {colorGroups.map((group) => (
        <Example key={group.title} caption={group.title}>
          <div className={g.tokens}>
            {group.tokens.map((token) => <Swatch key={token.name} token={token} kind={group.kind} />)}
          </div>
        </Example>
      ))}
    </Section>
  );
}

const textSizes: Token[] = [
  { name: "--text-size-xl", use: "page titles" },
  { name: "--text-size-lg", use: "section and dialog titles" },
  { name: "--text-size-md", use: "emphasis" },
  { name: "--text-size", use: "body text and controls" },
  { name: "--text-size-sm", use: "captions, badges, table headers, chat, logs and code" },
];

const weights: { weight: number; use: string }[] = [
  { weight: 400, use: "body text" },
  { weight: 500, use: "buttons, controls, emphasis" },
  { weight: 600, use: "section titles, labels, table headers" },
  { weight: 650, use: "page titles" },
];

export function Typography() {
  useRootChanges();
  return (
    <Section title="Typography" note="Inter for text, JetBrains Mono for code, paths and logs. Line height --line-height (1.5).">
      <div className={g.wide}>
        <Example caption="Sizes">
          <div className={g.typeScale}>
            {textSizes.map((size) => (
              <div key={size.name} className={g.typeRow}>
                <span style={{ fontSize: `var(${size.name})` }}>Run the tests and open a pull request</span>
                <span className={g.tokenText}>
                  <code>{size.name}</code>
                  <span className={g.tokenUse}>{tokenValue(size.name)} · {size.use}</span>
                </span>
              </div>
            ))}
          </div>
        </Example>
      </div>
      <Example caption="Weights">
        <div className={g.stack}>
          {weights.map((w) => (
            <div key={w.weight} className={g.tokenText}>
              <span style={{ fontWeight: w.weight }}>Fix login redirect loop</span>
              <span className={g.tokenUse}>{w.weight} · {w.use}</span>
            </div>
          ))}
        </div>
      </Example>
      <Example caption="Fonts">
        <div className={g.stack}>
          <div className={g.tokenText}>
            <span style={{ fontFamily: "var(--font)" }}>The quick brown fox jumps over the lazy dog 0123456789</span>
            <code>--font</code>
          </div>
          <div className={g.tokenText}>
            <span style={{ fontFamily: "var(--mono)", fontSize: "var(--text-size-sm)" }}>git push origin factory/01JQ7 --force-with-lease</span>
            <code>--mono</code>
          </div>
        </div>
      </Example>
    </Section>
  );
}

const sizeGroups: { title: string; tokens: Token[]; shape: "height" | "square" | "radius" }[] = [
  { title: "Controls", shape: "height", tokens: [{ name: "--control-h-lg", use: "large buttons and fields" }, { name: "--control-h", use: "buttons, fields, selects" }, { name: "--control-h-sm", use: "small buttons and fields" }] },
  { title: "Rows", shape: "height", tokens: [{ name: "--row-h-lg", use: "table rows" }, { name: "--row-h", use: "menu and list rows" }, { name: "--row-h-sm", use: "table headers, compact rows" }, { name: "--mini-h", use: "buttons inside fields" }, { name: "--tag-h", use: "badges, counters, key hints" }] },
  { title: "Icons", shape: "square", tokens: [{ name: "--icon-button-size", use: "icon buttons" }, { name: "--icon-button-size-sm", use: "small icon buttons" }, { name: "--icon-size", use: "icon size md" }, { name: "--icon-size-sm", use: "icon next to text (default)" }, { name: "--icon-size-xs", use: "arrows and crosses in fields" }] },
  { title: "Radius", shape: "radius", tokens: [{ name: "--radius-lg", use: "cards, panels, dialogs" }, { name: "--radius", use: "fields, buttons, menus" }, { name: "--radius-sm", use: "small items inside controls" }] },
];

const spacingSteps: Token[] = [
  { name: "--space-1", use: "step 1" },
  { name: "--space-2", use: "step 2" },
  { name: "--space-3", use: "step 3" },
  { name: "--space-4", use: "step 4" },
  { name: "--space-5", use: "step 5" },
  { name: "--space-6", use: "step 6" },
  { name: "--space-7", use: "step 7" },
  { name: "--space-8", use: "step 8" },
];

const spacingRoles: { name: string; step: string; use: string }[] = [
  { name: "--space-label", step: "--space-2", use: "between a label and its control" },
  { name: "--space-inline", step: "--space-2", use: "between items in a row" },
  { name: "--space-gap", step: "--space-3", use: "between toolbar, list or row-group items" },
  { name: "--space-field", step: "--space-5", use: "between fields in a panel" },
  { name: "--space-card", step: "--space-5", use: "between cards in a grid" },
  { name: "--space-panel", step: "--space-7", use: "between panels and sections" },
];

export function Spacing() {
  useRootChanges();
  return (
    <Section title="Spacing" note="Two levels: the 4 px scale in ds/tokens.css, and the role tokens on top. Components and pages use roles; a ds component uses a scale step directly only for an internal detail with no role, such as the inside of a chip. A 2 px hairline is only for borders and tight chips.">
      <Example caption="Scale">
        <div className={g.stack}>
          {spacingSteps.map((token) => (
            <div key={token.name} className={g.token}>
              <span className={g.sizeShape} style={{ width: `var(${token.name})`, height: "var(--space-2)" }} />
              <span className={g.tokenText}>
                <code>{token.name}</code>
                <span className={g.tokenUse}>{tokenValue(token.name)} · {token.use}</span>
              </span>
            </div>
          ))}
        </div>
      </Example>
      <Example caption="Roles">
        <div className={g.stack}>
          {spacingRoles.map((role) => (
            <div key={role.name} className={g.token}>
              <span className={g.sizeShape} style={{ width: `var(${role.name})`, height: "var(--space-2)" }} />
              <span className={g.tokenText}>
                <code>{role.name}</code>
                <span className={g.tokenUse}>{tokenValue(role.name)} · {role.step} ({tokenValue(role.step)}) · {role.use}</span>
              </span>
            </div>
          ))}
        </div>
      </Example>
    </Section>
  );
}

export function Sizes() {
  useRootChanges();
  return (
    <Section title="Sizes" note="Components use only these variables, never a written number for text, control, row, icon or radius size.">
      {sizeGroups.map((group) => (
        <Example key={group.title} caption={group.title}>
          <div className={g.stack}>
            {group.tokens.map((token) => (
              <div key={token.name} className={g.token}>
                <span
                  className={g.sizeShape}
                  style={group.shape === "height" ? { height: `var(${token.name})`, width: 56 }
                    : group.shape === "square" ? { height: `var(${token.name})`, width: `var(${token.name})` }
                    : { height: 44, width: 56, borderRadius: `var(${token.name})` }}
                />
                <span className={g.tokenText}>
                  <code>{token.name}</code>
                  <span className={g.tokenUse}>{tokenValue(token.name)} · {token.use}</span>
                </span>
              </div>
            ))}
          </div>
        </Example>
      ))}
    </Section>
  );
}

const iconList: [string, (props: { size?: icons.IconSize }) => ReactNode][] = Object.entries(icons)
  .filter(([name]) => name.endsWith("Icon"))
  .map(([name, icon]) => [name, icon as (props: { size?: icons.IconSize }) => ReactNode]);

export function Icons() {
  return (
    <Section title="Icons" note={`All ${iconList.length} icons from ds/icons.tsx, 16 px grid, 1.5 px stroke, in currentColor. Use size="md" in icon buttons and menus, the default sm next to text. Add a missing icon there; never paste an SVG into a screen.`}>
      <div className={`${g.wide} ${g.icons}`}>
        {iconList.map(([name, Icon]) => (
          <div key={name} className={g.icon}>
            <Icon size="md" />
            <code>{name}</code>
          </div>
        ))}
      </div>
    </Section>
  );
}

const sampleAgent: NodeAgent = {
  id: "developer", name: "Developer", kind: "agent", color: "orange",
  model: { account: "claude", model: "opus", effort: "high" }, compaction: { auto: 262144, max: 524288 },
};

const sampleAccount: ModelAccount = {
  id: "claude", kind: "model", connector: "claude-code", provider: "Anthropic", login: "subscription", email: null, maxParallel: 2,
};

const sampleManagers: { pm: ProjectManagerIdentity; project: string }[] = [
  { pm: { name: "Aura", color: "amber" }, project: "shop" },
  { pm: { name: "Cole", color: "blue" }, project: "blog" },
  { pm: { name: "Chris", color: "red" }, project: "space-game" },
];

export function Surfaces() {
  const [polling, setPolling] = useState(true);
  const [available, setAvailable] = useState(false);
  const [output, setOutput] = useState("spec");
  const [icon, setIcon] = useState("node-default");
  const [filesAccess, setFilesAccess] = useState("read");
  const [commandAccount, setCommandAccount] = useState("@none");
  const [allowWrites, setAllowWrites] = useState(false);
  return (
    <Section title="Cards and panels" note="Surfaces are --surface with a --separator outline. Each group of related fields is a Section: title and description above, fields in its own card. Never draw a new frame with its own border and shadow in a screen.">
      <div className={g.wide}>
        <Example caption="Page header (Page)">
          <div className={g.pageDemo}>
            <Page title="Jobs" actions={<><Button>Import</Button><Button variant="primary" icon={<PlusIcon />}>New job</Button></>}>
              <PageContent><span className={g.muted}>PageContent keeps this block at the shared width inside a full-width page.</span></PageContent>
            </Page>
          </div>
        </Example>
      </div>
      <Example caption="Card with title and action">
        <Card title="Recent jobs" actions={<Button size="sm" variant="ghost">View all</Button>}>
          <span className={g.muted}>Content sits in the card body.</span>
        </Card>
      </Example>
      <Example caption="Card with a description and a footer">
        <Card title="Accounts" description="The accounts this app uses." footer={<>
          <Button size="sm" icon={available ? <EyeOffIcon /> : <EyeIcon />} aria-pressed={available} onClick={() => setAvailable(!available)}>{available ? "Hide unavailable" : "Show unavailable"}</Button>
          <Button size="sm" icon={<RefreshIcon />}>Check</Button>
        </>}>
          <span className={g.muted}>A panel puts its actions in a footer, aligned right.</span>
        </Card>
      </Example>
      <Example caption="Card, padded">
        <Card padded>
          <span className={g.muted}>A card without a title, for a single block.</span>
        </Card>
      </Example>
      <Example caption="Card, padded, with a heading">
        <Card padded>
          <h3>Repository</h3>
          <span className={g.muted}>A settings group on a page.</span>
        </Card>
      </Example>
      <Example caption="Form in one card (Card padded, Stack)">
        <Card padded>
          <TextField label="Timeout" defaultValue="5" suffix="min" />
          <FieldGroup label="Repeat" action={<FieldHelp title="Repeat">Runs the node again while it ends with pending.</FieldHelp>}>
            <RowList label="Repeat"><Stack>
              <Switch label="Repeat while pending" detail="Runs the node again while it ends with pending." checked={polling} onCheckedChange={setPolling} />
              {polling && <Columns>
                <NumberField label="Every" defaultValue={30} unit="sec" fullWidth />
                <NumberField label="Stop after" defaultValue={30} unit="min" fullWidth />
              </Columns>}
            </Stack></RowList>
          </FieldGroup>
        </Card>
      </Example>
      <Example caption="Command Access (FieldGroup, RowList, Segmented, Select, Switch)">
        <Card padded>
          <FieldGroup label="Access">
            <RowList label="Access"><Stack>
              <FieldFrame label="Files Access" labelAction={<FieldHelp title="Files Access">Choose what this command sees of the job's files.</FieldHelp>}
                description={filesAccess === "none" ? "Runs in an empty folder." : filesAccess === "read" ? "Runs in the job's files and cannot change them." : "Runs in the job's files and passes a diff to later nodes."}>
                <Segmented label="Files Access" value={filesAccess} options={[
                  { value: "none", label: "None" }, { value: "read", label: "Read" }, { value: "write", label: "Write" },
                ]} onValueChange={(value) => setFilesAccess(value)} />
              </FieldFrame>
              <Select label="Account Access" value={commandAccount} options={[
                { value: "@none", label: "None" }, { value: "project.account", label: "Project account" },
              ]} onValueChange={(value) => setCommandAccount(value ?? "@none")} description="An account runs this command with its credentials and login." />
              {commandAccount !== "@none" && <FieldFrame>
                <Switch label="Allow writes" checked={filesAccess === "write" || allowWrites} disabled={filesAccess === "write"}
                  detail={filesAccess === "write" ? "On: Files Access Write always asks before each chat run." : "Off: the node only reads, and chats run it without asking. On: chats ask you before each run."}
                  onCheckedChange={setAllowWrites} />
              </FieldFrame>}
            </Stack></RowList>
          </FieldGroup>
        </Card>
      </Example>
      <Example caption="Command Access in protected mode (Account Access disabled)">
        <Card padded>
          <FieldGroup label="Access">
            <RowList label="Access"><Stack>
              <FieldFrame label="Files Access" labelAction={<FieldHelp title="Files Access">Choose what this command sees of the job's files.</FieldHelp>}
                description="Runs in the job's files and cannot change them.">
                <Segmented label="Files Access" value="read" disabled options={[
                  { value: "none", label: "None" }, { value: "read", label: "Read" }, { value: "write", label: "Write" },
                ]} />
              </FieldFrame>
              <Select label="Account Access" value="project.account" disabled options={[
                { value: "@none", label: "None" }, { value: "project.account", label: "Project account" },
              ]} description={commandFilesAccessNote} />
              <FieldFrame>
                <Switch label="Allow writes" checked={false} disabled detail="Off: the node only reads, and chats run it without asking. On: chats ask you before each run." />
              </FieldFrame>
            </Stack></RowList>
          </FieldGroup>
        </Card>
      </Example>
      <Example caption="Rows in a box with a remove action (RowList, FieldRow) and one error alert">
        <Card padded>
          <Stack>
            <FieldLabel action={<FieldHelp title="Results">A result is one way this node can end.</FieldHelp>}>Results</FieldLabel>
            <RowList label="Results" action={<Button size="sm" icon={<PlusIcon />}>Add result</Button>}>
              <FieldRow fields={2} label="Result success" action={<IconButton label="Remove result success" icon={<TrashIcon />} />}>
                <TextField label="Result" defaultValue="success" />
                <Select label="Output" labelAction={<FieldHelp title="Output">What the next nodes receive.</FieldHelp>} value={output} onValueChange={(value) => setOutput(value ?? "")}
                  options={[{ value: "", label: "None" }, { value: "spec", label: "Spec" }, { value: "feedback", label: "Feedback" }]} />
              </FieldRow>
              <FieldRow fields={2} label="Result with an error" action={<IconButton label="Remove result" icon={<TrashIcon />} />}>
                <TextField label="Result" defaultValue="success" error />
                <Select label="Output" value="" options={[{ value: "", label: "None" }]} />
              </FieldRow>
            </RowList>
            <Alert tone="danger">Result “success” is used twice.</Alert>
          </Stack>
        </Card>
      </Example>
      <div className={g.wide}>
        <Example caption="Form panel">
          <FormSection title="General" description="The project's name and the branch new jobs start from.">
            <span className={g.muted}>Fields sit under the panel header.</span>
          </FormSection>
        </Example>
        <Example caption="Danger Zone">
          <FormSection tone="danger" title="Danger Zone" description="Delete arcipelago and its folder on this computer. The remote repository stays." actions={<Button variant="danger" icon={<TrashIcon />}>Delete project</Button>}>
            {null}
          </FormSection>
        </Example>
      </div>
      <div className={g.wide}>
        <Example caption="Node cards (recipes and templates)">
          <div className={g.row}>
            <BoundaryCard boundary="start" />
            <NodeCard icon={<SparkIcon size="md" />} title="Write the fix" kind="agent" />
            <NodeCard icon={<SparkIcon size="md" />} title="Draft the plan" kind="agent" agent={{ name: "Reviewer", color: "sky" }} />
            <NodeCard icon={<icons.PlayIcon size="md" />} title="Run the tests" kind="command" wait={{ intervalSec: 30, timeoutSec: 1800 }} />
            <NodeCard icon={<icons.CheckCircleIcon size="md" />} title="Review the change" kind="human" />
            <NodeCard icon={<SparkIcon size="md" />} title="Bug fix to PR" accentStripe />
            <BoundaryCard boundary="end" />
          </div>
        </Example>
        <Example caption="Definition icons and AI tool logos">
          <div className={g.row}>
            {["node-default", "app-folder", "app-spark", "app-lock"].map((name) => (
              <DefinitionIcon key={name} icons={undefined} type="node" name="example" selected={name} size="lg" />
            ))}
            <AiLogo logo="claude" size="md" />
            <AiLogo logo="github" size="md" />
            <AiLogo logo="openai" size="md" />
            <AiLogo logo="jira" size="md" />
          </div>
        </Example>
        <Example caption="Definition icon field">
          <DefinitionIconField icons={undefined} type="node" name="write-code" value={icon} disabled={false} onChange={setIcon} />
        </Example>
      </div>
      <Example caption="Agent card">
        <div className={g.agentPreview}><AgentCard agent={sampleAgent} account={sampleAccount} /></div>
      </Example>
      <Example caption="Project Manager and Assistant avatars">
        <div className={g.stack}>
          <div className={g.row}>
            <AssistantAvatar />
            <span>Assistant</span>
          </div>
          {sampleManagers.map(({ pm, project }) => (
            <div key={pm.name} className={g.row}>
              <ProjectManagerAvatar pm={pm} />
              <span>{pm.name} - Project Manager</span>
              <Badge>{project}</Badge>
            </div>
          ))}
        </div>
      </Example>
    </Section>
  );
}
