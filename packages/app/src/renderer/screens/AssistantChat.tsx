import { ChatConfirmationRow, ChatForm, ChatImageMime, ExportFinding, ImportProjectPreview, chatAttachmentMaxBytes, chatCompactCommand, chatFormProblem, hueVar } from "@pecore/schemas";
import type { ChatActionView, ChatAttachmentView, ChatDetail, ChatFormAnswer, ChatFormAnswers, ChatFormQuestion, ChatMessageView, ChatReference, ChatSender, DefinitionEntry, JobView, ProjectManagerIdentity, ProjectView } from "@pecore/schemas";
import { errorMessage } from "@pecore/agents/error-message";
import { AssistantAvatar, ProjectManagerAvatar } from "../ds/project-manager";
import { Fragment, Children, createContext, forwardRef, memo, useContext, useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import ReactMarkdown from "react-markdown";
import { Link, useLocation, useSearchParams } from "react-router";
import remarkGfm from "remark-gfm";
import { call } from "../api/client";
import { errorText, useAction, useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { HighlightedCode, codeLanguage, codeLanguageName } from "../ds/code-highlight";
import { useImportSelection } from "../components/ProjectShare";
import { ExportFindings, ImportSelectionFields, ProjectSecurityReview } from "../ds/project-share";
import { StateLabel } from "../ds/states";
import type { StateInfo } from "../ds/states";
import { ErrorText } from "../ds/feedback";
import { Button, IconButton } from "../ds/button";
import { Checkbox, RadioGroup } from "../ds/choice";
import { CodeBlock, TextTable } from "../ds/data";
import { Alert, Badge, DropOverlay, Spinner } from "../ds/feedback";
import {
  ChatActionCard, ChatActionHead, ChatActionMeta, ChatAttachmentImage, ChatAttachmentList, ChatAttachmentName, ChatAttachmentTile,
  ChatAuthor, ChatBody, ChatBubble, ChatColorSwatch, ChatCompaction, ChatComposerArea, ChatComposerBar, ChatComposerForm,
  ChatComposerInput, ChatConfirmation, ChatContextBar, ChatContextChip, ChatDelegation, ChatFileChip, ChatFileInput, ChatFootnote,
  ChatAnswers, ChatFormCard, ChatQuestion, ChatHistory, ChatLink, ChatLinkList, ChatMenuStatus, ChatMenuItem, ChatMessage,
  ChatMeta, ChatMore, ChatPane, ChatProject, ChatReads, ChatRegion, ChatSendButton, ChatSpeaker, ChatSuggestion, ChatSuggestions,
  ChatThinking, ChatThread, ChatTitle, ChatTool, ChatToolbar, ChatTriggerMenu, ChatWelcome,
} from "../ds/chat";
import { Inline } from "../ds/layout";
import { Text } from "../ds/text";
import { TextField } from "../ds/field";
import { BookIcon, BoxIcon, BranchIcon, ClipIcon, ClockIcon, CompactIcon, FolderIcon, SparkIcon, TrashIcon } from "../ds/icons";
import { Dialog } from "../ds/overlay";
import { splitMarkdownBlocks } from "./markdownBlocks";
import { definitionUrl, object, string } from "./NodeEditor";

type SelectedFile = { key: number; file: File; image: boolean; attachmentId?: string };
type ActionLink = { to: string; label: string };
type ChatApi = {
  get(): Promise<ChatDetail>;
  clear(): Promise<unknown>;
  send(body: { text: string; context?: ChatReference[]; attachmentIds: string[] }): Promise<unknown>;
  upload(body: { name: string; mime: string; data: string }): Promise<ChatAttachmentView>;
  attachment(id: string): Promise<{ mime: string; data: string }>;
  retry(id: string): Promise<unknown>;
  read(): Promise<unknown>;
  answerForm(id: string, body: ChatFormAnswers): Promise<unknown>;
};
type ChatTarget = { api: ChatApi; agent: string; project: string | null };
type ProjectEntry = { name: string; pm: ProjectManagerIdentity | null };
type ChatPeople = { projects: Map<string, ProjectEntry> };
type Trigger = { kind: "command"; query: string } | { kind: "mention"; query: string; start: number; end: number };
type MentionItem = { id: string; label: string; scope: string; detail: string; reference: ChatReference };
type MentionDefinition = { name: string; project: string };
type MentionCatalog = { jobs: JobView[]; recipes: MentionDefinition[] };
type MenuItem = { id: string; label: string; detail: string; disabled?: boolean; run(): void };
const chatCommands: { name: string; description: string }[] = [{ name: chatCompactCommand, description: "Compact the conversation" }];
type Suggestion = { text: string; icon: ReactNode };
const welcomeSuggestions: Record<"assistant" | "pm", Suggestion[]> = {
  assistant: [
    { text: "Create a new project", icon: <FolderIcon size="md" /> },
    { text: "Create a new node", icon: <BoxIcon size="md" /> },
    { text: "Create a new workflow", icon: <BookIcon size="md" /> },
  ],
  pm: [
    { text: "Inspect repository structure", icon: <BranchIcon size="md" /> },
    { text: "Create a new workflow", icon: <BookIcon size="md" /> },
    { text: "Check recent jobs", icon: <ClockIcon size="md" /> },
  ],
};

function triggerAt(text: string, caret: number): Trigger | null {
  if (/^\/\S*$/.test(text)) return { kind: "command", query: text.slice(1).toLowerCase() };
  const before: string = text.slice(0, caret);
  const match: RegExpExecArray | null = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!match) return null;
  const query: string = match[2] ?? "";
  const trailing: number = /^[^\s@]*/.exec(text.slice(caret))?.[0].length ?? 0;
  return { kind: "mention", query, start: before.length - query.length - 1, end: caret + trailing };
}

function chatApi(project: string | null): ChatApi {
  if (project === null) {
    return {
      get: () => call("getChat"),
      clear: () => call("clearChat"),
      send: (body) => call("sendChatMessage", { body }),
      upload: (body) => call("uploadChatAttachment", { body }),
      attachment: (id) => call("getChatAttachment", { params: { id } }),
      retry: (id) => call("retryChatMessage", { params: { id } }),
      read: () => call("markChatRead"),
      answerForm: (id, body) => call("answerChatForm", { params: { id }, body }),
    };
  }
  const params = { id: project };
  return {
    get: () => call("getProjectChat", { params }),
    clear: () => call("clearProjectChat", { params }),
    send: (body) => call("sendProjectChatMessage", { params, body }),
    upload: (body) => call("uploadProjectChatAttachment", { params, body }),
    attachment: (attachmentId) => call("getProjectChatAttachment", { params: { id: project, attachmentId } }),
    retry: (messageId) => call("retryProjectChatMessage", { params: { id: project, messageId } }),
    read: () => call("markProjectChatRead", { params }),
    answerForm: (actionId, body) => call("answerProjectChatForm", { params: { id: project, actionId }, body }),
  };
}

const ChatContext = createContext<ChatTarget & ChatPeople>({ api: chatApi(null), agent: "Assistant", project: null, projects: new Map() });

export function chatProject(pathname: string): string | null {
  const match: RegExpExecArray | null = /^\/projects\/([^/]+)/.exec(pathname) ?? /^\/edit\/(?:node|recipe)\/projects\/([^/]+)\//.exec(pathname);
  const id: string | undefined = match?.[1];
  return id && id !== "new" ? decodeURIComponent(id) : null;
}

const messageStates: Record<ChatMessageView["state"], StateInfo | null> = {
  queued: { label: "Queued", tone: "warning", icon: "", detail: null, pulse: false },
  running: { label: "Running", tone: "running", icon: "", detail: null, pulse: true },
  completed: null,
  interrupted: { label: "Interrupted", tone: "inactive", icon: "", detail: null, pulse: false },
  failed: { label: "Failed", tone: "failed", icon: "", detail: null, pulse: false },
};

function fileSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${+(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${+(bytes / 1_000).toFixed(2)} kB`;
  return `${bytes} B`;
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader: FileReader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error(`Could not read ${file.name}.`));
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function base64(file: File): Promise<string> {
  const url: string = await dataUrl(file);
  return url.slice(url.indexOf(",") + 1);
}

function Thumbnail({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live: boolean = true;
    void dataUrl(file).then((url) => { if (live) setSrc(url); }, () => undefined);
    return () => { live = false; };
  }, [file]);
  return src ? <ChatAttachmentImage src={src} alt={file.name} /> : <Spinner size="xs" />;
}

function SentImage({ id, name }: { id: string; name: string }) {
  const { api } = useContext(ChatContext);
  const image = useData(() => api.attachment(id), [api, id]);
  return image.data ? <ChatAttachmentImage src={`data:${image.data.mime};base64,${image.data.data}`} alt={name} /> : <Spinner size="xs" />;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry !== "") : [];
}

function actionLinks(target: Record<string, unknown>): ActionLink[] {
  const jobIds: unknown[] = Array.isArray(target.jobIds) ? target.jobIds : Object.values(object(target.jobIds));
  const jobs: Set<string> = new Set([string(target.jobId), ...strings(jobIds)].filter(Boolean));
  const items: Set<string> = new Set([string(target.itemId), ...strings(target.queueItemIds)].filter(Boolean));
  const paths: Set<string> = new Set([string(target.path), ...strings(target.paths)]);
  const links: ActionLink[] = [
    ...[...jobs].map((id) => ({ to: `/jobs/${encodeURIComponent(id)}`, label: `Job ${id}` })),
    ...[...items].map((id) => ({ to: `/notifications/${encodeURIComponent(id)}`, label: `Notification ${id}` })),
  ];
  const agent: string = string(target.agentId);
  if (agent) links.push({ to: `/agents/edit/${encodeURIComponent(agent)}`, label: string(target.agentName) || agent });
  for (const path of paths) {
    const section: string | undefined = /^(?:templates|projects\/[^/]+)\/(nodes|recipes|knowledge)\/.+/.exec(path)?.[1];
    if (!section) continue;
    const to: string = path.endsWith(".json") && section !== "knowledge"
      ? definitionUrl(section === "nodes" ? "node" : "recipe", path)
      : `?${new URLSearchParams({ definition: path })}`;
    links.push({ to, label: path });
  }
  return links;
}

const confirmationRows = ChatConfirmationRow.array().min(1);
const confirmationStatuses: Record<string, string> = {
  awaiting_confirmation: "Awaiting confirmation",
  creating_project: "Creating project…",
  updating_project: "Updating project…",
  deleting_project: "Deleting project…",
  deleting_agent: "Deleting agent…",
  approved: "Confirmed",
  cancelled: "Rejected",
};

function ActionConfirmation({ action, rows, connected }: { action: ChatActionView; rows: ChatConfirmationRow[]; connected: boolean }) {
  const target: Record<string, unknown> = object(action.target);
  const state: string = string(target.state);
  const project: string = string(target.project);
  const id: string = encodeURIComponent(project);
  const deletingAgent: boolean = action.tool === "delete_agent";
  const deleting: boolean = action.tool === "delete_project" || deletingAgent;
  const updating: boolean = action.tool === "update_project";
  const requiresName: boolean = action.tool === "delete_project" && target.requiresName === true;
  const projectName: string = string(target.projectName) || rows.find(({ label }) => label === "Project")?.value || project;
  const pending: boolean = state === "awaiting_confirmation";
  const [confirmName, setConfirmName] = useState<string>("");
  const operation: string = deleting ? "Deletion" : updating ? "Update" : "Creation";
  const status: string = state === "failed" ? `${operation} failed`
    : state === "interrupted" ? `${operation} interrupted`
    : deleting && state === "approved" ? deletingAgent ? "Agent deleted" : "Project deleted"
    : updating && state === "approved" ? "Project updated" : confirmationStatuses[state] ?? "";
  const answer = useAction(async (decision: "approve" | "cancel") => {
    await call(deletingAgent ? "answerChatAgentDeletion" : deleting ? "answerChatProjectDeletion" : updating ? "answerChatProjectUpdate" : "answerChatProjectCreation", {
      params: { id: action.id },
      body: action.tool === "delete_project" ? { decision, confirmName: requiresName ? confirmName.trim() : "" } : { decision },
    });
  });
  return (
    <ChatConfirmation title={deletingAgent ? "Delete agent" : deleting ? "Delete project" : updating ? "Change project" : "Create project"} rows={rows} status={status} destructive={deleting}
      pending={pending} disabled={!connected} busy={answer.busy} confirmDisabled={requiresName && confirmName.trim() !== projectName}
      error={answer.error ?? (string(target.error) || null)} onDecision={(decision) => void answer.run(decision)}>
      {requiresName && pending && <TextField label={`Type ${projectName} to confirm`} value={confirmName} onValueChange={setConfirmName} disabled={!connected || answer.busy} />}
      {project && connected && <Link to={target.creating === true ? `/projects/new?resume=${id}` : `/projects/${id}`}>
        {target.creating === true ? "Open project setup" : "Open project"}
      </Link>}
    </ChatConfirmation>
  );
}

function ImportConfirmation({ action, preview, connected }: { action: ChatActionView; preview: ImportProjectPreview; connected: boolean }) {
  const target: Record<string, unknown> = object(action.target);
  const state: string = string(target.state);
  const project: string = string(target.project);
  const pending: boolean = state === "awaiting_confirmation";
  const fields = useImportSelection(preview);
  const rows: ChatConfirmationRow[] = [{ label: "Project ID", value: project || preview.review.projectId }];
  const source: string = string(target.source);
  if (source) rows.push({ label: "Source", value: source });
  const answer = useAction(async (decision: "approve" | "cancel") => {
    await call("answerChatProjectImport", { params: { id: action.id }, body: decision === "approve"
      ? { decision, selection: fields.value } : { decision } });
  });
  const status: string = state === "approved" ? "Project imported"
    : state === "importing_project" ? "Importing project…"
    : state === "failed" ? "Import failed"
    : state === "interrupted" ? "Import interrupted"
    : confirmationStatuses[state] ?? "";
  return (
    <ChatConfirmation title="Import project" rows={rows}
      status={status} pending={pending} disabled={!connected} busy={answer.busy} confirmDisabled={!fields.valid}
      error={answer.error ?? (string(target.error) || null)} onDecision={(decision) => void answer.run(decision)}>
      {state !== "approved" && state !== "cancelled" && <ProjectSecurityReview review={preview.review} />}
      {(pending || state === "importing_project") && <ImportSelectionFields preview={preview} fields={fields} disabled={!connected || answer.busy || !pending} />}
      {project && connected && <Link to={`/projects/${encodeURIComponent(project)}`}>Open project</Link>}
    </ChatConfirmation>
  );
}

function ExportConfirmation({ action, findings, connected }: { action: ChatActionView; findings: ExportFinding[]; connected: boolean }) {
  const target: Record<string, unknown> = object(action.target);
  const state: string = string(target.state);
  const path: string = string(target.path);
  const answer = useAction(async (decision: "approve" | "cancel") => {
    await call("answerChatProjectExport", { params: { id: action.id }, body: decision === "approve"
      ? { decision, fingerprints: findings.map(({ fingerprint }) => fingerprint) } : { decision } });
  });
  const status: string = state === "written" ? "Project exported"
    : state === "exporting_project" ? "Exporting project…"
    : state === "failed" ? "Export failed"
    : state === "interrupted" ? "Export interrupted"
    : confirmationStatuses[state] ?? "";
  const rows: ChatConfirmationRow[] = [{ label: "Project ID", value: string(target.project) }];
  if (path) rows.push({ label: "Saved to", value: path });
  return (
    <ChatConfirmation title="Export project" rows={rows} status={status} pending={state === "awaiting_confirmation"}
      disabled={!connected} busy={answer.busy} confirmLabel="Export anyway"
      error={answer.error ?? (string(target.error) || null)} onDecision={(decision) => void answer.run(decision)}>
      {findings.length > 0 && state !== "cancelled" && <ExportFindings findings={findings} />}
    </ChatConfirmation>
  );
}

type Draft = { choices: string[]; other: boolean; text: string };
const otherValue: string = "\u0000other";

function FormQuestion({ question, draft, disabled, onChange }: { question: ChatFormQuestion; draft: Draft; disabled: boolean; onChange(draft: Draft): void }) {
  const label = (option: ChatFormQuestion["options"][number]): ReactNode => option.recommended
    ? <>{option.label} <Badge tone="accent">Recommended</Badge></> : option.label;
  const other = draft.other && <TextField size="sm" aria-label="Other answer" placeholder="Your answer" value={draft.text} disabled={disabled}
    onValueChange={(text) => onChange({ ...draft, text })} />;
  if (question.kind === "text") {
    return <TextField size="sm" label={question.prompt} placeholder={question.placeholder} value={draft.text} disabled={disabled}
      onValueChange={(text) => onChange({ ...draft, text })} />;
  }
  if (question.kind === "single") {
    return <ChatQuestion label={question.prompt} prompt={false}>
      <RadioGroup label={question.prompt} disabled={disabled} value={draft.other ? otherValue : draft.choices[0] ?? ""}
        options={[...question.options.map((option) => ({ value: option.label, label: label(option), detail: option.description })), { value: otherValue, label: "Other" }]}
        onValueChange={(value) => onChange(value === otherValue ? { choices: [], other: true, text: draft.text } : { choices: [value], other: false, text: "" })} />
      {other}
    </ChatQuestion>;
  }
  return <ChatQuestion label={question.prompt}>
    {question.options.map((option) => <Checkbox key={option.label} label={label(option)} detail={option.description} disabled={disabled}
      checked={draft.choices.includes(option.label)}
      onCheckedChange={(checked) => onChange({ ...draft, choices: checked ? [...draft.choices, option.label] : draft.choices.filter((choice) => choice !== option.label) })} />)}
    <Checkbox label="Other" disabled={disabled} checked={draft.other} onCheckedChange={(checked) => onChange({ ...draft, other: checked, text: checked ? draft.text : "" })} />
    {other}
  </ChatQuestion>;
}

function FormCard({ action, form, connected }: { action: ChatActionView; form: ChatForm; connected: boolean }) {
  const { api } = useContext(ChatContext);
  const target: Record<string, unknown> = object(action.target);
  const state: string = string(target.state);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const answers: Record<string, ChatFormAnswer> = Object.fromEntries(form.questions.map(({ id }) => {
    const draft: Draft = drafts[id] ?? { choices: [], other: false, text: "" };
    return [id, { choices: draft.choices, text: draft.other || form.questions.find((question) => question.id === id)?.kind === "text" ? draft.text.trim() : "" }];
  }));
  const submit = useAction((decision?: "Approve" | "Reject") => api.answerForm(action.id, decision ? { answers: { decision: { choices: [decision], text: "" } } } : { answers }));
  if (state !== "awaiting_answer") {
    const given: Record<string, ChatFormAnswer> = object(target.answers) as Record<string, ChatFormAnswer>;
    return <ChatActionCard label={form.title ?? "Questions"} actionId={action.id}>
      <ChatActionHead><SparkIcon /><strong>{form.title ?? "Questions"}</strong><ChatActionMeta>{state === "answered" ? "Answered" : state === "approved" ? "Completed" : state === "cancelled" ? "Rejected" : state === "running" ? "Running" : state === "failed" ? "Failed" : state === "interrupted" ? "Interrupted" : "Not answered"}</ChatActionMeta></ChatActionHead>
      {typeof target.details === "string" && <CodeBlock>{target.details}</CodeBlock>}
      <ErrorText error={string(target.error)} />
      {target.loginNeeded === true && <Link to="/settings?section=accounts">Open Accounts to sign in</Link>}
      {state === "answered" && <ChatAnswers>{form.questions.map(({ id, prompt }) => <li key={id}>
        <ChatActionMeta>{prompt}</ChatActionMeta> {[...(given[id]?.choices ?? []), ...(given[id]?.text ? [given[id].text] : [])].join(", ")}
      </li>)}</ChatAnswers>}
    </ChatActionCard>;
  }
  if (target.nodeProposal) return <ChatActionCard label={form.title}>
    <ChatActionHead><SparkIcon /><strong>{form.title}</strong></ChatActionHead>
    <CodeBlock>{string(target.details)}</CodeBlock>
    <ErrorText error={submit.error} />
    <Inline>
      <Button variant="secondary" size="sm" disabled={!connected || submit.busy} onClick={() => void submit.run("Reject")}>Reject</Button>
      <Button variant="primary" size="sm" disabled={!connected || submit.busy} onClick={() => void submit.run("Approve")}>Approve</Button>
    </Inline>
  </ChatActionCard>;
  const problem: string | null = chatFormProblem(form, answers);
  const busy: boolean = submit.busy || !connected;
  return (
    <ChatFormCard label={form.title ?? "Questions"} actionId={action.id} onSubmit={(event) => {
      event.preventDefault();
      if (!busy && problem === null) void submit.run();
    }}>
      <ChatActionHead><SparkIcon /><strong>{form.title ?? "Questions"}</strong></ChatActionHead>
      {form.questions.map((question) => <FormQuestion key={question.id} question={question} disabled={busy}
        draft={drafts[question.id] ?? { choices: [], other: false, text: "" }}
        onChange={(draft) => setDrafts((old) => ({ ...old, [question.id]: draft }))} />)}
      <ErrorText error={submit.error} />
      <Inline><Button type="submit" variant="primary" size="sm" disabled={busy || problem !== null} loading={submit.busy}>Send</Button></Inline>
    </ChatFormCard>
  );
}

function AgentQuestionCard({ message, connected, reload }: { message: ChatMessageView; connected: boolean; reload(): void }) {
  const question = message.question!;
  const [answer, setAnswer] = useState<string>("");
  const submit = useAction(async () => {
    await call("answerQueue", { params: { id: question.itemId }, body: { choice: "answer", note: answer.trim(), hash: question.hash } });
    setAnswer("");
    reload();
  });
  const open: boolean = question.state === "open";
  return (
    <ChatActionCard label="Agent question">
      <ChatActionHead><SparkIcon /><strong>Agent question</strong>
        <ChatActionMeta>{open ? "Waiting for your answer" : question.state === "resolved" ? "Answered" : "Cancelled"}</ChatActionMeta>
      </ChatActionHead>
      <Text>{question.question}</Text>
      {open && <Inline>
        <TextField size="sm" ariaLabel="Answer the agent question" placeholder="Your answer" value={answer}
          disabled={!connected || submit.busy} onValueChange={setAnswer} />
        <Button size="sm" variant="primary" disabled={!connected || submit.busy || !answer.trim()} loading={submit.busy}
          onClick={() => void submit.run()}>Answer</Button>
      </Inline>}
      <ErrorText error={submit.error} />
    </ChatActionCard>
  );
}

function DelegationCard({ project, error, connected }: { project: string; error: string; connected: boolean }) {  const entry: ProjectEntry | undefined = useContext(ChatContext).projects.get(project);
  const name: string = entry?.pm?.name ?? "the Project Manager";
  return (
    <ChatActionCard>
      <ChatDelegation>
        <strong>Order sent to {name}</strong>
        <ChatActionMeta>
          {entry?.name ?? project}
          {connected && <> · <Link to={`/projects/${encodeURIComponent(project)}`}>{entry?.pm ? `Open ${entry.pm.name}'s chat` : "Open chat"}</Link></>}
        </ChatActionMeta>
      </ChatDelegation>
      <ErrorText error={error} />
    </ChatActionCard>
  );
}

function ActionCard({ action, connected }: { action: ChatActionView; connected: boolean }) {
  const target: Record<string, unknown> = object(action.target);
  if (action.tool === "ask_user" || target.nodeProposal) {
    const form = ChatForm.safeParse(target.form);
    if (form.success) return <FormCard action={action} form={form.data} connected={connected} />;
  }
  if (action.tool === "delegate_to_pm" && string(target.project)) return <DelegationCard project={string(target.project)} error={string(target.error)} connected={connected} />;
  if (action.tool === "create_project" || action.tool === "update_project" || action.tool === "delete_project" || action.tool === "delete_agent") {
    const rows = confirmationRows.safeParse(target.rows);
    if (rows.success) return <ActionConfirmation action={action} rows={rows.data} connected={connected} />;
  }
  if (action.tool === "import_project") {
    const preview = ImportProjectPreview.safeParse(target.preview);
    if (preview.success) return <ImportConfirmation action={action} preview={preview.data} connected={connected} />;
  }
  if (action.tool === "export_project") {
    const findings = ExportFinding.array().safeParse(target.findings);
    if (findings.success || target.state === "written") return <ExportConfirmation action={action} findings={findings.data ?? []} connected={connected} />;
  }
  if (action.tool === "analyze_project_archive") {
    const rows = ChatConfirmationRow.array().safeParse(target.rows);
    if (rows.success && typeof target.totalFindings === "number" && typeof target.unreadFiles === "number") {
      const state: string = string(target.model);
      const model: string = state === "complete" ? "Model review complete" : state === "partial" ? "Model reviewed part of the text" : state === "failed" ? "Model review failed" : "Static review only";
      return <ChatActionCard label="Project security review">
        <ChatActionHead><SparkIcon /><strong>Project security review</strong></ChatActionHead>
        <span>{target.totalFindings} findings · {model}</span>
        {target.unreadFiles > 0 && <span>{target.unreadFiles} binary or very large files could not be analyzed</span>}
        {rows.data.length > 0 && <details>
          <summary>{rows.data.length < target.totalFindings ? `First ${rows.data.length} findings` : "Finding locations"}</summary>
          <ChatLinkList>{rows.data.map(({ label, value }, index) => <ChatLink key={index}>{label} <code>{value}</code></ChatLink>)}</ChatLinkList>
        </details>}
      </ChatActionCard>;
    }
  }
  const links: ActionLink[] = actionLinks(target);
  const state: string = string(target.state);
  const error: string = string(target.error);
  const ticket: string = string(target.ticketId);
  const project: string = string(target.project);
  if (action.tool === "create_project" && project) {
    const id: string = encodeURIComponent(project);
    links.push({ to: target.creating === true ? `/projects/new?resume=${id}` : `/projects/${id}`, label: project });
  }
  return (
    <ChatActionCard>
      <ChatActionHead>
        <SparkIcon />
        <ChatTool>{action.tool.replaceAll("_", " ")}</ChatTool>
        {project && action.tool !== "create_project" && <ChatActionMeta>{project}</ChatActionMeta>}
        {state && <ChatActionMeta>{state === "login_needed" ? "Sign-in needed" : state}</ChatActionMeta>}
        {ticket && <ChatActionMeta>Ticket {ticket}</ChatActionMeta>}
      </ChatActionHead>
      <ErrorText error={error} />
      {state === "login_needed" && <Link to="/settings?section=accounts">Open Accounts to sign in</Link>}
      {links.length > 0 && <ChatLinkList>
        {links.map(({ to, label }) => <ChatLink key={to}>{connected ? <Link to={to}>{label}</Link> : <span>{label}</span>}</ChatLink>)}
      </ChatLinkList>}
    </ChatActionCard>
  );
}

const readTools: Record<string, string> = {
  list_agents: "agents",
  get_agent: "agent settings",
  agent_model_options: "model options",
  list_projects: "projects",
  get_project: "project settings",
  list_recipes: "workflows",
  read_ticket: "ticket",
  read_web_page: "web page",
  job_status: "job status",
  read_artifact: "job output",
  list_templates: "nodes and workflows",
  list_definitions: "definitions",
  read_definition: "definition",
  validate: "definition check",
};

function rejected({ target }: ChatActionView): boolean {
  const fields: Record<string, unknown> = object(target);
  return fields.state === "rejected" || (fields.state === undefined && typeof fields.error === "string");
}

function Actions({ actions: all, connected }: { actions: ChatActionView[]; connected: boolean }) {
  const actions: ChatActionView[] = all.filter((action) => !rejected(action));
  const reads: string[] = [...new Set(actions.filter(({ tool }) => Object.hasOwn(readTools, tool)).map(({ tool }) => readTools[tool]!))];
  return (
    <>
      {actions.filter(({ tool }) => !Object.hasOwn(readTools, tool)).map((action) => <ActionCard key={action.id} action={action} connected={connected} />)}
      {reads.length > 0 && <ChatReads>{reads.join(", ")}</ChatReads>}
    </>
  );
}

const previewLength: number = 280;
const followScrollMs: number = 250;
const followThreshold: number = 48;
const shownStreamingIds: Set<string> = new Set<string>();

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}
const MarkdownConnected = createContext<boolean>(true);

function codeText(children: ReactNode): string {
  return Children.toArray(children).map((child) => typeof child === "string" || typeof child === "number" ? String(child) : "").join("");
}

const markdownComponents: NonNullable<ComponentProps<typeof ReactMarkdown>["components"]> = {
  a: ({ href, children }) => useContext(MarkdownConnected) && href?.startsWith("https://")
    ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
    : <span>{children}</span>,
  table: ({ children }) => <TextTable>{children}</TextTable>,
  code: ({ className, children }) => {
    const language: string | undefined = codeLanguageName(className);
    if (language !== undefined && codeLanguage(language)) {
      return <code className={className} data-language={language}><HighlightedCode code={codeText(children)} language={language} /></code>;
    }
    return typeof children === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(children)
      ? <code className={className}><ChatColorSwatch color={children} />{children}</code>
      : <code className={className}>{children}</code>;
  },
};

const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  return <ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={[remarkGfm]} components={markdownComponents}>{text}</ReactMarkdown>;
});

function MarkdownBody({ text, blocks, connected }: { text: string; blocks: string[] | null; connected: boolean }) {
  return (
    <MarkdownConnected.Provider value={connected}>
      {(blocks ?? [text]).map((block, index) => <MarkdownBlock key={index} text={block} />)}
    </MarkdownConnected.Provider>
  );
}

function useStreamingFade(text: string, streaming: boolean, id: string | undefined): boolean {
  const [textAtMount] = useState(text);
  const [remounted] = useState(() => id !== undefined && shownStreamingIds.has(id));
  useEffect(() => {
    if (streaming && id !== undefined) shownStreamingIds.add(id);
  }, [streaming, id]);
  return streaming && (!remounted || text !== textAtMount);
}

function Message({ message, attachments, actions, connected, reload, working = false }: {
  message: ChatMessageView | undefined;
  attachments: ChatAttachmentView[];
  actions: ChatActionView[];
  connected: boolean;
  reload(): void;
  working?: boolean;
}) {
  const { api, agent, project: ownProject, projects } = useContext(ChatContext);
  const [open, setOpen] = useState<boolean>(false);
  const retry = useAction(async () => {
    if (!message) return;
    await api.retry(message.id);
    reload();
  });
  const sender: ChatSender | undefined = message?.sender;
  const user: boolean = message?.role === "user" && !sender;
  const ticket: string | undefined = message?.role === "user" ? message.ticket : undefined;
  const project: string | undefined = message?.context.find((reference) => reference.project)?.project;
  const reporter: ProjectEntry | undefined = sender === "pm" && project ? projects.get(project) : undefined;
  const job: string | undefined = sender === "job" ? message?.context.find((reference) => reference.jobId)?.jobId : undefined;
  const speaker: ProjectManagerIdentity | null = sender === "pm" ? reporter?.pm ?? null : null;
  const tint: string | null = sender === "pm" && ownProject === null ? speaker ? hueVar(speaker.color) : null
    : sender === "assistant" && ownProject !== null ? "var(--accent)"
    : null;
  const label: { name: string; detail: string | null } | null = ticket !== undefined ? { name: `Ticket ${ticket}`, detail: null }
    : sender === "pm" ? ownProject === null ? { name: speaker?.name ?? "Project Manager", detail: reporter?.name ?? project ?? "Project" } : null
    : sender === "assistant" ? { name: "Assistant", detail: null }
    : sender === "job" ? { name: "Agent question", detail: null }
    : null;
  const state: StateInfo | null = !message || (message.role === "user" && message.state === "running") || (message.state === "failed" && !!message.error) ? null : messageStates[message.state];
  const text: string = message?.text ?? "";
  const long: boolean = Boolean(sender) && text.length > previewLength;
  const cut: number = text.lastIndexOf(" ", previewLength);
  const shown: string = long && !open ? `${text.slice(0, cut > previewLength / 2 ? cut : previewLength).trimEnd()}…` : text;
  const streaming: boolean = message?.role === "assistant" && message.state === "running";
  const fading: boolean = useStreamingFade(shown, streaming, message?.id);
  const bubble = text && <ChatBubble streaming={fading}>
    <MarkdownBody text={shown} blocks={streaming ? splitMarkdownBlocks(shown) ?? [shown] : null} connected={connected} />
  </ChatBubble>;
  return (
    <ChatMessage side={user ? "end" : "start"} tint={tint} forwarded={sender === "job"} questionId={sender === "job" ? message?.questionId : undefined}>
      <ChatBody align={user ? "end" : "start"}>
        {label && <ChatMeta>
          {tint ? <ChatSpeaker>{label.name}</ChatSpeaker> : <ChatAuthor>{label.name}</ChatAuthor>}
          {label.detail && <ChatProject>{label.detail}</ChatProject>}
        </ChatMeta>}
        {job && (connected ? <Link to={`/jobs/${encodeURIComponent(job)}`}>Open job {job}</Link> : <span>Job {job}</span>)}
        {ticket === undefined && (sender !== "job" || !message?.question) && bubble}
        {sender === "job" && message?.question && <AgentQuestionCard message={message} connected={connected} reload={reload} />}
        {state && <StateLabel info={state} />}
        {ticket === undefined && sender !== "job" && long && <ChatMore><Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</Button></ChatMore>}
        {attachments.length > 0 && <ChatAttachmentList label="Message attachments">
          {attachments.map(({ id, name, mime, size }) => ChatImageMime.safeParse(mime).success
            ? <ChatAttachmentTile key={id} title={`${name} · ${fileSize(size)}`}><SentImage id={id} name={name} /></ChatAttachmentTile>
            : <ChatFileChip key={id} title={`${size} bytes`}>{name} · {fileSize(size)}</ChatFileChip>)}
        </ChatAttachmentList>}
        <ErrorText error={message?.error} />
        {message?.state === "interrupted" && <div><Button size="sm" disabled={!connected || retry.busy} loading={retry.busy} onClick={() => void retry.run()}>Retry</Button></div>}
        <ErrorText error={retry.error} />
        <Actions actions={actions} connected={connected} />
        {((working && !message) || streaming) &&
          <ChatThinking label={`The ${agent} is working on a reply`} />}
      </ChatBody>
    </ChatMessage>
  );
}

function isCompaction(message: ChatMessageView): boolean {
  return message.role === "user" && message.text.trim() === chatCompactCommand;
}

function Compaction({ message }: { message: ChatMessageView }) {
  const pending: boolean = message.state === "queued" || message.state === "running";
  const label: string = pending ? "Compacting the conversation…"
    : message.state === "completed" ? "Conversation compacted"
      : message.state === "failed" ? "Compaction failed" : "Compaction interrupted";
  return (
    <ChatCompaction pending={pending} error={<ErrorText error={message.error} />}>
      {label}
    </ChatCompaction>
  );
}

type ComposerHandle = { send(text: string): void };
type ComposerProps = {
  supportsImages: ChatDetail["supportsImages"];
  connected: boolean;
  ready: boolean;
  reload(): void;
  autoFocus?: boolean;
  dropTarget: RefObject<HTMLElement | null>;
  project: string | null;
  projects: ProjectView[];
  compactBusy: boolean;
  onCompact(): void;
  conversationActions: ReactNode;
};

const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer({ supportsImages, connected, ready, reload, autoFocus, dropTarget, project, projects, compactBusy, onCompact, conversationActions }, ref) {
  const [message, setMessage] = useState<string>("");
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState<boolean>(false);
  const [context, setContext] = useState<{ reference: ChatReference; scope: string; label: string } | null>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState<number>(0);
  const [catalog, setCatalog] = useState<MentionCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const dismissed = useRef<string | null>(null);
  const nextKey = useRef<number>(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const menuId: string = useId();
  const { api, agent } = useContext(ChatContext);
  const send = useAction(async (text?: string) => {
    const attachmentIds: string[] = [];
    for (const selected of files) {
      let attachmentId: string | undefined = selected.attachmentId;
      if (!attachmentId) {
        const data: string = await base64(selected.file);
        const attachment: ChatAttachmentView = await api.upload({ name: selected.file.name, mime: selected.file.type, data });
        attachmentId = attachment.id;
        setFiles((pending) => pending.map((entry) => entry.key === selected.key ? { ...entry, attachmentId: attachment.id } : entry));
      }
      attachmentIds.push(attachmentId);
    }
    await api.send({ text: text ?? message, ...(context ? { context: [context.reference] } : {}), attachmentIds });
    setMessage("");
    setFiles([]);
    setFileError(null);
    setTrigger(null);
    input.current?.focus();
    reload();
  });
  const disabled: boolean = !connected || send.busy;
  const canSend: boolean = !disabled && ready && (!!message.trim() || files.length > 0);
  const noImages: string | null = supportsImages === true ? null
    : supportsImages === false ? `The current ${agent} cannot read images` : `Checking whether the ${agent} can read images…`;

  function addFiles(chosen: File[]): void {
    if (disabled) return;
    const selected: SelectedFile[] = [];
    const problems: string[] = [];
    for (const file of chosen) {
      const image: boolean = ChatImageMime.safeParse(file.type).success;
      if (file.size > chatAttachmentMaxBytes) problems.push(`${file.name} is larger than 10 MB.`);
      else if (image && noImages) problems.push(`${noImages}: ${file.name}.`);
      else selected.push({ key: nextKey.current++, file, image });
    }
    setFiles((pending) => [...pending, ...selected]);
    setFileError(problems.length ? problems.join(" ") : null);
  }
  const dropFiles = useEffectEvent((dropped: File[]): void => addFiles(dropped));

  useEffect(() => {
    const pane: HTMLElement | null = dropTarget.current;
    if (!pane) return;
    const carriesFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") === true;
    const stop = (): void => setDragging(false);
    const over = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent): void => {
      if (!(event.relatedTarget instanceof Node) || !pane.contains(event.relatedTarget)) stop();
    };
    const drop = (event: DragEvent): void => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      stop();
      dropFiles(Array.from(event.dataTransfer!.files));
    };
    pane.addEventListener("dragover", over);
    pane.addEventListener("dragleave", leave);
    pane.addEventListener("drop", drop);
    window.addEventListener("dragend", stop);
    return () => {
      pane.removeEventListener("dragover", over);
      pane.removeEventListener("dragleave", leave);
      pane.removeEventListener("drop", drop);
      window.removeEventListener("dragend", stop);
    };
  }, [dropTarget]);

  const mentioning: boolean = trigger?.kind === "mention";
  useEffect(() => {
    if (!mentioning) return;
    let live: boolean = true;
    setCatalogLoading(true);
    setCatalogError(null);
    const owner: string | null = project;
    const recipesRequest: Promise<{ value: MentionDefinition[]; error: unknown }> = owner === null
      ? Promise.resolve({ value: [], error: null })
      : call("listDefinitions", { query: { dir: `projects/${owner}/recipes` } }).then((entries: DefinitionEntry[]) => ({
        value: entries.filter(({ path }) => path.endsWith(".json")).map(({ path, value }) => ({
          name: string(object(value).name) || (path.split("/").at(-1) ?? path).replace(/\.json$/, ""),
          project: owner,
        })),
        error: null,
      }), (error: unknown) => ({ value: [] as MentionDefinition[], error }));
    const jobsRequest: Promise<{ value: JobView[]; error: unknown }> = call("listJobs", { query: owner === null ? {} : { project: owner } })
      .then((value) => ({ value, error: null }), (error: unknown) => ({ value: [] as JobView[], error }));
    void Promise.all([jobsRequest, recipesRequest]).then(([jobsResult, recipesResult]) => {
      if (!live) return;
      setCatalog({ jobs: jobsResult.value, recipes: recipesResult.value });
      const failure: unknown = jobsResult.error ?? recipesResult.error ?? null;
      setCatalogError(failure === null ? null : errorText(failure));
      setCatalogLoading(false);
    });
    return () => {
      live = false;
    };
  }, [mentioning, project]);

  const projectNames: Map<string, string> = new Map(projects.map(({ id, project: value }) => [id, value?.name ?? id]));
  const mentionItems: MentionItem[] = [
    ...projects.filter(({ id }) => project === null || id === project).map(({ id, project: value }): MentionItem => ({
      id: `project:${id}`, label: value?.name ?? id, scope: "Project", detail: "Project", reference: { project: id },
    })),
    ...(catalog?.jobs ?? []).filter(({ projectId }) => project === null || projectId === project).map((job): MentionItem => ({
      id: `job:${job.id}`, label: job.title, scope: "Job", detail: `Job · ${projectNames.get(job.projectId) ?? job.projectId}`, reference: { jobId: job.id },
    })),
    ...(catalog?.recipes ?? []).map((entry): MentionItem => ({
      id: `recipe:${entry.project}:${entry.name}`, label: `${entry.name} (project ${projectNames.get(entry.project) ?? entry.project})`, scope: "Workflow",
      detail: "Workflow", reference: { project: entry.project, recipe: entry.name },
    })),
  ];
  const query: string = trigger?.query.trim().toLowerCase() ?? "";
  const menuItems: MenuItem[] = trigger?.kind === "command"
    ? chatCommands.filter(({ name }) => name.slice(1).startsWith(query)).map(({ name, description }) => ({
      id: name, label: name, detail: description, disabled: compactBusy, run: () => runCommand(name),
    }))
    : trigger?.kind === "mention"
      ? mentionItems.filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(query)).slice(0, 50).map((item) => ({
        id: item.id, label: item.label, detail: item.detail, run: () => chooseMention(item),
      }))
      : [];
  const current: number = menuItems.length === 0 ? 0 : Math.min(active, menuItems.length - 1);
  const menuLoading: boolean = mentioning && catalogLoading;
  const menuError: string | null = mentioning ? catalogError : null;

  useLayoutEffect(() => {
    const caret: number | null = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    input.current?.setSelectionRange(caret, caret);
  }, [message]);

  useLayoutEffect(() => {
    if (!trigger) return;
    activeOption.current?.scrollIntoView?.({ block: "nearest" });
  }, [current, trigger, menuItems.length]);

  function keyAt(text: string, caret: number): string {
    return `${caret}:${text}`;
  }

  function refreshTrigger(text: string, caret: number, reset: boolean): void {
    if (dismissed.current === keyAt(text, caret)) return;
    setTrigger(triggerAt(text, caret));
    if (reset) setActive(0);
  }

  function changeMessage(text: string, caret: number): void {
    dismissed.current = null;
    setMessage(text);
    refreshTrigger(text, caret, true);
  }

  function closeTrigger(): void {
    dismissed.current = keyAt(message, input.current?.selectionStart ?? message.length);
    setTrigger(null);
  }

  function runCommand(name: string): void {
    dismissed.current = keyAt(message, input.current?.selectionStart ?? message.length);
    setTrigger(null);
    if (name !== chatCompactCommand) return;
    setMessage("");
    onCompact();
  }

  function chooseMention(item: MentionItem): void {
    if (trigger?.kind !== "mention") return;
    dismissed.current = keyAt(message, input.current?.selectionStart ?? trigger.end);
    pendingCaret.current = trigger.start;
    setMessage(message.slice(0, trigger.start) + message.slice(trigger.end));
    setContext({ reference: item.reference, scope: item.scope, label: item.label });
    setTrigger(null);
    input.current?.focus();
  }

  useImperativeHandle(ref, () => ({ send: (text) => void send.run(text) }));

  return (
    <ChatComposerArea>
      {dragging && <DropOverlay>{disabled ? "The chat is not available" : "Drop files to attach"}</DropOverlay>}
      {context && <ChatContextBar>
        <ChatContextChip title={`${context.scope}: ${context.label}`} scope={context.scope} label={context.label}
          removeLabel="Remove context" disabled={disabled} onRemove={() => setContext(null)} />
      </ChatContextBar>}
      {trigger && <ChatTriggerMenu id={menuId} label={trigger.kind === "command" ? "Chat commands" : "Context search"}
        onMouseDown={(event) => event.preventDefault()} status={<>
          {menuLoading && <ChatMenuStatus role="status"><Spinner size="xs" /> Searching…</ChatMenuStatus>}
          {!menuLoading && menuError && <ChatMenuStatus><ErrorText error={menuError} /></ChatMenuStatus>}
          {!menuLoading && !menuError && menuItems.length === 0 && <ChatMenuStatus role="status">No matches</ChatMenuStatus>}
        </>}>
        {menuItems.map((item, index) => <ChatMenuItem key={item.id} id={`${menuId}-option-${index}`} selected={index === current} disabled={item.disabled}
          label={item.label} detail={item.detail} ref={index === current ? activeOption : undefined} onSelect={item.run} />)}
      </ChatTriggerMenu>}
      <ChatComposerForm onSubmit={(event) => {
        event.preventDefault();
        if (canSend) void send.run();
      }}>
        {files.length > 0 && <ChatAttachmentList label="Selected files">
          {files.map(({ key, file, image }) => <ChatAttachmentTile key={key} removeLabel={`Remove ${file.name}`} disabled={disabled}
            onRemove={() => setFiles((pending) => pending.filter((entry) => entry.key !== key))}>
            {image ? <Thumbnail file={file} /> : <ChatAttachmentName>{file.name}</ChatAttachmentName>}
          </ChatAttachmentTile>)}
        </ChatAttachmentList>}
        <ChatComposerInput
          ref={input}
          role="combobox"
          aria-label="Message"
          aria-autocomplete="list"
          aria-expanded={trigger !== null}
          aria-controls={trigger ? menuId : undefined}
          aria-activedescendant={trigger && menuItems.length > 0 ? `${menuId}-option-${current}` : undefined}
          placeholder={`Ask the ${agent}…`}
          rows={1}
          autoFocus={autoFocus}
          value={message}
          disabled={!connected}
          readOnly={send.busy}
          onChange={(event) => changeMessage(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onBlur={() => {
            if (trigger) closeTrigger();
          }}
          onClick={(event) => refreshTrigger(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length, false)}
          onSelect={(event) => refreshTrigger(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length, false)}
          onKeyUp={(event) => {
            if (event.key !== "Escape") refreshTrigger(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length, false);
          }}
          onPaste={(event) => {
            const pasted: File[] = Array.from(event.clipboardData.files);
            if (!pasted.length) return;
            event.preventDefault();
            addFiles(pasted.map((file, index) => file.type.startsWith("image/") ? new File([file], `Pasted image ${nextKey.current + index + 1}.${file.type.slice(6)}`, { type: file.type }) : file));
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (trigger && (event.key === "ArrowDown" || event.key === "ArrowUp") && menuItems.length > 0) {
              event.preventDefault();
              setActive((index) => event.key === "ArrowDown" ? (index + 1) % menuItems.length : (index - 1 + menuItems.length) % menuItems.length);
              return;
            }
            if (trigger && event.key === "Escape") {
              event.preventDefault();
              closeTrigger();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (trigger && menuItems.length > 0) {
                const item: MenuItem | undefined = menuItems[current];
                if (item && !item.disabled) item.run();
              } else if (canSend) void send.run();
            }
          }}
        />
        <ChatComposerBar>
          <ChatFileInput
            ref={fileInput}
            multiple
            aria-label="Attach files"
            disabled={disabled}
            tabIndex={-1}
            onChange={(event) => {
              addFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
          />
          <IconButton label="Attach files, up to 10 MB each" icon={<ClipIcon />} disabled={disabled} onClick={() => fileInput.current?.click()} />
          {conversationActions}
          <ChatSendButton busy={send.busy} disabled={!canSend} />
        </ChatComposerBar>
      </ChatComposerForm>
      {(fileError || send.error) && <ChatFootnote><ErrorText error={fileError ?? send.error} /></ChatFootnote>}
    </ChatComposerArea>
  );
});

function Welcome({ project, pm, projectName, disabled, onSelect }: {
  project: string | null;
  pm: ProjectManagerIdentity | null;
  projectName: string | null;
  disabled: boolean;
  onSelect(text: string): void;
}) {
  const suggestions: Suggestion[] = project === null ? welcomeSuggestions.assistant : welcomeSuggestions.pm;
  return (
    <ChatWelcome
      avatar={project === null ? <AssistantAvatar /> : pm ? <ProjectManagerAvatar pm={pm} /> : undefined}
      text={projectName === null ? "What would you like to work on?" : <>What would you like to work on in <code>{projectName}</code>?</>}
      suggestions={
        <ChatSuggestions>
          {suggestions.map(({ text, icon }) => (
            <ChatSuggestion key={text} icon={icon} disabled={disabled} onClick={() => onSelect(text)}>{text}</ChatSuggestion>
          ))}
        </ChatSuggestions>
      }
    />
  );
}

function DefinitionPreview({ path, onClose }: { path: string; onClose(): void }) {
  const file = useData(() => call("getDefinition", { params: { path } }), [path], (event) => event.type === "definition.changed" && event.path === path);
  return (
    <Dialog open title={path} onOpenChange={(open) => !open && onClose()} width={720} footer={<Button onClick={onClose}>Close</Button>}>
      <ErrorText error={file.error} />
      {file.loading && <Spinner />}
      {file.data && <CodeBlock>{file.data.content}</CodeBlock>}
    </Dialog>
  );
}

export function ChatPanel() {
  const { pathname } = useLocation();
  const job: string | null = /^\/jobs\/([^/]+)/.exec(pathname)?.[1] ?? null;
  const owner = useData(() => job === null ? Promise.resolve(null) : call("getJob", { params: { id: decodeURIComponent(job) } }), [job]);
  if (job !== null && !owner.data && !owner.error) return null;
  const project: string | null = job === null ? chatProject(pathname) : owner.data?.job.projectId ?? null;
  return <Chat key={project ?? ""} project={project} />;
}

function Chat({ project }: { project: string | null }) {
  const agent: string = project === null ? "Assistant" : "Project Manager";
  const [target] = useState<ChatTarget>(() => ({ api: chatApi(project), agent, project }));
  const api: ChatApi = target.api;
  const connected: boolean = useConnected();
  const settings = useData(() => call("getChatAgentSettings", { query: project === null ? { role: "assistant" } : { role: "pm", project } }), [project],
    (event) => event.type === "project.updated" || (event.type === "configuration.changed" && ["accounts", "agents", "settings", "profiles"].includes(event.kind)));
  const projectList = useData(() => call("listProjects"), [], (event) => event.type === "project.updated" || (event.type === "configuration.changed" && event.kind === "agents"));
  const projects: Map<string, ProjectEntry> = new Map((projectList.data ?? []).map(({ id, project: loaded }) => [id, { name: loaded?.name ?? id, pm: loaded?.pm ?? null }]));
  const own: ProjectEntry | undefined = project === null ? undefined : projects.get(project);
  const configured = settings.data?.value;
  const pm: ProjectManagerIdentity | null = configured?.kind === "pm" ? configured : own?.pm ?? null;
  const title: string = configured?.name ?? pm?.name ?? agent;
  const ready: boolean | null = settings.data ? !!settings.data.effectiveModel : null;
  const projectName: string | null = project === null ? null : own?.name ?? project;
  const people: ChatTarget & ChatPeople = { ...target, projects };
  const detail = useData(() => api.get(), [], (event) => event.type === "chat.changed" && event.project === project);
  const [query, setQuery] = useSearchParams();
  const definition: string | null = query.get("definition");
  const chatAction: string | null = query.get("chatAction");
  const chatQuestion: string | null = query.get("chatQuestion");
  const focusKey: string | null = chatAction ? `action:${chatAction}` : chatQuestion ? `question:${chatQuestion}` : null;
  const focused = useRef<string | null>(null);
  const [active, setActive] = useState<boolean>(() => document.visibilityState === "visible" && document.hasFocus());
  const pane = useRef<HTMLElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const history = useRef<HTMLDivElement>(null);
  const followHistory = useRef<boolean>(true);
  const followFrame = useRef<number | null>(null);
  const followWritten = useRef<number | null>(null);
  const seenChat = useRef<number | null>(null);
  const marked = useRef<string | null>(null);
  const chat: ChatDetail | undefined = detail.data;
  const empty: boolean = chat?.messages.length === 0 && !chat.streamingReply && !detail.error;
  const lastReply: string = chat?.messages.findLast((message) => message.role === "assistant")?.id ?? "";
  const markRead = useAction(async () => {
    await api.read();
    detail.reload();
  });
  const compact = useAction(async () => {
    await api.send({ text: chatCompactCommand, attachmentIds: [] });
    detail.reload();
  });
  const clear = useAction(async () => {
    await api.clear();
    detail.reload();
  });
  const turnPending: boolean = chat?.messages.some(({ state }) => state === "queued" || state === "running") ?? false;
  const orders: Set<string> = new Set(chat?.messages.filter(({ role }) => role === "user").map(({ id }) => id));
  const replies: Map<string, ChatMessageView> = new Map();
  if (chat?.streamingReply?.replyTo) replies.set(chat.streamingReply.replyTo, chat.streamingReply);
  for (const message of chat?.messages ?? []) {
    if (message.replyTo) replies.set(message.replyTo, message);
  }
  const pending: ChatMessageView | undefined = chat?.messages.find((message) => message.role === "user" && (message.state === "running" || message.state === "queued") && !isCompaction(message));
  const canManage: boolean = connected && !compact.busy && !clear.busy && !turnPending;
  const canCompact: boolean = canManage && !!chat?.messages.some((message) => message.state === "completed" && !isCompaction(message));

  useEffect(() => {
    const update = (): void => setActive(document.visibilityState === "visible" && document.hasFocus());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    if (!active || !connected || !chat || detail.error || markRead.busy) return;
    if (marked.current !== null && (!chat.unread || marked.current === lastReply)) return;
    marked.current = lastReply;
    void markRead.run();
  }, [active, connected, chat, detail.error, lastReply, markRead.busy]);

  useEffect(() => {
    if (!focusKey) {
      focused.current = null;
      return;
    }
    const root: HTMLDivElement | null = history.current;
    if (!chat || !root || focused.current === focusKey) return;
    const attribute: string = chatAction ? "chatAction" : "chatQuestion";
    const target: HTMLElement | undefined = [...root.querySelectorAll<HTMLElement>("[data-chat-action], [data-chat-question]")]
      .find((element) => element.dataset[attribute] === (chatAction ?? chatQuestion));
    if (!target) return;
    focused.current = focusKey;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [chat, focusKey, chatAction, chatQuestion]);

  const stopFollowScroll = (): void => {
    if (followFrame.current !== null) cancelAnimationFrame(followFrame.current);
    followFrame.current = null;
    followWritten.current = null;
  };

  const scrollToEnd = (element: HTMLDivElement, smooth: boolean): void => {
    stopFollowScroll();
    const end: number = Math.max(0, element.scrollHeight - element.clientHeight);
    if (!smooth || reducedMotion() || end <= element.scrollTop) {
      element.scrollTop = end;
      return;
    }
    const start: number = element.scrollTop;
    const distance: number = end - start;
    let began: number | null = null;
    const step = (now: number): void => {
      began ??= now;
      const progress: number = Math.min((now - began) / followScrollMs, 1);
      followWritten.current = start + distance * (1 - (1 - progress) ** 3);
      element.scrollTop = followWritten.current;
      if (progress < 1) {
        followFrame.current = requestAnimationFrame(step);
        return;
      }
      followFrame.current = null;
      followWritten.current = null;
    };
    followFrame.current = requestAnimationFrame(step);
  };

  useEffect(() => () => stopFollowScroll(), []);

  useLayoutEffect(() => {
    const target: HTMLDivElement | null = history.current;
    if (!target) return;
    const messages: number = chat?.messages.length ?? 0;
    const previous: number | null = seenChat.current;
    seenChat.current = chat ? messages : null;
    if (!chat || !followHistory.current) return;
    if (previous === null || previous !== messages || !chat.streamingReply) {
      scrollToEnd(target, false);
      return;
    }
    scrollToEnd(target, true);
  }, [chat]);

  const actions: Map<string, ChatActionView[]> = new Map();
  const attachments: Map<string, ChatAttachmentView[]> = new Map();
  for (const action of chat?.actions ?? []) {
    const entries: ChatActionView[] = actions.get(action.messageId) ?? [];
    entries.push(action);
    actions.set(action.messageId, entries);
  }
  for (const attachment of chat?.attachments ?? []) {
    if (attachment.messageId === null) continue;
    const entries: ChatAttachmentView[] = attachments.get(attachment.messageId) ?? [];
    entries.push(attachment);
    attachments.set(attachment.messageId, entries);
  }
  return (
    <ChatContext.Provider value={people}>
    <ChatRegion label={agent}><ChatPane>
      <ChatToolbar label="Conversation identity">
        {(pm || project === null) && (pm
          ? <ProjectManagerAvatar pm={pm} />
          : <AssistantAvatar />)}
        <ChatTitle>{title}</ChatTitle>
      </ChatToolbar>
      {detail.error && <ChatFootnote><ErrorText error={detail.error} /></ChatFootnote>}
      {markRead.error && <ChatFootnote><Alert tone="danger" actions={<Button size="sm" disabled={!connected || markRead.busy} onClick={() => void markRead.run()}>Mark as read</Button>}>{errorMessage(markRead.error)}</Alert></ChatFootnote>}
      <ChatHistory ref={history} onScroll={(event) => {
        const pane: HTMLDivElement = event.currentTarget;
        if (followWritten.current !== null && Math.abs(pane.scrollTop - followWritten.current) <= 1) return;
        stopFollowScroll();
        followHistory.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop <= followThreshold;
      }}>
        {empty ? <Welcome project={project} pm={pm} projectName={projectName} disabled={!connected || ready !== true}
          onSelect={(text) => void composer.current?.send(text)} /> : <ChatThread>
          {detail.loading && !chat && <Spinner />}
          {chat?.messages.map((message) => {
            if (isCompaction(message)) return <Compaction key={message.id} message={message} />;
            if (message.replyTo && orders.has(message.replyTo)) return null;
            const own: ChatActionView[] = actions.get(message.replyTo ?? message.id) ?? [];
            const reply: ChatMessageView | undefined = replies.get(message.id);
            const working: boolean = message.id === pending?.id;
            return <Fragment key={message.id}>
              <Message message={message} connected={connected}
                actions={message.role === "assistant" ? own : []} attachments={attachments.get(message.id) ?? []} reload={detail.reload} />
              {message.role === "user" && (reply || working || own.length > 0) &&
                <Message message={reply} connected={connected} actions={own} attachments={reply ? attachments.get(reply.id) ?? [] : []}
                  reload={detail.reload} working={working} />}
            </Fragment>;
          })}
        </ChatThread>}
      </ChatHistory>
      {ready === false && connected && (
        <ChatFootnote>
          <Alert tone="warning" title={`No model for ${agent}`} actions={<Link to={project === null ? "/agents/edit/assistant" : `/agents/edit/${encodeURIComponent(configured?.kind === "pm" ? configured.cardId : "agent-default")}`}>Open agent card</Link>}>
            Choose a provider and model.
          </Alert>
        </ChatFootnote>
      )}
      {chat && <Composer ref={composer} connected={connected} ready={ready === true && !clear.busy} supportsImages={chat.supportsImages} reload={detail.reload} autoFocus={project === null}
        dropTarget={pane} project={project} projects={projectList.data ?? []} compactBusy={compact.busy} onCompact={() => void compact.run()}
        conversationActions={<>
          <IconButton label="Compact conversation" icon={<CompactIcon />} disabled={!canCompact} loading={compact.busy} onClick={() => void compact.run()} />
          <IconButton label="Clear conversation" icon={<TrashIcon />} disabled={!canManage || !chat.messages.length} loading={clear.busy} onClick={() => {
            if (window.confirm(`Delete this conversation and start a new ${agent} session?`)) void clear.run();
          }} />
        </>} />}
      {(compact.error || clear.error) && <ChatFootnote><ErrorText error={compact.error ?? clear.error} /></ChatFootnote>}
      {definition && <DefinitionPreview key={definition} path={definition} onClose={() => setQuery({}, { replace: true })} />}
    </ChatPane></ChatRegion>
    </ChatContext.Provider>
  );
}
