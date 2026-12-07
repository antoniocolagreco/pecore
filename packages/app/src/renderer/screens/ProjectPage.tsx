import { useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { accountEnabled, accountLabel, activeJiraAccountLabel, definitionTitle, forgeHost, projectIdCandidate } from "@pecore/schemas";
import type { DefinitionEntry, ForgeAccount, Project, ProjectForgeView, ProjectRepository, ProjectView, TrackerProvider } from "@pecore/schemas";
import { ProjectManagerSettings } from "./Agents";
import { call } from "../api/client";
import { useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { AccountLoginOutput, useForgeLogin } from "../components/HarnessLogin";
import { useDefinitionIcons } from "../components/useDefinitionIcons";
import { DefinitionIcon } from "../ds/definition-icon";
import { PageActions, PageActionsSlot } from "../components/PageActions";
import { PageContent } from "../ds/page";
import { Page } from "../components/Page";
import { useViewState } from "../components/useViewState";
import { Button, IconButton } from "../ds/button";
import { Item, ItemList, Table, Tabs } from "../ds/data";
import { Badge, Card, EmptyState, ErrorText, Notice, Section, Spinner } from "../ds/feedback";
import { FieldFrame, FieldGroup, TextArea, TextField } from "../ds/field";
import { Columns, Disclosure, FieldRow, Inline, Stack } from "../ds/layout";
import { FolderIcon, LinkIcon, PlusIcon, TrashIcon } from "../ds/icons";
import { Dialog, useToastMessage } from "../ds/overlay";
import type { ToastMessage } from "../ds/overlay";
import { Select } from "../ds/select";
import { Text } from "../ds/text";
import { Segmented } from "../ds/values";
import { JobTable, useJobs } from "./Jobs";
import { KnowledgeBase } from "./KnowledgeBase";
import { object, string } from "./NodeEditor";
import { ProjectsSidebar } from "./Projects";
import { ProjectExportDialog } from "./ProjectShareDialogs";

const pageSize: number = 100;

function Workflows({ id }: { id: string }) {
  const connected: boolean = useConnected();
  const workflowsSearch: string = "?tab=workflows";
  const icons = useDefinitionIcons();
  const dir: string = `projects/${id}/workflows`;
  const templatesDir: string = "templates/workflows";
  const entries = useData(() => call("listDefinitions", { query: { dir } }), [dir], (m) => m.type === "project.updated" && m.projectId === id);
  const available = useData(() => call("listDefinitions", { query: { dir: templatesDir } }), [], (m) => m.type === "definition.changed" && m.path.startsWith(templatesDir + "/"));
  const [name, setName] = useViewState("project.workflows.template", "");
  const [page, setPage] = useViewState("project.workflows.page", 0);
  const add = useAction(async () => {
    await call("instantiate", { body: { kind: "workflow", name, project: id } });
    setName("");
    entries.reload();
  });
  const remove = useAction(async (name: string) => {
    const path: string = `projects/${id}/project.json`;
    const project = await call("getDefinition", { params: { path } });
    const value = object(JSON.parse(project.content));
    if (!Array.isArray(value.workflows)) return;
    const content: string = JSON.stringify({ ...value, workflows: value.workflows.filter((workflow) => workflow !== name) }, null, 2) + "\n";
    await call("saveDefinition", { params: { path }, body: { content, baseSha256: project.sha256 } });
    entries.reload();
  });
  const files: DefinitionEntry[] = (entries.data ?? []).filter((entry) => entry.path.endsWith(".json"));
  const templates: DefinitionEntry[] = (available.data ?? []).filter((entry) => entry.path.endsWith(".json") && entry.errors.length === 0 && !files.some(({ path }) => entry.path === path));
  const start: number = Math.min(page, Math.max(0, Math.ceil(files.length / pageSize) - 1)) * pageSize;
  return (
    <Stack>
      <ErrorText error={entries.error ?? available.error} />
      {entries.loading && !entries.data ? <Spinner /> :
        files.length === 0 && !entries.error ? <EmptyState title="No workflows selected" /> : (
          <Card padded><ItemList label="Workflows">{files.slice(start, start + pageSize).map(({ path, value, errors }) => {
            const name: string = string(object(value).name);
            const title: string = definitionTitle(name, object(value).title);
            return <Item key={path} leading={<DefinitionIcon icons={icons.data} type="workflow" name={name} selected={string(object(value).icon)} size="sm" />}
              title={connected ? <Link to={`/edit/workflow/${path.split("/").map(encodeURIComponent).join("/")}?project=${encodeURIComponent(id)}`} state={{ workflowsSearch }}>{title}</Link> : title}
              badges={errors.length > 0 && <Badge tone="danger">Definition errors</Badge>}
              actions={path.startsWith("templates/") && <Button size="sm" variant="ghost" disabled={!connected || remove.busy} onClick={() => void remove.run(name)}>Remove</Button>} />;
          })}</ItemList></Card>
        )}
      {files.length > pageSize && <Inline>
        <Button disabled={!connected || start === 0} onClick={() => setPage(start / pageSize - 1)}>Previous</Button>
        <Button disabled={!connected || start + pageSize >= files.length} onClick={() => setPage(start / pageSize + 1)}>Show more</Button>
      </Inline>}
      <FieldRow fields={1} action={<Button disabled={!connected || add.busy || !name} onClick={() => void add.run()}>Add to project</Button>}>
        <Select
          label="Add from catalog"
          value={name || null}
          disabled={!connected || add.busy || templates.length === 0}
          onValueChange={(v) => setName(v ?? "")}
          options={templates.map(({ path, value }) => {
            const template: string = path.slice(templatesDir.length + 1, -5);
            return { value: template, label: definitionTitle(template, object(value).title) };
          })}
          placeholder="Choose a workflow"
        />
      </FieldRow>
      <ErrorText error={add.error ?? remove.error} />
    </Stack>
  );
}


type RepositoryForm = { id: string; baseBranch: string; updateBranches: "rebase" | "merge"; services: string; folder: string; remote: boolean; account: string; url: string };
type SettingsForm = { name: string; tracker: string; repositories: RepositoryForm[] };

function useProjectDefinition(id: string) {
  const path: string = `projects/${id}/project.json`;
  const file = useData(() => call("getDefinition", { params: { path } }), [path], (m) => m.type === "definition.changed" && m.path === path);
  const raw: Record<string, unknown> | null = (() => {
    try {
      return file.data ? JSON.parse(file.data.content) as Record<string, unknown> : null;
    } catch {
      return null;
    }
  })();
  return { path, file, raw };
}

function forgeCapabilityText(forge: ProjectForgeView): string {
  if (forge.forge === "git") return "Pushes a branch to an existing repository. No pull request states.";
  const states: string[] = [forge.capabilities.draft ? "draft and ready" : "always ready, no drafts"];
  states.push(forge.capabilities.review ? "change requests" : "change requests unknown");
  states.push(forge.capabilities.ci ? "CI" : "CI unknown");
  states.push("conflicts", "comments");
  return `${states.join(", ")}. ${forge.capabilities.retarget ? "Retarget supported." : "Retarget unsupported."}`;
}

function ProjectSettings({ id, forges, repositoriesInUse, onSaved, headerActions, deleteDisabled, onDelete, deleteNotice }: {
  id: string; forges: Record<string, ProjectForgeView>; repositoriesInUse: ReadonlySet<string>; onSaved(): void; headerActions: ReactNode; deleteDisabled: boolean; onDelete(): void; deleteNotice: ReactNode;
}) {
  const connected: boolean = useConnected();
  const { path, file, raw } = useProjectDefinition(id);
  const accounts = useData(() => call("getAccounts"), [], (m) => m.type === "configuration.changed" && m.kind === "accounts");
  const jira = useData(() => call("getActiveJira"), []);
  const forgeAccounts: ForgeAccount[] = (accounts.data?.value.accounts ?? []).filter((account): account is ForgeAccount => account.kind === "forge" && accountEnabled(account));
  const trackerAccounts: { value: string; label: string; provider: TrackerProvider }[] = [];
  for (const account of accounts.data?.value.accounts ?? []) {
    if (account.kind === "forge" && (account.forge === "github" || account.forge === "gitlab") && accountEnabled(account)) {
      trackerAccounts.push({ value: account.id, label: accountLabel(account), provider: account.forge });
    }
    if (account.kind === "service" && (account.tool === "atlassian" || account.tool === "linear") && accountEnabled(account)) {
      trackerAccounts.push({ value: account.id, label: accountLabel(account), provider: account.tool === "linear" ? "linear" : "jira" });
    }
  }
  if (jira.data) trackerAccounts.push({ value: "active-jira", label: activeJiraAccountLabel(jira.data.site), provider: "jira" });
  const [draft, setDraft] = useViewState<{ values: SettingsForm; sha256: string } | null>("project.settings.draft", null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const storedRepositories: Project["repositories"] = (raw?.repositories as Project["repositories"] | undefined) ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const tracker: Project["tracker"] = raw?.tracker as Project["tracker"] | undefined ?? null;
  const current: SettingsForm | null = raw && {
    name: String(raw.name ?? ""),
    repositories: storedRepositories.map(({ id, baseBranch, updateBranches, services, folder, remote }) => ({
      id, baseBranch, updateBranches, services: services ?? "", folder: folder ?? "", remote: remote !== null,
      account: remote?.account ?? "", url: remote?.url ?? "",
    })),
    tracker: tracker?.account ?? (tracker?.provider === "jira" ? "active-jira" : "project.account"),
  };
  const settings: SettingsForm | null = draft?.values ?? current;
  const repository: RepositoryForm | undefined = settings?.repositories.find(({ id }) => id === selectedId) ?? settings?.repositories[0];
  const value: (RepositoryForm & SettingsForm) | null = settings && repository ? { ...settings, ...repository } : null;
  const stored: ProjectRepository | undefined = storedRepositories.find(({ id }) => id === repository?.id);
  const repo: ProjectRepository["remote"] = stored?.remote ?? null;
  const forge: ProjectForgeView | undefined = repository && forges[repository.id];
  const dirty: boolean = draft !== null && JSON.stringify(draft.values) !== JSON.stringify(current);
  const missingForge: boolean = !!value?.remote && !!accounts.data && forgeAccounts.length === 0;
  const remoteChanged: boolean = !!repo && !!value && (value.remote ? value.url.trim() !== repo.url : true);
  const savedToast: ToastMessage | null = savedAt !== null && value && !dirty
    ? { id: `project-saved:${id}:${savedAt}`, title: "Saved", tone: "success", timeout: 3000 }
    : null;
  useToastMessage(savedToast);
  const setSettings = (changes: Partial<SettingsForm>): void => {
    setSavedAt(null);
    if (file.data && settings) setDraft({ values: { ...settings, ...changes }, sha256: draft?.sha256 ?? file.data.sha256 });
  };
  const set = (changes: Partial<RepositoryForm>): void => {
    if (!settings || !repository) return;
    setSettings({ repositories: settings.repositories.map((item) => item === repository ? { ...item, ...changes } : item) });
  };
  const save = useAction(async () => {
    if (!raw || !value || !draft) return;
    setSubmitted(true);
    if (pickError) return;
    const trackerAccount = trackerAccounts.find(({ value: id }) => id === value.tracker);
    const next = {
      ...raw,
      name: value.name.trim(),
      repositories: value.repositories.map((item): ProjectRepository => {
        const old: ProjectRepository | undefined = storedRepositories.find(({ id }) => id === item.id);
        const host: string = forgeHost(item.url.trim());
        const forge: ForgeAccount | undefined = forgeAccounts.find(({ id, host: domain }) => id === item.account && (!host || host === domain))
          ?? forgeAccounts.find(({ host: domain }) => host === domain);
        return {
          id: item.id, baseBranch: item.baseBranch.trim(), updateBranches: item.updateBranches, services: item.services.trim() || null,
          folder: item.folder.trim() || null, remote: item.remote ? { url: item.url.trim(), account: forge?.id ?? item.account } : null,
          createRepo: item.remote && item.url.trim() === old?.remote?.url ? old.createRepo : null,
        };
      }),
      tracker: value.tracker === current?.tracker ? tracker : trackerAccount ? { provider: trackerAccount.provider, account: trackerAccount.value } : null,
    };
    await call("saveDefinition", { params: { path }, body: { content: JSON.stringify(next, null, 2) + "\n", baseSha256: draft.sha256 } });
    const savedRepositories: { id: string }[] = (JSON.parse((await call("getDefinition", { params: { path } })).content) as Project).repositories;
    setSelectedId(savedRepositories[next.repositories.findIndex(({ id: repositoryId }) => repositoryId === value.id)]?.id ?? null);
    setDraft(null);
    setSavedAt(Date.now());
    file.reload();
    onSaved();
  });
  if (!value || !current) return <ErrorText error={file.error ?? (file.data ? "project.json is not valid JSON." : null)} />;
  const disabled: boolean = !connected || save.busy;
  const folder: string | null = stored?.folder?.replace(/\/+$/, "") || null;
  const host: string = value.url.trim() ? forgeHost(value.url) : "";
  const selectedAccount: ForgeAccount | undefined = forgeAccounts.find(({ id }) => id === value.account);
  const account: ForgeAccount | undefined = selectedAccount && (!host || selectedAccount.host === host)
    ? selectedAccount
    : forgeAccounts.find((entry) => host !== "" && entry.host === host) ?? selectedAccount;
  const valid: boolean = !!value.name.trim() && value.repositories.every((item) => !!item.baseBranch.trim() &&
    (!item.remote || (!!item.url.trim() && (!!item.account || forgeAccounts.some(({ host: domain }) => domain === forgeHost(item.url.trim()))))));
  const pickCompose = async (): Promise<void> => {
    setPickError(null);
    setSubmitted(false);
    const root: string | null = value.folder.trim().replace(/\/+$/, "") || null;
    const picked: string | null = await window.pecore.pickFile(root);
    if (!picked) return;
    if (root === null || !picked.startsWith(`${root}/`)) setPickError(root === null ? "This repository has no folder: enter the folder first." : `Choose a file inside ${root}.`);
    else set({ services: picked.slice(root.length + 1) });
  };
  return (
    <form id="project-settings" onSubmit={(e) => { e.preventDefault(); if (dirty && valid && !disabled) void save.run(); }}>
      <Stack gap="panel">
      <Section title="General" description="Project name and tracker account.">
          <TextField label="Name" value={value.name} onValueChange={(name) => setSettings({ name })} disabled={disabled} error={value.name.trim() ? undefined : "Give the project a name."} />
          <Select label="Tracker account" value={value.tracker} disabled={disabled}
            description="Used by the Project Manager and by Agent nodes set to Project account."
            options={[{ value: "project.account", label: "Use repository account" }, ...trackerAccounts,
              ...(value.tracker !== "project.account" && !trackerAccounts.some(({ value: id }) => id === value.tracker) ? [{ value: value.tracker, label: "Account unavailable" }] : [])]}
            onValueChange={(tracker) => setSettings({ tracker: tracker ?? "project.account" })} />
      </Section>
      <Section title="Repositories" description="Each job works in one repository." actions={<Button icon={<PlusIcon />} disabled={disabled} onClick={() => {
        let index: number = 1;
        const used: Set<string> = new Set([...storedRepositories, ...value.repositories].map(({ id }) => id));
        while (used.has(projectIdCandidate("repository", index))) index++;
        const id: string = projectIdCandidate("repository", index);
        setSettings({ repositories: [...value.repositories, { id, baseBranch: "main", updateBranches: "rebase", services: "", folder: "", remote: false, account: "", url: "" }] });
        setSelectedId(id);
      }}>Add repository</Button>}>
          <Select label="Repository to edit" value={value.id} options={value.repositories.map(({ id }) => ({ value: id, label: id }))}
            disabled={disabled} onValueChange={(id) => { setPickError(null); setSelectedId(id); }} />
          <Button disabled={disabled || value.repositories.length === 1 || repositoriesInUse.has(value.id)}
            onClick={() => setSettings({ repositories: value.repositories.filter(({ id }) => id !== value.id) })}>Remove repository</Button>
          {repositoriesInUse.has(value.id) && <Text tone="muted" size="sm">Archive this repository's jobs before removing it.</Text>}
          <TextField label="Base branch" mono value={value.baseBranch} onValueChange={(baseBranch) => set({ baseBranch })} disabled={disabled} description="New jobs start from here." />
          <FieldFrame label="Repository" disabled={disabled}>
            <Segmented wide label="Repository" value={value.remote ? "remote" : "local"} disabled={disabled}
              options={[{ value: "local", label: <><FolderIcon />Local only</> }, { value: "remote", label: <><LinkIcon />Existing remote repository</> }]}
              onValueChange={(mode) => set({ remote: mode === "remote", account: value.account || (forgeAccounts.length === 1 ? forgeAccounts[0]!.id : "") })} />
          </FieldFrame>
          {value.remote && <Columns>
            <Select label="Forge account" value={account?.id ?? null} disabled={disabled || forgeAccounts.length === 0}
              options={forgeAccounts.map((entry) => ({ value: entry.id, label: accountLabel(entry) }))} placeholder="Select an account"
              onValueChange={(id) => set({ account: id ?? "", url: forgeAccounts.find((entry) => entry.id === id)?.host === account?.host ? value.url : "" })} />
            <TextField label="Repository URL" mono value={value.url} onValueChange={(url) => set({ url })} disabled={disabled || !account}
              placeholder={account ? `https://${account.host}/owner/name.git` : undefined} />
          </Columns>}
          {value.remote && <ErrorText error={accounts.error} />}
          <FieldFrame label="Update branches by" disabled={disabled}>
            <Segmented wide label="Update branches by" value={value.updateBranches} disabled={disabled}
              options={[{ value: "rebase", label: "Rebase" }, { value: "merge", label: "Merge" }]}
              onValueChange={(updateBranches) => set({ updateBranches: updateBranches === "merge" ? "merge" : "rebase" })} />
          </FieldFrame>
          {value.remote && forge && <FieldGroup label="Pull request states">
            <Text>{forgeCapabilityText(forge)}</Text>
          </FieldGroup>}
          {missingForge && <Notice tone="warning" title="No Git hosting account">
            Use Log in on this project page for the repository's host.
          </Notice>}
          {remoteChanged && <Notice tone={value.remote ? "accent" : "warning"} title="Remote changed">
            Changing the remote keeps your local files and the old repository. Review the project's workflows for the new setup.
          </Notice>}
          <TextField label="Folder" mono value={value.folder} onValueChange={(folder) => set({ folder })} disabled={disabled}
            description={folder ? "Enter a new path or choose an empty folder to move your copy of the code." : "Choose an existing checkout or an empty folder to create a local copy."}
            action={<Button disabled={disabled} onClick={() => void window.pecore.pickFolder().then((picked) => picked && set({ folder: picked }))}>Choose…</Button>} />
          <TextField label="Services compose file" mono value={value.services} onValueChange={(services) => { setPickError(null); set({ services }); }} disabled={disabled}
            placeholder="Automatic" error={submitted ? pickError ?? undefined : undefined} description="Empty: a compose file at the repository root, if there is one."
            action={<Button disabled={disabled} onClick={() => void pickCompose()}>Choose…</Button>} />
      </Section>
      <Section title="Danger Zone" tone="danger" description={`Delete ${current.name || id} and its repository folders on this computer. The remote repositories stay.`}
        actions={<Button variant="danger" icon={<TrashIcon />} disabled={deleteDisabled} onClick={onDelete}>Delete project</Button>}>
        {deleteNotice}
      </Section>
      <ErrorText error={save.error} />
      <PageActions>
        <Button variant="danger" disabled={!dirty || disabled} onClick={() => setDraft(null)}>Discard</Button>
        {headerActions}
        <Button type="submit" form="project-settings" variant="primary" disabled={!dirty || !valid || disabled} loading={save.busy}>Save</Button>
      </PageActions>
      </Stack>
    </form>
  );
}

type VariableRow = { id: string; name: string; value: VariableValue };
type ScalarKind = "text" | "number" | "boolean" | "null";
type VariableValue = { kind: ScalarKind; text: string } | { kind: "object" | "list"; rows: VariableRow[] };

const variableKinds: { value: VariableValue["kind"]; label: string }[] = [
  { value: "text", label: "Text" }, { value: "number", label: "Number" },
  { value: "boolean", label: "Yes / No" }, { value: "null", label: "Null" },
  { value: "list", label: "List" }, { value: "object", label: "Object" },
];

function variableValue(value: unknown): VariableValue {
  if (value === null) return { kind: "null", text: "" };
  if (typeof value === "object") return {
    kind: Array.isArray(value) ? "list" : "object",
    rows: Object.entries(value).map(([name, item], index) => ({ id: String(index), name, value: variableValue(item) })),
  };
  if (typeof value === "boolean" || typeof value === "number") return { kind: typeof value === "boolean" ? "boolean" : "number", text: String(value) };
  return { kind: "text", text: String(value) };
}

function newVariable(): VariableRow {
  return { id: crypto.randomUUID(), name: "", value: { kind: "text", text: "" } };
}

function VariableTypeSelect({ value, disabled, onChange }: { value: VariableValue; disabled: boolean; onChange(value: VariableValue): void }) {
  return <Select ariaLabel="Value type" value={value.kind} options={variableKinds} disabled={disabled} onValueChange={(next) => {
      const kind: VariableValue["kind"] | undefined = variableKinds.find((option) => option.value === next)?.value;
      if (!kind || kind === value.kind) return;
      if (kind === "list" || kind === "object") {
        const rows: VariableRow[] = "rows" in value ? value.rows : [];
        onChange({ kind, rows: kind === "object" && value.kind === "list" ? rows.map((row, index) => ({ ...row, name: String(index) })) : rows });
      } else onChange({ kind, text: kind === "boolean" ? "true" : kind === "null" || !("text" in value) ? "" : value.text });
  }} />;
}

function VariableCell({ rowPath, value, disabled, onChange }: { rowPath: string; value: VariableValue; disabled: boolean; onChange(value: VariableValue): void }) {
  const [open, setOpen] = useViewState(`project.variables.open:${rowPath}`, false);
  if ("rows" in value) return <Disclosure summary={`${value.rows.length} ${value.kind === "list" ? "items" : "keys"}`} open={open} onOpenChange={setOpen}>
      <VariableTable label={value.kind === "list" ? "List items" : "Object keys"} keyLabel={value.kind === "object" ? "Key" : undefined}
        parent={rowPath} rows={value.rows} disabled={disabled} onChange={(rows) => onChange({ ...value, rows })} />
      <Inline><Button size="sm" icon={<PlusIcon />} disabled={disabled} onClick={() => onChange({ ...value, rows: [...value.rows, newVariable()] })}>{value.kind === "list" ? "Add item" : "Add key"}</Button></Inline>
    </Disclosure>;
  if (value.kind === "null") return null;
  if (value.kind === "boolean") return <Select ariaLabel="Value" value={value.text} options={[{ value: "true", label: "Yes" }, { value: "false", label: "No" }]}
    disabled={disabled} onValueChange={(text) => { if (text) onChange({ ...value, text }); }} />;
  return value.text.includes("\n")
    ? <TextArea ariaLabel="Value" mono value={value.text} disabled={disabled} onValueChange={(text) => onChange({ ...value, text })} />
    : <TextField ariaLabel="Value" mono value={value.text} disabled={disabled} onValueChange={(text) => onChange({ ...value, text })} />;
}

function VariableTable({ label, keyLabel, rows, disabled, onChange, parent = "" }: {
  label: string; keyLabel?: string; rows: VariableRow[]; disabled: boolean; parent?: string;
  onChange(rows: VariableRow[]): void;
}) {
  const update = (id: string, changes: Partial<Pick<VariableRow, "name" | "value">>): void => onChange(rows.map((row) => row.id === id ? { ...row, ...changes } : row));
  return <Table label={label} rows={rows} rowKey={(row) => row.id} columns={[
    ...(keyLabel ? [{ key: "name", header: keyLabel, width: "30%", cell: (row: VariableRow) => <TextField ariaLabel={keyLabel} autoFocus={!row.name} mono disabled={disabled} value={row.name} onValueChange={(name) => update(row.id, { name })} /> }] : []),
    { key: "type", header: "Type", width: "9.5rem", cell: (row) => <VariableTypeSelect value={row.value} disabled={disabled} onChange={(value) => update(row.id, { value })} /> },
    { key: "value", header: "Value", cell: (row) => <VariableCell rowPath={`${parent}/${row.id}`} value={row.value} disabled={disabled} onChange={(value) => update(row.id, { value })} /> },
    { key: "remove", header: "", width: "3rem", cell: (row) => <IconButton label={row.name ? `Remove ${row.name}` : "Remove row"} icon={<TrashIcon />}
      disabled={disabled} onClick={() => onChange(rows.filter(({ id }) => id !== row.id))} /> },
  ]} />;
}

function rowsToRecord(rows: VariableRow[], parent?: string): Record<string, unknown> {
  const label: string = parent === undefined ? "variable" : "key";
  const names: Set<string> = new Set();
  return Object.fromEntries(rows.map(({ name, value }) => {
    if (!name.trim()) throw new Error(`Enter a name for each ${label}.`);
    if (names.has(name)) throw new Error(`Duplicate ${label} name: ${name}.`);
    names.add(name);
    return [name, parseVariable(value, parent === undefined ? name : `${parent}.${name}`)];
  }));
}

function parseVariable(value: VariableValue, name: string): unknown {
  if ("rows" in value) return value.kind === "list"
    ? value.rows.map((row, index) => parseVariable(row.value, `${name}[${index}]`))
    : rowsToRecord(value.rows, name);
  if (value.kind === "null") return null;
  if (value.kind === "boolean") return value.text === "true";
  if (value.kind === "text") return value.text;
  const number: number = Number(value.text);
  if (!value.text.trim() || !Number.isFinite(number)) throw new Error(`Enter a number for ${name}.`);
  return number;
}

function ProjectVariables({ id, onSaved }: { id: string; onSaved(): void }) {
  const connected: boolean = useConnected();
  const { path, file, raw } = useProjectDefinition(id);
  const [draft, setDraft] = useViewState<{ rows: VariableRow[]; sha256: string } | null>("project.variables.draft", null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const current: VariableRow[] | null = raw && Object.entries(object(raw.variables))
    .map(([name, value], index) => ({ id: String(index), name, value: variableValue(value) }));
  const rows: VariableRow[] | null = draft?.rows ?? current;
  const dirty: boolean = !!draft && JSON.stringify(draft.rows) !== JSON.stringify(current);
  const set = (rows: VariableRow[]): void => {
    if (file.data) setDraft({ rows, sha256: draft?.sha256 ?? file.data.sha256 });
    setSavedAt(null);
  };
  const save = useAction(async () => {
    if (!raw || !draft) return;
    const content: string = JSON.stringify({ ...raw, variables: rowsToRecord(draft.rows) }, null, 2) + "\n";
    await call("saveDefinition", { params: { path }, body: { content, baseSha256: draft.sha256 } });
    setDraft(null);
    setSavedAt(Date.now());
    file.reload();
    onSaved();
  });
  const variablesSavedToast: ToastMessage | null = savedAt
    ? { id: `project-variables-saved:${id}:${savedAt}`, title: "Saved", tone: "success", timeout: 3000 }
    : null;
  useToastMessage(variablesSavedToast);
  if (!rows) return file.loading ? <Spinner /> : <ErrorText error={file.error ?? "Unable to read the project definition."} />;
  const disabled: boolean = !connected || save.busy;
  return (
    <form id="project-variables" onSubmit={(event) => { event.preventDefault(); if (dirty && !disabled) void save.run(); }}>
      <Stack>
      <Section plain title="Project variables" description={<>Here you declare variables that every node of a workflow can use, such as a folder or a port. Write <code>{"{project.vars.port}"}</code> in a workflow and the job uses this project's <code>port</code>. These are not environment variables (<code>.env</code>).</>}>
        <VariableTable label="Project variables" keyLabel="Name" rows={rows} disabled={disabled} onChange={set} />
      </Section>
      <ErrorText error={save.error ?? file.error} />
      <Inline><Button icon={<PlusIcon />} disabled={disabled} onClick={() => set([...rows, newVariable()])}>Add variable</Button></Inline>
      <PageActions>
        <Button variant="danger" disabled={!dirty || disabled} onClick={() => { setDraft(null); save.clear(); }}>Discard</Button>
        <Button type="submit" form="project-variables" variant="primary" disabled={!dirty || disabled} loading={save.busy}>Save</Button>
      </PageActions>
      </Stack>
    </form>
  );
}

function NewJobDialog({ id, repositories, onClose }: { id: string; repositories: Project["repositories"]; onClose(): void }) {
  const connected: boolean = useConnected();
  const dir: string = `projects/${id}/workflows`;
  const workflows = useData(() => call("listDefinitions", { query: { dir } }), [dir], (m) => m.type === "project.updated" && m.projectId === id);
  const workflowOptions: { value: string; label: string }[] = (workflows.data ?? []).filter(({ path, errors }) => path.endsWith(".json") && errors.length === 0)
    .map(({ value }) => ({ value: string(object(value).name), label: definitionTitle(string(object(value).name), object(value).title) }));
  const names: string[] = workflowOptions.map(({ value }) => value);
  const [title, setTitle] = useState<string>("");
  const [text, setText] = useState<string>("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [selectedRepository, setSelectedRepository] = useState<string | null>(null);
  const repositoryId: string | null = selectedRepository ?? (repositories.length === 1 ? repositories[0]!.id : null);
  const workflow: string | null = chosen ?? (names.length === 1 ? names[0]! : null);
  const valid: boolean = !!title.trim() && !!text.trim() && workflow !== null && repositories.some(({ id: repository }) => repository === repositoryId);
  const create = useAction(async () => {
    await call("createJob", { body: { project: id, repositoryId: repositoryId!, workflow: workflow!, title: title.trim(), request: text.trim(), parentJobId: null } });
    onClose();
  });
  const disabled: boolean = !connected || create.busy;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !create.busy) onClose(); }} title="New job" width={560}
      footer={<>
        <Button disabled={create.busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={create.busy} disabled={disabled || !valid} onClick={() => void create.run()}>Create job</Button>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); if (valid && !disabled) void create.run(); }}>
        <Stack>
        <TextField label="Title" required autoFocus value={title} onValueChange={setTitle} disabled={disabled} placeholder="e.g. Add dark mode" />
        <TextArea label="What to do" required value={text} onValueChange={setText} disabled={disabled} placeholder="Describe the change, as in a ticket." />
        <Select label="Repository" value={repositoryId} onValueChange={setSelectedRepository} disabled={disabled || repositories.length === 1}
          options={repositories.map(({ id: repository }) => ({ value: repository, label: repository }))} />
        {workflows.data && names.length === 0
          ? <Notice tone="warning">This project has no workflows. Add one in the Workflows tab.</Notice>
          : <Select label="Workflow" value={workflow} onValueChange={setChosen} disabled={disabled || names.length < 2} options={workflowOptions} />}
        <ErrorText error={workflows.error ?? create.error} />
        </Stack>
      </form>
    </Dialog>
  );
}

function ForgeLoginNotice({ forge, onLoggedIn }: { forge: ProjectForgeView; onLoggedIn(): void }) {
  const connected: boolean = useConnected();
  const login = useForgeLogin(onLoggedIn);
  const progress = login.progress;
  const running: boolean = !!login.loginId && !progress?.done;
  if (!forge.login && !(login.loginId && forge.state !== "logged_in")) return null;
  return <Notice tone="warning" title={`Log in to ${forge.host}`}
    action={<Button size="sm" loading={login.busy} disabled={!connected || running} onClick={() => login.start(forge.host)}>Log in</Button>}>
    <Stack gap="item">
      <span>The project's Git host has no login yet. Logging in adds the account and lets jobs push branches and open pull requests there.</span>
      {login.loginId && <AccountLoginOutput id={login.loginId} progress={progress} running={running} openUrl />}
      <ErrorText error={login.error} />
    </Stack>
  </Notice>;
}

function ProjectDetails({ id }: { id: string }) {
  const connected: boolean = useConnected();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const tab: string | null = query.get("tab");
  const [activeTab, setActiveTab] = useViewState("project.tab", tab === "workflows" || tab === "variables" || tab === "knowledge" || tab === "project-manager" ? tab : "jobs");
  const [deleting, setDeleting] = useState<boolean>(false);
  const [confirmName, setConfirmName] = useState<string>("");
  const [exporting, setExporting] = useState<boolean>(false);
  const [creatingJob, setCreatingJob] = useState<boolean>(false);
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const data = useData(() => call("getProject", { params: { id } }), [id], (m) =>
    (m.type === "project.updated" && m.projectId === id) || (m.type === "definition.changed" && m.path.startsWith(`projects/${id}/`))
    || (m.type === "configuration.changed" && (m.kind === "agents" || m.kind === "accounts"))
    || m.type === "accounts.states_changed" || m.type === "accounts.discovery_changed",
  );
  const jobs = useJobs("false", id);
  const running: boolean = jobs.data?.some((job) => job.state === "running") ?? false;
  const deleteDisabled: boolean = !connected || !jobs.data || !!jobs.error || running;
  const remove = useAction(async () => {
    await call("deleteProject", { params: { id }, body: { confirmName: localOnly ? confirmName.trim() : "" } });
    await navigate("/projects");
  });
  const view: ProjectView | undefined = data.data;
  const project: ProjectView["project"] | undefined = view?.project;
  const folders: string[] = (project?.repositories ?? []).flatMap(({ folder }) => folder === null ? [] : [folder]);
  const localOnly: boolean = project?.repositories.some(({ remote }) => remote === null) ?? false;
  const deleteReady: boolean = !localOnly || confirmName.trim() === project?.name;
  return (
    <Page title={project?.name ?? id} fillHeight={activeTab === "knowledge"} actions={project && !view?.creating && <>
      <Inline ref={setActionSlot} />
      {activeTab === "jobs" && <Button variant="primary" icon={<PlusIcon />} disabled={!connected} onClick={() => setCreatingJob(true)}>New job</Button>}
    </>}>
      {creatingJob && project && <NewJobDialog id={id} repositories={project.repositories} onClose={() => setCreatingJob(false)} />}
      {exporting && <ProjectExportDialog id={id} onClose={() => setExporting(false)} />}
      <ErrorText error={data.error} />
      {data.loading && !view && <Spinner />}
      {view?.errors.map(({ file, path, message }, index) => <ErrorText key={index} error={`${file}${path ? ` · ${path}` : ""}: ${message}`} />)}
      {Object.entries(view?.forges ?? {}).map(([repository, forge]) => <ForgeLoginNotice key={repository} forge={forge} onLoggedIn={data.reload} />)}
      {view?.creating ? <EmptyState title="This project was not fully created." action={connected
        ? <Button onClick={() => void navigate(`/projects/new?resume=${id}`)}>Resume creation</Button> : undefined} /> : project && (
        <PageActionsSlot.Provider value={actionSlot}>
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            fill={activeTab === "knowledge"}
            tabs={[
              {
                value: "jobs",
                label: "Jobs",
                content: <><ErrorText error={jobs.error} /><JobTable jobs={jobs.data ?? []} project={false} loading={jobs.loading} empty="No jobs in this project yet." /></>,
              },
              {
                value: "settings",
                label: "Settings",
                content: (
                  <PageContent>
                    <ProjectSettings
                      id={id}
                      forges={view?.forges ?? {}}
                      repositoriesInUse={new Set((jobs.data ?? []).map(({ repositoryId }) => repositoryId))}
                      onSaved={data.reload}
                      headerActions={<Button disabled={!connected} onClick={() => setExporting(true)}>Export</Button>}
                      deleteDisabled={deleteDisabled}
                      onDelete={() => { setConfirmName(""); setDeleting(true); }}
                      deleteNotice={<>
                        <ErrorText error={jobs.error} />
                        {running && <Notice tone="warning">Stop the running jobs, in the Jobs tab, before deleting this project.</Notice>}
                      </>}
                    />
                  </PageContent>
                ),
              },
              { value: "variables", label: "Variables", content: <PageContent><Card padded><ProjectVariables id={id} onSaved={data.reload} /></Card></PageContent> },
              { value: "workflows", label: "Workflows", content: <PageContent><Card padded><Workflows id={id} /></Card></PageContent> },
              { value: "knowledge", label: "Knowledge", content: <KnowledgeBase id={id} /> },
              { value: "project-manager", label: "PM", content: <PageContent><ProjectManagerSettings project={id} /></PageContent> },
            ]}
          />
          <Dialog
            open={deleting}
            onOpenChange={(open) => { if (!open && !remove.busy) setDeleting(false); }}
            title={`Delete ${project.name}?`}
            description={`This removes the project's local repositories, work folders, artifacts, logs, database, definitions and service containers.`}
            width={460}
            footer={<>
              <Button variant="danger" loading={remove.busy} disabled={deleteDisabled || !deleteReady} onClick={() => void remove.run()}>Delete project</Button>
              <Button disabled={!connected || remove.busy} onClick={() => setDeleting(false)}>Cancel</Button>
            </>}
          >
            <Stack>
              {running && <span>Stop the running jobs first.</span>}
              {folders.map((folder) => <Text key={folder} mono size="sm">{folder}</Text>)}
              {folders.length === 0 && <span>This project has no folder on this computer.</span>}
              {localOnly && <Notice tone="warning">Code in local-only repositories will be lost.</Notice>}
              {localOnly && <TextField label={`Type ${project.name} to confirm`} value={confirmName} onValueChange={setConfirmName} disabled={remove.busy} />}
              <ErrorText error={remove.error} />
            </Stack>
          </Dialog>
        </PageActionsSlot.Provider>
      )}
    </Page>
  );
}

export function ProjectPage() {
  const { id } = useParams();
  return <>
    <ProjectsSidebar active={id} />
    {id ? <ProjectDetails key={id} id={id} /> : <Page title="Project"><EmptyState title="Project not found" /></Page>}
  </>;
}
