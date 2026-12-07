import { z } from "zod";
import { Accounts, ForgeKind, ServiceAccount } from "./accounts";
import { LoginCheckKind } from "./connector";
import { Artifact, ArtifactType } from "./artifacts";
import { Profiles } from "./profiles";
import { ChatAgent, NodeAgentCatalog, ProjectManagerAgent } from "./agent";
import { Settings } from "./settings";
import { Tiers } from "./tiers";
import { DefinitionName, KnowledgeFileName, Name } from "./common";
import { AuthKind, FailureReason, JobState, NodeRunState } from "./errors";
import { JobRequest, QueueKind, RequestHash } from "./events";
import { Node } from "./node";
import { Project, ProjectId } from "./project";
import { UsageView } from "./usage";

export const CreateProjectBody = z
  .object({
    project: Project,
  })
  .strict();
export type CreateProjectBody = z.infer<typeof CreateProjectBody>;

export const DeleteProjectBody = z.strictObject({ confirmName: z.string().default("") });
export type DeleteProjectBody = z.infer<typeof DeleteProjectBody>;

export const ExportProjectBody = z.object({
  path: z.string().min(1),
  history: z.boolean().default(false),
  logs: z.boolean().default(false),
  acceptFindings: z.array(z.string()).default([]),
}).strict().refine((body) => !body.logs || body.history, { path: ["logs"], message: "logs require history" });
export type ExportProjectBody = z.infer<typeof ExportProjectBody>;

export const ExportFinding = z.object({ fingerprint: z.string(), file: z.string(), line: z.number().int(), rule: z.string() });
export type ExportFinding = z.infer<typeof ExportFinding>;
export const ExportProjectResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("findings"), findings: z.array(ExportFinding) }),
  z.object({ state: z.literal("written"), path: z.string() }),
]);
export type ExportProjectResult = z.infer<typeof ExportProjectResult>;

export const ImportProjectBody = z.object({
  path: z.string().min(1),
  id: ProjectId.optional(),
  accounts: z.record(z.string().min(1), z.string().min(1)).optional(),
}).strict();
export type ImportProjectBody = z.infer<typeof ImportProjectBody>;

export const ImportProjectResult = z.discriminatedUnion("state", [
  z.object({ state: z.literal("needs-accounts"), accounts: z.array(z.object({ id: z.string(), kind: z.enum(["model", "forge", "service"]) })) }),
  z.object({ state: z.literal("imported"), id: ProjectId, differences: z.array(z.string()).optional() }),
]);
export type ImportProjectResult = z.infer<typeof ImportProjectResult>;

export const ArchiveReviewBody = z.strictObject({ path: z.string().min(1) });
export const ArchiveRisk = z.enum(["prompt_injection", "credential_access", "network_access", "shell_execution", "privileged_operation", "destructive_operation"]);
export type ArchiveRisk = z.infer<typeof ArchiveRisk>;
export const ArchiveReview = z.strictObject({
  projectId: ProjectId,
  model: z.enum(["complete", "partial", "unavailable", "failed"]),
  files: z.array(z.strictObject({
    path: z.string(),
    bytes: z.int().nonnegative(),
    content: z.enum(["text", "history", "binary", "too_large"]),
    modelReviewed: z.boolean(),
    findings: z.array(z.strictObject({ risk: ArchiveRisk, line: z.int().positive(), source: z.enum(["static", "model"]) })),
  })),
});
export type ArchiveReview = z.infer<typeof ArchiveReview>;

export const ImportProjectPreview = z.strictObject({
  review: ArchiveReview,
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  suggestedId: ProjectId.nullable(),
  accounts: z.array(z.strictObject({
    id: z.string(),
    choices: z.array(z.strictObject({ id: Name, label: z.string() })),
  })),
});
export type ImportProjectPreview = z.infer<typeof ImportProjectPreview>;

export const ImportProjectSelection = z.strictObject({
  id: ProjectId.optional(),
  accounts: z.record(z.string().min(1), Name),
});
export type ImportProjectSelection = z.infer<typeof ImportProjectSelection>;
export const CompleteProjectImportBody = ImportProjectSelection.extend({
  path: ArchiveReviewBody.shape.path,
  digest: ImportProjectPreview.shape.digest,
});
export type CompleteProjectImportBody = z.infer<typeof CompleteProjectImportBody>;

export const ProjectExportOptions = z.strictObject({ history: z.boolean().default(false) });
export type ProjectExportOptions = z.infer<typeof ProjectExportOptions>;

export const CreateJobBody = z
  .object({
    project: ProjectId,
    repositoryId: DefinitionName.optional(),
    workflow: Name.optional(),
    title: z.string().min(1),
    request: z.string().trim().min(1),
    ticketId: z.string().trim().min(1).optional(),
    parentJobId: z.string().nullable().default(null),
    baseBranch: z.string().min(1).optional(),
  })
  .strict();
export type CreateJobBody = z.infer<typeof CreateJobBody>;

export const QueueChoiceBody = z
  .object({
    choice: z.string().min(1),
    note: z.string().nullable().default(null),
    input: z.unknown().optional(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type QueueChoiceBody = z.infer<typeof QueueChoiceBody>;

export const LoginProvider = z.string().regex(/^[A-Za-z0-9._-]+$/);

export const StartHarnessLoginBody = z.object({ loginId: z.string().min(1).optional(), provider: LoginProvider.optional() }).strict();
export type StartHarnessLoginBody = z.infer<typeof StartHarnessLoginBody>;

export const LoginCodeBody = z.object({ code: z.string().min(1) }).strict();
export type LoginCodeBody = z.infer<typeof LoginCodeBody>;

export const StartForgeLoginBody = z.object({ host: z.string().min(1) }).strict();
export type StartForgeLoginBody = z.infer<typeof StartForgeLoginBody>;

export const RealignBody = z.object({ target: z.string().min(1).optional() }).strict();
export type RealignBody = z.infer<typeof RealignBody>;

export const LiveClientMessage = z.union([
  z.object({ auth: z.string().min(1) }).strict(),
  z.object({ subscribe: z.string().min(1) }).strict(),
  z.object({ unsubscribe: z.string().min(1) }).strict(),
]);
export type LiveClientMessage = z.infer<typeof LiveClientMessage>;

export const liveAuthFailed = 4401;

export const LogEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string(), at: z.number() }),
  z.object({ type: z.literal("tool_call"), toolCallId: z.string(), title: z.string(), kind: z.string(), status: z.string(), at: z.number() }),
  z.object({ type: z.literal("permission"), toolCallId: z.string(), optionId: z.string().nullable(), at: z.number() }),
  z.object({ type: z.literal("stderr"), text: z.string(), at: z.number() }),
  z.object({ type: z.literal("output"), text: z.string(), at: z.number() }),
]);
export type LogEvent = z.infer<typeof LogEvent>;

export const LiveMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("job.updated"), jobId: z.string(), projectId: ProjectId }),
  z.object({ type: z.literal("node_run.updated"), jobId: z.string(), nodeRunId: z.string(), projectId: ProjectId }),
  z.object({ type: z.literal("queue.updated"), itemId: z.string(), projectId: ProjectId }),
  z.object({ type: z.literal("project.updated"), projectId: ProjectId }),
  z.object({ type: z.literal("definition.changed"), path: z.string(), sha256: z.string().nullable() }),
  z.object({ type: z.literal("node_test.updated"), testId: z.string() }),
  z.object({ type: z.literal("configuration.changed"), kind: z.enum(["settings", "agents", "accounts", "profiles", "tiers"]) }),
  z.object({ type: z.literal("accounts.discovery_changed") }),
  z.object({ type: z.literal("accounts.states_changed") }),
  z.object({ type: z.literal("usage.changed"), connector: z.string() }),
  z.object({ type: z.literal("log.line"), attemptId: z.string(), event: LogEvent }),
  z.object({ type: z.literal("login.progress"), loginId: z.string(), attempt: z.number().int().nonnegative().optional(), text: z.string(), url: z.string().nullable(), done: z.boolean(), readsCode: z.boolean() }),
  z.object({ type: z.literal("chat.changed"), project: ProjectId.nullable() }),
  z.object({ type: z.literal("questions.changed") }),
  z.object({ type: z.literal("notify"), kind: z.string(), title: z.string(), body: z.string() }),
]);
export type LiveMessage = z.infer<typeof LiveMessage>;

export const ApiErrorCode = z.enum(["bad_request", "unauthorized", "forbidden", "not_found", "conflict", "gone", "engine_error"]);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

export const apiErrorStatus: Record<ApiErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  gone: 410,
  engine_error: 500,
};

export const ApiErrorBody = z.object({ error: ApiErrorCode, message: z.string() });
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

const Ok = z.object({ ok: z.literal(true) });
const IdParams = z.object({ id: z.string().min(1) });

export const DefinitionErrorView = z.object({
  file: z.string(), path: z.string(), message: z.string(),
  line: z.number().int().positive().optional(), column: z.number().int().positive().optional(), length: z.number().int().nonnegative().optional(),
});

export const chatAttachmentMaxBytes = 10_000_000;
export const chatCompactCommand = "/compact";
const chatAttachmentMaxBase64 = 4 * Math.ceil(chatAttachmentMaxBytes / 3);
export const ChatImageMime = z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export type ChatImageMime = z.infer<typeof ChatImageMime>;
const ChatAttachmentUpload = z.strictObject({
  name: z.string().trim().min(1).max(200).refine((name) => !/[/\\\0]/.test(name) && name !== "." && name !== "..", "a file name without folders"),
  mime: z.string().max(200),
  data: z.base64().max(chatAttachmentMaxBase64),
});
export const ChatReference = z.strictObject({
  project: ProjectId.optional(),
  jobId: z.string().min(1).optional(),
  nodeRunId: z.string().min(1).optional(),
  workflow: Name.optional(),
  node: Name.optional(),
  template: Name.optional(),
}).refine((reference) => Object.keys(reference).length > 0, "a context reference is required");
export type ChatReference = z.infer<typeof ChatReference>;
export const ChatSender = z.enum(["assistant", "pm", "job"]);
export type ChatSender = z.infer<typeof ChatSender>;
export const ChatQuestionView = z.object({
  itemId: z.string(),
  jobId: z.string().nullable(),
  question: z.string(),
  hash: z.string(),
  state: z.enum(["open", "resolved", "cancelled"]),
});
export type ChatQuestionView = z.infer<typeof ChatQuestionView>;
export const ChatMessageView = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  context: z.array(ChatReference),
  createdAt: z.number(),
  state: z.enum(["queued", "running", "completed", "interrupted", "failed"]),
  error: z.string().nullable(),
  replyTo: z.string().nullable(),
  ticket: z.string().optional(),
  sender: ChatSender.optional(),
  questionId: z.string().optional(),
  question: ChatQuestionView.optional(),
});
export type ChatMessageView = z.infer<typeof ChatMessageView>;
export const ChatAttachmentView = z.object({
  id: z.string(),
  messageId: z.string().nullable(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
});
export type ChatAttachmentView = z.infer<typeof ChatAttachmentView>;
export const ChatAttachmentContent = z.object({ mime: z.string(), data: z.base64() });
export const ChatConfirmationRow = z.object({ label: z.string(), value: z.string() });
export type ChatConfirmationRow = z.infer<typeof ChatConfirmationRow>;
export const ChatFormOption = z.strictObject({
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(300).optional(),
  recommended: z.boolean().optional(),
});
export const ChatFormQuestion = z.strictObject({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  prompt: z.string().trim().min(1).max(300),
  kind: z.enum(["single", "multiple", "text"]),
  options: z.array(ChatFormOption).max(8).default([]),
  placeholder: z.string().trim().min(1).max(120).optional(),
}).superRefine(({ kind, options }, ctx) => {
  if (kind === "text" && options.length) ctx.addIssue({ code: "custom", path: ["options"], message: "a text question has no options" });
  if (kind !== "text" && options.length < 2) ctx.addIssue({ code: "custom", path: ["options"], message: "a choice question needs at least 2 options" });
  if (new Set(options.map(({ label }) => label)).size !== options.length) ctx.addIssue({ code: "custom", path: ["options"], message: "option labels must be unique" });
});
export type ChatFormQuestion = z.infer<typeof ChatFormQuestion>;
export const ChatForm = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
  questions: z.array(ChatFormQuestion).min(1).max(6),
}).refine(({ questions }) => new Set(questions.map(({ id }) => id)).size === questions.length, { message: "question ids must be unique", path: ["questions"] });
export type ChatForm = z.infer<typeof ChatForm>;
export const ChatFormAnswer = z.strictObject({ choices: z.array(z.string()).default([]), text: z.string().trim().max(500).default("") });
export type ChatFormAnswer = z.infer<typeof ChatFormAnswer>;
export const ChatFormAnswers = z.strictObject({ answers: z.record(z.string(), ChatFormAnswer) });
export type ChatFormAnswers = z.infer<typeof ChatFormAnswers>;

export function chatFormProblem(form: ChatForm, answers: Record<string, ChatFormAnswer>): string | null {
  for (const question of form.questions) {
    const answer: ChatFormAnswer = answers[question.id] ?? { choices: [], text: "" };
    const labels: Set<string> = new Set(question.options.map(({ label }) => label));
    if (answer.choices.some((choice) => !labels.has(choice)) || new Set(answer.choices).size !== answer.choices.length) return `"${question.prompt}" has an unknown choice.`;
    const picked: number = answer.choices.length + (answer.text ? 1 : 0);
    if (question.kind === "text" ? !answer.text : picked === 0) return `Answer "${question.prompt}".`;
    if (question.kind === "single" && picked > 1) return `Pick one answer for "${question.prompt}".`;
  }
  return null;
}
export const ChatActionView = z.object({
  id: z.string(),
  messageId: z.string(),
  tool: z.string(),
  target: z.unknown(),
  createdAt: z.number(),
});
export type ChatActionView = z.infer<typeof ChatActionView>;
export const ChatDetail = z.object({
  unread: z.number().int().nonnegative(),
  messages: z.array(ChatMessageView),
  streamingReply: ChatMessageView.nullable().optional(),
  actions: z.array(ChatActionView),
  attachments: z.array(ChatAttachmentView),
  supportsImages: z.boolean().nullable(),
});
export type ChatDetail = z.infer<typeof ChatDetail>;
export const SendChatMessageBody = z.strictObject({
  text: z.string(),
  context: z.array(ChatReference).default([]),
  attachmentIds: z.array(z.ulid()).default([]),
}).refine(({ text, attachmentIds }) => text.trim() !== "" || attachmentIds.length > 0, "text or an attachment is required");
export type SendChatMessageBody = z.infer<typeof SendChatMessageBody>;

export const CreationView = z.object({
  step: z.number().int().min(0).max(6),
  error: z.string().nullable(),
  setupJob: z.object({ state: JobState, waitingReason: z.string().nullable() }).nullable(),
});
export type CreationView = z.infer<typeof CreationView>;

export const ForgeCapabilities = z.object({
  draft: z.boolean(),
  review: z.boolean(),
  ci: z.boolean(),
  retarget: z.boolean(),
});
export type ForgeCapabilities = z.infer<typeof ForgeCapabilities>;

export const ProjectForgeView = z.object({
  host: z.string().min(1),
  forge: ForgeKind,
  tool: z.enum(["gh", "glab", "aws", "git"]),
  account: z.string().nullable(),
  state: z.enum(["logged_in", "logged_out", "unknown", "not_checked"]),
  enabled: z.boolean(),
  login: z.boolean(),
  capabilities: ForgeCapabilities,
});
export type ProjectForgeView = z.infer<typeof ProjectForgeView>;

export const ProjectView = z.object({
  id: z.string(),
  project: Project.nullable(),
  forges: z.record(Name, ProjectForgeView),
  creating: CreationView.nullable(),
  errors: z.array(DefinitionErrorView),
});
export type ProjectView = z.infer<typeof ProjectView>;

export const JobView = z.object({
  id: z.string(),
  projectId: ProjectId,
  repositoryId: DefinitionName,
  title: z.string(),
  workflow: z.string(),
  state: JobState,
  waitingReason: z.string().nullable(),
  failureReason: z.string().nullable(),
  parentJobId: z.string().nullable(),
  baseBranch: z.string(),
  base: z.string().nullable(),
  target: z.string(),
  branch: z.string(),
  archived: z.boolean(),
  mergedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type JobView = z.infer<typeof JobView>;

export const NodeRunView = z.object({
  id: z.string(),
  node: z.string(),
  round: z.number().int(),
  state: NodeRunState,
  outcome: z.string().nullable(),
  waitingReason: z.string().nullable(),
  resetAt: z.number().nullable(),
  queueItemId: z.string().nullable(),
  auth: z.object({ account: z.string(), kind: AuthKind }).nullable(),
  failureReason: z.string().nullable(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
});
export type NodeRunView = z.infer<typeof NodeRunView>;

export const AttemptView = z.object({
  id: z.string(),
  nodeRunId: z.string(),
  profile: z.string().nullable(),
  model: z.string().nullable(),
  account: z.string().nullable(),
  tokens: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }),
  cost: z.number().nullable(),
  endReason: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
});
export type AttemptView = z.infer<typeof AttemptView>;

export const JobDetail = z.object({
  job: JobView,
  request: z.string(),
  jobRequest: JobRequest,
  requestHash: RequestHash,
  nodeRuns: z.array(NodeRunView),
  attempts: z.array(AttemptView),
  artifacts: z.array(Artifact),
});
export type JobDetail = z.infer<typeof JobDetail>;

const NodeTestInputValue = z.string().max(4_000_000);
export const NodeTestInputs = z.object({
  spec: NodeTestInputValue.optional(),
  diff: NodeTestInputValue.optional(),
  code_review: NodeTestInputValue.optional(),
  sha: NodeTestInputValue.optional(),
  pull_request: NodeTestInputValue.optional(),
  feedback: NodeTestInputValue.optional(),
  log: NodeTestInputValue.optional(),
}).strict();
export type NodeTestInputs = z.infer<typeof NodeTestInputs>;

export const NodeTestRunBody = z.object({
  node: Node,
  inputs: NodeTestInputs.default({}),
  sidecars: z.record(z.string(), z.string().max(1_000_000)).default({}),
}).strict();
export type NodeTestRunBody = z.infer<typeof NodeTestRunBody>;

export const NodeTestAnswerBody = z.object({
  choice: z.string().min(1).optional(),
  note: z.string().max(100_000).default(""),
}).strict();
export type NodeTestAnswerBody = z.infer<typeof NodeTestAnswerBody>;

export const NodeTestOutput = z.object({ type: ArtifactType, content: z.string() });
export type NodeTestOutput = z.infer<typeof NodeTestOutput>;

export const NodeTestFile = z.object({ path: z.string(), status: z.string() });
export type NodeTestFile = z.infer<typeof NodeTestFile>;

export const NodeTestQuestion = z.object({
  kind: z.enum(["agent", "human"]),
  text: z.string(),
  choices: z.array(z.string()),
  notes: z.array(z.string()),
  inputs: z.array(NodeTestOutput),
});
export type NodeTestQuestion = z.infer<typeof NodeTestQuestion>;

export const NodeTestView = z.object({
  id: z.string(),
  state: z.enum(["running", "waiting", "completed", "failed", "stopped"]),
  outcome: z.string().nullable(),
  failureReason: FailureReason.nullable(),
  outputs: z.array(NodeTestOutput),
  diff: z.string(),
  files: z.array(NodeTestFile),
  question: NodeTestQuestion.nullable(),
  error: z.string().nullable(),
  notice: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
});
export type NodeTestView = z.infer<typeof NodeTestView>;

export const WhyReason = z.object({
  reason: z.string(),
  text: z.string(),
  nodeRunId: z.string().nullable(),
  until: z.number().nullable(),
  queueItemId: z.string().nullable(),
  queueKind: QueueKind.nullable(),
  queueEscalated: z.boolean().nullable(),
  account: z.string().nullable(),
  jobId: z.string().nullable(),
});
export type WhyReason = z.infer<typeof WhyReason>;

export const WhyView = z.object({ jobId: z.string(), state: JobState, reasons: z.array(WhyReason) });
export type WhyView = z.infer<typeof WhyView>;

export const QueueItemView = z.object({
  id: z.string(),
  projectId: ProjectId,
  jobId: z.string().nullable(),
  kind: QueueKind,
  subject: z.unknown(),
  subjectHash: z.string(),
  choices: z.array(z.string()),
  state: z.enum(["open", "resolved", "cancelled"]),
  choice: z.string().nullable(),
  note: z.string().nullable(),
  hasRemovedArtifacts: z.boolean(),
  createdAt: z.number(),
  resolvedAt: z.number().nullable(),
});
export type QueueItemView = z.infer<typeof QueueItemView>;

export const PendingQuestionKind = z.enum(["pm-question", "agent-question"]);
export type PendingQuestionKind = z.infer<typeof PendingQuestionKind>;
export const PendingQuestionView = z.object({
  id: z.string(),
  projectId: ProjectId,
  jobId: z.string().nullable(),
  kind: PendingQuestionKind,
  text: z.string(),
  createdAt: z.number(),
});
export type PendingQuestionView = z.infer<typeof PendingQuestionView>;

export const StatusView = z.object({
  version: z.string(),
  globalPause: z.boolean(),
  interrupted: z.number().int(),
  notifications: z.number().int(),
  homeFindings: z.array(z.object({ path: z.string(), fix: z.array(z.string()) })),
});
export type StatusView = z.infer<typeof StatusView>;

export const NotificationTarget = z.object({ project: z.string().nullable(), job: z.string().nullable(), item: z.string().nullable() });
export type NotificationTarget = z.infer<typeof NotificationTarget>;
export const NotificationView = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  target: NotificationTarget.nullable(),
  seen: z.boolean(),
  createdAt: z.number(),
});
export type NotificationView = z.infer<typeof NotificationView>;

const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const PathParams = z.object({ path: z.string().min(1) });

export const DefinitionFile = z.object({ path: z.string(), content: z.string(), sha256: Sha });
export type DefinitionFile = z.infer<typeof DefinitionFile>;

export const DefinitionEntry = z.object({ path: z.string(), sha256: Sha, value: z.unknown().nullable(), errors: z.array(DefinitionErrorView) });
export type DefinitionEntry = z.infer<typeof DefinitionEntry>;

export const SaveDefinitionBody = z.object({ content: z.string(), baseSha256: Sha.nullable() }).strict();
export type SaveDefinitionBody = z.infer<typeof SaveDefinitionBody>;

export const SaveDefinitionResult = z.object({ sha256: Sha });

export const ValidateDefinitionBody = z.object({ path: z.string().min(1), content: z.string() }).strict();

export const UploadKnowledgeBody = z.object({
  files: z.array(z.object({ name: KnowledgeFileName, content: z.string().max(1_000_000) }).strict()).min(1).max(50),
}).strict();
export type UploadKnowledgeBody = z.infer<typeof UploadKnowledgeBody>;

export const RenameKnowledgeBody = z.object({ from: KnowledgeFileName, to: KnowledgeFileName }).strict();
export type RenameKnowledgeBody = z.infer<typeof RenameKnowledgeBody>;

const KnowledgeParams = z.object({ id: z.string().min(1), name: KnowledgeFileName });

export const InstantiateBody = z.object({ kind: z.enum(["node", "workflow"]), name: Name, project: ProjectId }).strict();
export type InstantiateBody = z.infer<typeof InstantiateBody>;

export const InstantiateResult = z.object({ created: z.array(z.string()), kept: z.array(z.string()) });

const globalFile = <S extends z.ZodType>(name: string, schema: S) =>
  ({
    get: { method: "GET", path: `/${name}`, response: z.object({ value: schema, sha256: Sha }) },
    put: { method: "PUT", path: `/${name}`, body: z.object({ value: schema, baseSha256: Sha }).strict(), response: z.object({ sha256: Sha }) },
  }) as const;
const settingsFile = globalFile("settings", Settings);
const agentsFile = globalFile("agents", NodeAgentCatalog);
const chatAgentQuery = z.object({ project: ProjectId.optional(), role: z.enum(["assistant", "pm"]).default("assistant") })
  .refine(({ project, role }) => !project || role === "pm", "Only a Project Manager can belong to a project.");
const accountsFile = globalFile("accounts", Accounts);
const profilesFile = globalFile("profiles", Profiles);
const tiersFile = globalFile("tiers", Tiers);

export const HarnessStatus = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ready") }),
  z.object({ state: z.literal("no_models") }),
  z.object({ state: z.literal("not_ready"), reason: z.enum(["logged_out", "error", "unknown", "unchecked"]) }),
]);
export type HarnessStatus = z.infer<typeof HarnessStatus>;

export const LoginView = z.object({
  id: z.string(),
  account: z.string(),
  connector: z.string(),
  defaultDir: z.boolean(),
  loginCheck: LoginCheckKind,
  state: z.enum(["logged_in", "logged_out", "unknown", "unchecked"]),
  status: HarnessStatus,
  email: z.string().nullable(),
  plan: z.string().nullable(),
  providers: z.array(z.string()).optional(),
  running: z.boolean(),
});
export type LoginView = z.infer<typeof LoginView>;

export const AccountState = z.enum(["logged_in", "logged_out", "unknown"]);
export type AccountState = z.infer<typeof AccountState>;
export const AccountCheckState = AccountState;
export type AccountCheckState = z.infer<typeof AccountCheckState>;
export const AccountCheckStates = z.record(z.string(), AccountCheckState);
export type AccountCheckStates = z.infer<typeof AccountCheckStates>;

export const AccountOptions = z.object({ models: z.array(z.string()), efforts: z.array(z.string()), names: z.record(z.string(), z.string()).optional() });
export type AccountOptions = z.infer<typeof AccountOptions>;

export const PrerequisiteView = z.object({ tool: z.string(), ok: z.boolean(), version: z.string().nullable(), problem: z.string().nullable(), setting: z.string().nullable() });
export type PrerequisiteView = z.infer<typeof PrerequisiteView>;

export const BuiltInHarness = z.enum(["claude-code", "codex", "opencode", "pi"]);
export type BuiltInHarness = z.infer<typeof BuiltInHarness>;

export const ForgeDiscovery = z.enum(["github", "gitlab", "codecommit"]);
export type ForgeDiscovery = z.infer<typeof ForgeDiscovery>;
export const TrackerDiscovery = z.enum(["jira", "linear"]);
export type TrackerDiscovery = z.infer<typeof TrackerDiscovery>;
export const AccountDiscovery = z.union([BuiltInHarness, ForgeDiscovery, TrackerDiscovery]);
export type AccountDiscovery = z.infer<typeof AccountDiscovery>;

const SetupHarness = z.object({
  connector: BuiltInHarness,
  installed: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean(),
  loginCheck: LoginCheckKind,
});
export const SetupView = z.object({
  harnesses: z.array(SetupHarness),
  workingAccounts: z.array(z.string()),
  accountStatuses: z.record(z.string(), HarnessStatus),
});
export type SetupView = z.infer<typeof SetupView>;

const ListJobsQuery = z.object({ project: ProjectId.optional(), archived: z.enum(["true", "false"]).optional() });
const ListQueueQuery = z.object({ project: ProjectId.optional(), state: z.enum(["open", "resolved", "cancelled"]).optional(), id: z.string().min(1).optional() });
const LogQuery = z.object({ view: z.enum(["events", "raw"]).default("raw") });
const ProjectMessageParams = z.object({ id: ProjectId, messageId: z.string().min(1) });

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type RouteDef = {
  method: Method;
  path: string;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  bodyLimit?: number;
  response: z.ZodType;
};

const control = (name: string) => ({ method: "POST", path: `/jobs/:id/${name}`, params: IdParams, response: Ok }) as const;

export const routes = {
  listProjects: { method: "GET", path: "/projects", response: z.array(ProjectView) },
  createProject: { method: "POST", path: "/projects", body: CreateProjectBody, response: z.object({ id: ProjectId }) },
  exportProject: { method: "POST", path: "/projects/:id/export", params: IdParams, body: ExportProjectBody, response: ExportProjectResult },
  importProject: { method: "POST", path: "/projects/import", body: ImportProjectBody, response: ImportProjectResult },
  analyzeArchive: { method: "POST", path: "/projects/import/analysis", body: ArchiveReviewBody, response: ArchiveReview },
  previewProjectImport: { method: "POST", path: "/projects/import/preview", body: ArchiveReviewBody, response: ImportProjectPreview },
  completeProjectImport: { method: "POST", path: "/projects/import/complete", body: CompleteProjectImportBody, response: z.object({ id: ProjectId, differences: z.array(z.string()).optional() }) },
  getProject: { method: "GET", path: "/projects/:id", params: IdParams, response: ProjectView },
  deleteProject: { method: "DELETE", path: "/projects/:id", params: IdParams, body: DeleteProjectBody, response: Ok },
  getArtifact: {
    method: "GET",
    path: "/artifacts/:job/:run/:name",
    params: z.object({ job: z.string().min(1), run: z.string().min(1), name: z.string().min(1) }),
    response: z.object({ artifact: Artifact, content: z.string(), encoding: z.literal("base64").optional() }),
  },
  getCreation: { method: "GET", path: "/projects/:id/creation", params: IdParams, response: CreationView },
  retryCreation: { method: "POST", path: "/projects/:id/creation/retry", params: IdParams, response: Ok },
  cancelCreation: { method: "POST", path: "/projects/:id/creation/cancel", params: IdParams, response: Ok },
  listJobs: { method: "GET", path: "/jobs", query: ListJobsQuery, response: z.array(JobView) },
  getJob: { method: "GET", path: "/jobs/:id", params: IdParams, response: JobDetail },
  whyJob: { method: "GET", path: "/jobs/:id/why", params: IdParams, response: WhyView },
  createJob: { method: "POST", path: "/jobs", body: CreateJobBody, response: z.object({ id: z.string() }) },
  stopJob: control("stop"),
  pauseJob: control("pause"),
  playJob: control("play"),
  resumeJob: control("resume"),
  restartJob: control("restart"),
  archiveJob: control("archive"),
  deleteJob: control("delete"),
  realignJob: { method: "POST", path: "/jobs/:id/realign", params: IdParams, body: RealignBody, response: Ok },
  checkMerge: { method: "POST", path: "/jobs/:id/check-merge", params: IdParams, response: z.object({ merged: z.boolean() }) },
  runNodeTest: { method: "POST", path: "/node-tests", body: NodeTestRunBody, bodyLimit: 12_000_000, response: z.object({ id: z.string() }) },
  getNodeTest: { method: "GET", path: "/node-tests/:id", params: IdParams, response: NodeTestView },
  getActiveNodeTest: { method: "GET", path: "/node-tests/active", response: NodeTestView.nullable() },
  stopNodeTest: { method: "POST", path: "/node-tests/:id/stop", params: IdParams, response: Ok },
  answerNodeTest: { method: "POST", path: "/node-tests/:id/answer", params: IdParams, body: NodeTestAnswerBody, response: Ok },
  resetNodeTests: { method: "POST", path: "/node-tests/reset", response: Ok },
  pauseAll: { method: "POST", path: "/pause", response: Ok },
  playAll: { method: "POST", path: "/play", response: Ok },
  playInterrupted: { method: "POST", path: "/play-interrupted", response: Ok },
  listQueue: { method: "GET", path: "/queue", query: ListQueueQuery, response: z.array(QueueItemView) },
  listQuestions: { method: "GET", path: "/questions", response: z.array(PendingQuestionView) },
  answerQueue: { method: "POST", path: "/queue/:id", params: IdParams, body: QueueChoiceBody, response: Ok },
  getStatus: { method: "GET", path: "/status", response: StatusView },
  getUsage: { method: "GET", path: "/usage", response: UsageView },
  refreshUsage: { method: "POST", path: "/usage/refresh", response: UsageView },
  listNotifications: { method: "GET", path: "/notifications", response: z.array(NotificationView) },
  markNotificationsSeen: { method: "POST", path: "/notifications/seen", response: Ok },
  deleteNotification: { method: "DELETE", path: "/notifications/:id", params: IdParams, response: Ok },
  getChat: { method: "GET", path: "/chat", response: ChatDetail },
  clearChat: { method: "DELETE", path: "/chat", response: Ok },
  answerChatProjectCreation: { method: "POST", path: "/chat/actions/:id/project-creation", params: IdParams, body: z.strictObject({ decision: z.enum(["approve", "cancel"]) }), response: Ok },
  answerChatProjectDeletion: { method: "POST", path: "/chat/actions/:id/project-deletion", params: IdParams, body: z.strictObject({ decision: z.enum(["approve", "cancel"]), confirmName: z.string().default("") }), response: Ok },
  answerChatAgentDeletion: { method: "POST", path: "/chat/actions/:id/agent-deletion", params: IdParams, body: z.strictObject({ decision: z.enum(["approve", "cancel"]) }), response: Ok },
  answerChatProjectUpdate: { method: "POST", path: "/chat/actions/:id/project-update", params: IdParams, body: z.strictObject({ decision: z.enum(["approve", "cancel"]) }), response: Ok },
  answerChatProjectImport: { method: "POST", path: "/chat/actions/:id/project-import", params: IdParams, body: z.discriminatedUnion("decision", [
    z.strictObject({ decision: z.literal("approve"), selection: ImportProjectSelection }),
    z.strictObject({ decision: z.literal("cancel") }),
  ]), response: Ok },
  answerChatProjectExport: { method: "POST", path: "/chat/actions/:id/project-export", params: IdParams, body: z.discriminatedUnion("decision", [
    z.strictObject({ decision: z.literal("approve"), fingerprints: z.array(z.string()) }),
    z.strictObject({ decision: z.literal("cancel") }),
  ]), response: Ok },
  answerChatForm: { method: "POST", path: "/chat/actions/:id/form", params: IdParams, body: ChatFormAnswers, response: ChatMessageView },
  sendChatMessage: { method: "POST", path: "/chat/messages", body: SendChatMessageBody, response: ChatMessageView },
  uploadChatAttachment: {
    method: "POST",
    path: "/chat/attachments",
    body: ChatAttachmentUpload,
    bodyLimit: chatAttachmentMaxBase64 + 1024,
    response: ChatAttachmentView,
  },
  getChatAttachment: { method: "GET", path: "/chat/attachments/:id", params: IdParams, response: ChatAttachmentContent },
  retryChatMessage: { method: "POST", path: "/chat/messages/:id/retry", params: IdParams, response: ChatMessageView },
  markChatRead: { method: "POST", path: "/chat/read", response: Ok },
  getProjectChat: { method: "GET", path: "/projects/:id/chat", params: IdParams, response: ChatDetail },
  clearProjectChat: { method: "DELETE", path: "/projects/:id/chat", params: IdParams, response: Ok },
  sendProjectChatMessage: { method: "POST", path: "/projects/:id/chat/messages", params: IdParams, body: SendChatMessageBody, response: ChatMessageView },
  uploadProjectChatAttachment: {
    method: "POST",
    path: "/projects/:id/chat/attachments",
    params: IdParams,
    body: ChatAttachmentUpload,
    bodyLimit: chatAttachmentMaxBase64 + 1024,
    response: ChatAttachmentView,
  },
  getProjectChatAttachment: { method: "GET", path: "/projects/:id/chat/attachments/:attachmentId", params: z.object({ id: ProjectId, attachmentId: z.string().min(1) }), response: ChatAttachmentContent },
  retryProjectChatMessage: { method: "POST", path: "/projects/:id/chat/messages/:messageId/retry", params: ProjectMessageParams, response: ChatMessageView },
  markProjectChatRead: { method: "POST", path: "/projects/:id/chat/read", params: IdParams, response: Ok },
  answerProjectChatForm: { method: "POST", path: "/projects/:id/chat/actions/:actionId/form", params: z.object({ id: ProjectId, actionId: z.string().min(1) }), body: ChatFormAnswers, response: ChatMessageView },
  listDefinitions: { method: "GET", path: "/definitions", query: z.object({ dir: z.string().min(1) }), response: z.array(DefinitionEntry) },
  getDefinition: { method: "GET", path: "/definitions/*path", params: PathParams, response: DefinitionFile },
  saveDefinition: { method: "PUT", path: "/definitions/*path", params: PathParams, body: SaveDefinitionBody, response: SaveDefinitionResult },
  getNodeTemplateUsage: { method: "GET", path: "/templates/nodes/:name/usage", params: z.object({ name: Name }), response: z.array(z.string()) },
  deleteTemplate: { method: "DELETE", path: "/definitions/*path", params: PathParams, body: z.strictObject({ baseSha256: Sha }), response: Ok },
  validateDefinition: { method: "POST", path: "/definitions/validate", body: ValidateDefinitionBody, response: z.object({ errors: z.array(DefinitionErrorView), warnings: z.array(DefinitionErrorView) }) },
  uploadKnowledge: { method: "POST", path: "/projects/:id/knowledge", params: IdParams, body: UploadKnowledgeBody, response: z.object({ saved: z.array(z.string()), removedLinks: z.array(z.object({ file: z.string(), link: z.string() })) }) },
  renameKnowledge: { method: "POST", path: "/projects/:id/knowledge/rename", params: IdParams, body: RenameKnowledgeBody, response: z.object({ updated: z.array(z.string()) }) },
  deleteKnowledge: { method: "DELETE", path: "/projects/:id/knowledge/:name", params: KnowledgeParams, response: Ok },
  instantiate: { method: "POST", path: "/definitions/instantiate", body: InstantiateBody, response: InstantiateResult },
  getSettings: settingsFile.get,
  putSettings: settingsFile.put,
  getAgents: agentsFile.get,
  putAgents: agentsFile.put,
  getChatAgentSettings: { method: "GET", path: "/chat-agent-settings", query: chatAgentQuery, response: z.object({ value: ChatAgent, effectiveModel: ChatAgent.options[0].shape.model, sha256: Sha }) },
  putChatAgentSettings: { method: "PUT", path: "/chat-agent-settings", query: z.object({ project: ProjectId }), body: z.strictObject({ value: ProjectManagerAgent.extend({ cardId: Name.optional() }), baseSha256: Sha }), response: z.object({ sha256: Sha }) },
  getAgentContext: { method: "GET", path: "/agents/:id/context", params: z.object({ id: Name }), response: z.object({ content: z.string(), sha256: Sha }) },
  putAgentContext: { method: "PUT", path: "/agents/:id/context", params: z.object({ id: Name }), body: z.strictObject({ content: z.string().max(1_000_000), baseSha256: Sha }), bodyLimit: 6_001_024, response: z.object({ sha256: Sha }) },
  getAccounts: accountsFile.get,
  putAccounts: accountsFile.put,
  getActiveJira: { method: "GET", path: "/accounts/jira/active", response: z.strictObject({ account: ServiceAccount, site: z.string() }).nullable() },
  getProfiles: profilesFile.get,
  putProfiles: profilesFile.put,
  getTiers: tiersFile.get,
  putTiers: tiersFile.put,
  listLogins: { method: "GET", path: "/logins", response: z.array(LoginView) },
  startHarnessLogin: { method: "POST", path: "/connectors/:connector/login", params: z.object({ connector: z.string().min(1) }), body: StartHarnessLoginBody, response: z.object({ loginId: z.string() }) },
  loginCode: { method: "POST", path: "/logins/:id/code", params: IdParams, body: LoginCodeBody, response: Ok },
  stopLogin: { method: "POST", path: "/logins/:id/stop", params: IdParams, response: Ok },
  recheckLogin: { method: "POST", path: "/logins/:id/recheck", params: IdParams, response: LoginView },
  recheckAccount: { method: "POST", path: "/accounts/:id/recheck", params: IdParams, response: z.object({ state: AccountState }) },
  getAccountStates: { method: "GET", path: "/accounts/states", response: AccountCheckStates },
  startAccountLogin: { method: "POST", path: "/accounts/:id/login", params: IdParams, response: z.object({ loginId: z.string() }) },
  startForgeLogin: { method: "POST", path: "/forge/login", body: StartForgeLoginBody, response: z.object({ loginId: z.string(), account: z.string() }) },
  ensureForgeAccount: { method: "POST", path: "/forge/account", body: StartForgeLoginBody, response: z.object({ account: z.string() }) },
  startTrackerLogin: { method: "POST", path: "/trackers/:server/login", params: z.object({ server: z.enum(["atlassian", "linear"]) }), response: z.object({ loginId: z.string() }) },
  accountOptions: { method: "GET", path: "/accounts/:id/options", params: IdParams, query: z.object({ model: z.string().min(1).optional() }), response: AccountOptions.nullable() },
  refreshAccountOptions: { method: "POST", path: "/accounts/:id/options/refresh", params: IdParams, response: AccountOptions.nullable() },
  checkPrerequisites: { method: "POST", path: "/prerequisites/check", response: z.array(PrerequisiteView) },
  getSetup: { method: "GET", path: "/setup", response: SetupView },
  getAccountDiscovery: { method: "GET", path: "/accounts/discovery", response: z.array(AccountDiscovery) },
  discoverAccounts: { method: "POST", path: "/accounts/discovery", response: Ok },
  loginProviders: { method: "GET", path: "/connectors/:connector/login-providers", params: z.object({ connector: z.string().min(1) }), query: z.object({ loginId: z.string().min(1).optional() }), response: z.array(z.string()) },
  getLog: { method: "GET", path: "/logs/:id", params: IdParams, query: LogQuery, response: z.union([z.object({ view: z.literal("raw"), lines: z.array(z.unknown()) }), z.object({ view: z.literal("events"), events: z.array(LogEvent) })]) },
} as const satisfies Record<string, RouteDef>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;

type Part<R, K extends "params" | "query" | "body"> = R extends Record<K, infer S extends z.ZodType> ? { [P in K]: z.input<S> } : { [P in K]?: never };
export type RouteInput<N extends RouteName> = Part<Routes[N], "params"> & Part<Routes[N], "query"> & Part<Routes[N], "body">;
export type RouteParsed<N extends RouteName> = {
  params: Routes[N] extends { params: infer S extends z.ZodType } ? z.output<S> : undefined;
  query: Routes[N] extends { query: infer S extends z.ZodType } ? z.output<S> : undefined;
  body: Routes[N] extends { body: infer S extends z.ZodType } ? z.output<S> : undefined;
};
export type RouteOutput<N extends RouteName> = z.input<Routes[N]["response"]>;
export type RouteResult<N extends RouteName> = z.output<Routes[N]["response"]>;
