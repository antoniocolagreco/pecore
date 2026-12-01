import type {
	DefinitionFile,
	NodeTestView,
	RouteResult,
} from "@pecore/schemas";
import {
	AgentSession,
	ApiError,
	ArtifactType,
	accountEnabled,
	accountLabel,
	activeJiraAccountLabel,
	commandFilesAccessNote,
	FilesAccess,
	HumanInterface,
	humanInterfaces,
	isNodeKindTag,
	minimumWaitIntervalSec,
	Name,
	Node,
	NodeOutputType,
	uniqueName,
} from "@pecore/schemas";
import type { ReactNode, Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Link, useBlocker, useNavigate, useParams } from "react-router";
import { call } from "../api/client";
import { errorText, useAction, useData } from "../api/hooks";
import { useConnected, useLive } from "../api/live";
import {
	artifactTypeExamples as typeExamples,
	artifactTypeLabels as typeLabels,
} from "../components/artifactLabels";
import { NodeTestPanel } from "../components/NodeTestPanel";
import { Page } from "../components/Page";
import { definitionTitle, templateTitle } from "../components/templateTitle";
import { useDefinitionIcons } from "../components/useDefinitionIcons";
import { restorePageScroll } from "../components/usePageScroll";
import { useViewState } from "../components/useViewState";
import { AgentSessionField } from "../ds/agent-fields";
import { Button, IconButton } from "../ds/button";
import { Chip, Chips, Switch } from "../ds/choice";
import { CodeBlock, Tabs } from "../ds/data";
import {
	DefinitionIconField,
	defaultDefinitionIcon,
} from "../ds/definition-icon";
import { Editor } from "../ds/editor";
import { Alert, Badge, Card, ErrorText } from "../ds/feedback";
import {
	FieldFrame,
	FieldGroup,
	FieldLabel,
	ReadOnlyField,
	TextArea,
	TextField,
} from "../ds/field";
import { PlusIcon, TrashIcon } from "../ds/icons";
import { Columns, FieldRow, Inline, RowList, Stack } from "../ds/layout";
import { nodeKindLabels } from "../ds/node-card";
import { Dialog, FieldHelp } from "../ds/overlay";
import { pageWidth } from "../ds/page";
import { Select } from "../ds/select";
import { Text } from "../ds/text";
import { NumberField, Segmented } from "../ds/values";

export function object(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

export function parseDraft(content: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(content);
		return value && typeof value === "object" && !Array.isArray(value)
			? object(value)
			: null;
	} catch {
		return null;
	}
}

export function string(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function definitionUrl(kind: "node" | "recipe", path: string): string {
	return (
		"/edit/" + kind + "/" + path.split("/").map(encodeURIComponent).join("/")
	);
}

export function settingUrl(section: string): string {
	return "/settings?section=" + encodeURIComponent(section);
}

type Validation = RouteResult<"validateDefinition">;
type ValidationError = Validation["errors"][number];
type Snapshot = Pick<DefinitionFile, "content" | "chatApproval"> & {
	sha256: string | null;
};
export type NewDefinition = { content: string; path(content: string): string };

export function useDefinitionDraft(
	existingPath: string,
	sidecar = false,
	creation?: NewDefinition,
	revalidate = "",
	showLoading = true,
) {
	const connected: boolean = useConnected();
	const remote = useData(async (): Promise<Snapshot> => {
		if (creation || !existingPath)
			return { content: creation?.content ?? "", sha256: null };
		try {
			return await call("getDefinition", { params: { path: existingPath } });
		} catch (error) {
			if (error instanceof ApiError && error.status === 404)
				return { content: "", sha256: null };
			throw error;
		}
	}, [existingPath, creation]);
	const [base, setBase] = useState<Snapshot>();
	const [draft, setDraft] = useState<string>();
	const [changed, setChanged] = useState(false);
	const [compared, setCompared] = useState<Snapshot>();
	const [savedPath, setSavedPath] = useState<string>();
	const [validation, setValidation] = useState<{
		content: string;
		result?: Validation;
		error?: string;
	}>();
	const saving = useRef(false);
	const pending = useRef<{ sha256: string | null } | null>(null);
	const baseline: Snapshot | undefined = base ?? remote.data;
	const content: string = draft ?? baseline?.content ?? "";
	const path: string = creation ? creation.path(content) : existingPath;
	const dirty: boolean = draft !== undefined && content !== baseline?.content;

	useLive(
		(message): void => {
			if (creation) return;
			if (
				message.type !== "definition.changed" ||
				message.path !== path ||
				message.sha256 === baseline?.sha256
			)
				return;
			if (saving.current) {
				pending.current = { sha256: message.sha256 };
				return;
			}
			setChanged(true);
			setCompared(undefined);
		},
		[path, baseline?.sha256],
	);

	useEffect(() => {
		if (!base && remote.data) setBase(remote.data);
		else if (base && remote.data && remote.data.sha256 !== base.sha256) {
			setChanged(true);
			setCompared(undefined);
		}
	}, [remote.data]);

	useEffect(() => {
		if (!connected || !baseline || !path || sidecar) return;
		let active: boolean = true;
		const timer = window.setTimeout(() => {
			void call("validateDefinition", { body: { path, content } }).then(
				(result) => {
					if (active) setValidation({ content, result });
				},
				(error: unknown) => {
					if (active) setValidation({ content, error: errorText(error) });
				},
			);
		}, 250);
		return () => {
			active = false;
			window.clearTimeout(timer);
		};
	}, [path, content, connected, !!baseline, sidecar, revalidate]);

	const compare = useAction(async () => {
		try {
			setCompared(await call("getDefinition", { params: { path } }));
		} catch (error) {
			if (!(error instanceof ApiError && error.status === 404)) throw error;
			setCompared({ content: "", sha256: null });
		}
	});

	const save = useAction(async (overwrite?: Snapshot) => {
		if (!baseline || saving.current) return;
		saving.current = true;
		let savedHash: string | null = null;
		try {
			const result = await call("saveDefinition", {
				params: { path },
				body: { content, baseSha256: (overwrite ?? baseline).sha256 },
			});
			savedHash = result.sha256;
			setBase({ content, sha256: savedHash });
			setDraft(undefined);
			setChanged(false);
			setCompared(undefined);
			if (creation) setSavedPath(path);
		} catch (error) {
			if (!(error instanceof ApiError && error.status === 409)) throw error;
			if (creation)
				throw new Error(
					"A definition with this name already exists. Choose another name.",
					{ cause: error },
				);
			setBase(baseline);
			setChanged(true);
			setCompared(undefined);
			throw error;
		} finally {
			saving.current = false;
			const notice = pending.current;
			pending.current = null;
			if (notice && notice.sha256 !== savedHash) {
				setChanged(true);
				setCompared(undefined);
			}
		}
	});

	const reload = useAction(async () => {
		if (dirty && !window.confirm("Discard your unsaved changes?")) return;
		let latest: Snapshot;
		try {
			latest = await call("getDefinition", { params: { path } });
		} catch (error) {
			if (!(error instanceof ApiError && error.status === 404)) throw error;
			latest = { content: "", sha256: null };
		}
		setBase(latest);
		setDraft(undefined);
		setCompared(undefined);
		setChanged(false);
		save.clear();
	});

	const errors: ValidationError[] | undefined =
		creation && !path && dirty
			? [{ file: "", path: "title", message: "Enter a name." }]
			: validation?.content === content
				? validation.result?.errors
				: undefined;
	const warnings =
		validation?.content === content ? validation.result?.warnings : undefined;
	const canSave: boolean =
		connected &&
		!!path &&
		!save.busy &&
		!compare.busy &&
		!reload.busy &&
		(sidecar || errors?.length === 0);
	const canCommit: boolean = canSave && dirty && !changed;

	return {
		content,
		original: baseline?.content,
		dirty,
		ready:
			!!baseline &&
			(!!creation || sidecar || baseline.sha256 !== null || dirty),
		errors,
		warnings,
		savedPath,
		sha256: baseline?.sha256 ?? null,
		chatApproval: baseline?.chatApproval,
		canCommit,
		canWrite: canSave && !changed,
		commit: save.run,
		editable: connected && !save.busy && !reload.busy,
		update(value: string): void {
			if (!base && baseline) setBase(baseline);
			setDraft(value);
		},
		feedback: (
			<>
				<ErrorText
					error={
						remote.error ??
						save.error ??
						compare.error ??
						reload.error ??
						(validation?.content === content ? validation.error : undefined)
					}
				/>
				{showLoading && !baseline && remote.loading && (
					<Text tone="muted">Loading definition…</Text>
				)}
				{baseline?.sha256 === null && !creation && !sidecar && !dirty && (
					<ErrorText error="Definition is missing." />
				)}
				{changed && (
					<Card padded>
						<Alert tone="warning">
							Changed elsewhere: reload, compare, keep mine
						</Alert>
						<Inline>
							<Button
								disabled={!connected || save.busy || reload.busy}
								onClick={() => void reload.run()}
							>
								Reload
							</Button>
							<Button
								disabled={!connected || save.busy || compare.busy}
								onClick={() => void compare.run()}
							>
								Compare
							</Button>
							<Button
								disabled={!canSave || !compared}
								onClick={() => void save.run(compared)}
							>
								Keep mine
							</Button>
						</Inline>
						{compared && (
							<Columns>
								<FieldGroup label="On disk">
									<CodeBlock>
										{compared.sha256 === null
											? "File removed"
											: compared.content}
									</CodeBlock>
								</FieldGroup>
								<FieldGroup label="Mine">
									<CodeBlock>{content}</CodeBlock>
								</FieldGroup>
							</Columns>
						)}
					</Card>
				)}
			</>
		),
		saveButton: (disabled = false): ReactNode => (
			<Button
				variant="primary"
				disabled={disabled || !canCommit}
				onClick={() => void save.run()}
			>
				Save
			</Button>
		),
	};
}

export function useTakenNames(dir: string, enabled: boolean): string[] {
	const entries = useData(
		() =>
			enabled ? call("listDefinitions", { query: { dir } }) : Promise.resolve([]),
		[dir, enabled],
		(event) =>
			event.type === "definition.changed" && event.path.startsWith(dir + "/"),
	);
	return (entries.data ?? []).map(({ path }) =>
		path.slice(dir.length + 1).replace(/\.json$/, ""),
	);
}

export function DeleteTemplateButton({
	path,
	sha256,
	title,
	disabled,
}: {
	path: string;
	sha256: string | null;
	title: string;
	disabled: boolean;
}) {
	const navigate = useNavigate();
	const [deleting, setDeleting] = useState(false);
	const isRecipe: boolean = path.startsWith("templates/recipes/");
	const label: string = isRecipe ? "Delete recipe" : "Delete node";
	const name: string = path.slice("templates/nodes/".length, -5);
	const usage = useData(
		(): Promise<string[]> =>
			isRecipe
				? Promise.resolve([])
				: call("getNodeTemplateUsage", { params: { name } }),
		[path],
		(event) =>
			!isRecipe &&
			(event.type === "project.updated" ||
				(event.type === "definition.changed" &&
					event.path.includes("/recipes/"))),
	);
	const reason: string | undefined = isRecipe
		? undefined
		: usage.error
			? "Could not check whether this node is in use."
			: !usage.data
				? "Checking whether this node is in use…"
				: usage.data.length
					? `Used by ${usage.data.join(", ")}.`
					: undefined;
	const unavailable: boolean = disabled || !sha256 || !!reason;
	const remove = useAction(async () => {
		if (!sha256) return;
		try {
			await call("deleteTemplate", {
				params: { path },
				body: { baseSha256: sha256 },
			});
		} catch (error) {
			if (!isRecipe) usage.reload();
			throw error;
		}
		await navigate(isRecipe ? "/templates?tab=recipes" : "/templates", {
			replace: true,
			state: restorePageScroll,
		});
	});
	const trigger = (
		<Button
			variant="danger"
			disabled={unavailable}
			onClick={() => {
				remove.clear();
				setDeleting(true);
			}}
		>
			{label}
		</Button>
	);
	return (
		<>
			{reason ? <span title={reason}>{trigger}</span> : trigger}
			<Dialog
				open={deleting}
				onOpenChange={(open) => {
					if (!open && !remove.busy) setDeleting(false);
				}}
				title={`Delete ${title}?`}
				footer={
					<>
						<Button
							variant="danger"
							loading={remove.busy}
							disabled={unavailable}
							onClick={() => void remove.run()}
						>
							{label}
						</Button>
						<Button disabled={remove.busy} onClick={() => setDeleting(false)}>
							Cancel
						</Button>
					</>
				}
			>
				<ErrorText error={remove.error} />
			</Dialog>
		</>
	);
}

export function useUnsaved(dirty: boolean): ReactNode {
	const connected: boolean = useConnected();
	const blocker = useBlocker(dirty);
	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent): void => {
			event.preventDefault();
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);
	return (
		<Dialog
			open={blocker.state === "blocked"}
			onOpenChange={(open) => !open && blocker.reset?.()}
			title="Unsaved changes"
			description="Leave this editor and discard your changes?"
			width={400}
			footer={
				<>
					<Button
						variant="danger"
						disabled={!connected}
						onClick={() => blocker.proceed?.()}
					>
						Discard and leave
					</Button>
					<Button disabled={!connected} onClick={() => blocker.reset?.()}>
						Cancel
					</Button>
				</>
			}
		/>
	);
}

const plainMessages: Readonly<Record<string, string>> = {
	"lower case letters, digits and dashes, starting with a letter":
		"Use lowercase letters, digits and dashes, starting with a letter.",
	"lower case letters, digits and underscores, starting with a letter":
		"Use lowercase letters, digits and underscores, starting with a letter.",
	"at most 24 characters, so it fits on its card": "Use at most 24 characters.",
	"duplicate outcome": "Each result needs a different name.",
	"exactly one of tier and profiles":
		"Choose one agent setting: a tier or a profile list.",
	"Too small: expected string to have >=1 characters": "Enter a value.",
	"Too small: expected array to have >=1 items": "Add at least one item.",
	"Invalid input: expected number, received undefined":
		"Enter a number of seconds.",
	"Invalid input: expected number, received null": "Enter a number of seconds.",
	"Invalid input: expected string, received undefined": "Enter a value.",
};

function plainMessage(message: string): string {
	const known: string | undefined = plainMessages[message];
	if (known) return known;
	const missingOutcome = /^(.+) is not in outcomes$/.exec(message);
	if (missingOutcome)
		return `"${missingOutcome[1]}" is not one of this node's results.`;
	return message;
}

export function DefinitionErrors({
	errors,
	showPath = true,
}: {
	errors: RouteResult<"validateDefinition">["errors"] | undefined;
	showPath?: boolean;
}) {
	return (
		<>
			{errors?.map((error, index) => (
				<ErrorText
					key={index}
					error={
						(showPath && error.path ? error.path + ": " : "") +
						plainMessage(error.message)
					}
				/>
			))}
		</>
	);
}

type SidecarStatus = {
	path: string;
	ready: boolean;
	dirty: boolean;
	missing: boolean;
	canCommit: boolean;
	content: string;
};
type SidecarHandle = { commit(): Promise<boolean> };

function SidecarFile({
	path,
	disabled,
	onStatus,
	ref,
}: {
	path: string;
	disabled: boolean;
	onStatus(status: SidecarStatus): void;
	ref: Ref<SidecarHandle>;
}) {
	const file = useDefinitionDraft(path, true);
	useImperativeHandle(ref, () => ({ commit: file.commit }), [file.commit]);
	useEffect(
		() =>
			onStatus({
				path,
				ready: file.ready,
				dirty: file.dirty,
				missing: file.sha256 === null,
				canCommit: file.canWrite,
				content: file.content,
			}),
		[
			path,
			file.ready,
			file.dirty,
			file.sha256,
			file.canWrite,
			file.content,
			onStatus,
		],
	);
	return (
		<Stack>
			<FieldLabel>Node Context</FieldLabel>
			{file.feedback}
			{file.ready && (
				<Editor
					content={file.content}
					change={file.update}
					disabled={disabled || !file.editable}
					isMarkdown
					paper
					size="prompt"
				/>
			)}
		</Stack>
	);
}

const nodeKinds: { value: Node["kind"]; label: string }[] = [
	{ value: "agent", label: nodeKindLabels.agent },
	{ value: "command", label: nodeKindLabels.command },
	{ value: "human", label: nodeKindLabels.human },
];
const interfaceOptions: { value: HumanInterface; label: string }[] =
	HumanInterface.options.map((value) => ({
		value,
		label: humanInterfaces[value].label,
	}));
const humanFields: Record<HumanInterface, Record<string, unknown>> = {
	decision: {
		interface: "decision",
		outcomes: ["yes", "no"],
		outputs: undefined,
	},
	"code-review": {
		interface: "code-review",
		outcomes: ["approved", "changes_requested", "rejected"],
		outputs: { changes_requested: "code_review" },
	},
	"report-review": {
		interface: "report-review",
		outcomes: ["approved", "changes_requested", "rejected"],
		outputs: { changes_requested: "feedback" },
	},
};
const inputTypes: ArtifactType[] = [...NodeOutputType.options, "diff"];
const typesHelp: ReactNode = (
	<>
		{inputTypes.map((type) => (
			<span key={type}>
				<br />
				<br />
				<strong>{typeLabels[type]}</strong>: {typeExamples[type]}
			</span>
		))}
	</>
);
const typeOptions: { value: string; label: string }[] = [
	{ value: "", label: "None" },
	...NodeOutputType.options.map((type) => ({
		value: type,
		label: typeLabels[type],
	})),
];

function resultName(value: string): string {
	return value
		.toLowerCase()
		.replace(/[\s-]+/g, "_")
		.replace(/[^a-z0-9_]/g, "");
}
const ruleKinds: { value: string; label: string }[] = [
	{ value: "stdoutLastLine", label: "Last line of the output" },
	{ value: "stdoutJson", label: "Field of JSON output" },
	{ value: "file", label: "File in the command folder" },
];
const ruleHints: Record<string, string> = {
	stdoutLastLine: "Name of the field that stores the line, for example url",
	stdoutJson: "Path of the field, for example result.url",
	file: "Path relative to the command folder, for example .pecore/spec.json",
};
const filesAccessHelp: Record<FilesAccess, string> = {
	none: "Runs in an empty folder. It cannot read or change the job's files.",
	read: "Runs in the job's files and cannot change them.",
	write:
		"Runs in the job's files and may change them. Later nodes receive the edits.",
};
const initialNodeFields: Record<Node["kind"], Record<string, unknown>> = {
	agent: {
		outcomes: ["success"],
		changesFiles: false,
		timeoutSec: 300,
		agent: { tier: "standard" },
	},
	command: {
		script: "",
		outcomes: ["success", "failure"],
		failOutcomes: ["failure"],
		filesAccess: "read",
		timeoutSec: 300,
		outcomeRules: [
			{ exitCode: 0, outcome: "success" },
			{ exitCode: "other", outcome: "failure" },
		],
	},
	human: humanFields.decision,
};

function Inputs({
	inputs,
	optional,
	inputsError,
	optionalInputsError,
	disabled,
	onChange,
}: {
	inputs: unknown;
	optional: unknown;
	inputsError?: string;
	optionalInputsError?: string;
	disabled: boolean;
	onChange(inputs: ArtifactType[], optional: ArtifactType[]): void;
}) {
	const list = (value: unknown): ArtifactType[] =>
		(Array.isArray(value) ? value : []).flatMap(
			(type) => ArtifactType.safeParse(type).data ?? [],
		);
	const required: ArtifactType[] = list(inputs);
	const extra: ArtifactType[] = list(optional);
	const help = (label: string): ReactNode => (
		<FieldHelp title={label}>
			The data this command works on, produced by earlier nodes of the job. For
			example, a command that opens a pull request needs the spec to write its
			description. Pick the kinds of data it needs: a required one must exist or
			the recipe cannot be saved; an optional one is used only if it exists. In
			the recipe you then choose which node it comes from, with Reads from.
			{typesHelp}
		</FieldHelp>
	);
	const group = (
		label: string,
		error: string | undefined,
		selected: ArtifactType[],
		other: ArtifactType[],
		set: (next: ArtifactType[], rest: ArtifactType[]) => void,
	): ReactNode => (
		<FieldFrame label={label} labelAction={help(label)} error={error}>
			<Chips label={label}>
				{inputTypes.map((type) => (
					<Chip
						key={type}
						pressed={selected.includes(type)}
						disabled={disabled}
						onClick={() =>
							set(
								selected.includes(type)
									? selected.filter((t) => t !== type)
									: [...selected, type],
								other.filter((t) => t !== type),
							)
						}
					>
						{typeLabels[type]}
					</Chip>
				))}
			</Chips>
		</FieldFrame>
	);
	return (
		<>
			{group("Required inputs", inputsError, required, extra, (next, rest) =>
				onChange(next, rest),
			)}
			{group(
				"Optional inputs",
				optionalInputsError,
				extra,
				required,
				(next, rest) => onChange(rest, next),
			)}
			<Text tone="muted">
				The recipe chooses where each input comes from. The script receives a
				JSON object on stdin with one key per input type, for example{" "}
				<code>jq '.spec'</code>.
			</Text>
		</>
	);
}

function renameKey<T>(
	record: Record<string, T>,
	from: string,
	to: string,
): Record<string, T> {
	return Object.fromEntries(
		Object.entries(record).map(([key, value]) => [
			key === from ? to : key,
			value,
		]),
	);
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
	return Object.fromEntries(
		Object.entries(record).filter(([name]) => name !== key),
	);
}

type JsonNode =
	| {
			start: number;
			end: number;
			type: "object";
			entries: { key: string; keyStart: number; value: JsonNode }[];
	  }
	| { start: number; end: number; type: "array"; items: JsonNode[] }
	| {
			start: number;
			end: number;
			type: "string" | "number" | "boolean" | "null";
	  };

type JsonEdit = { start: number; end: number; text: string };

function skipJsonSpace(text: string, index: number): number {
	while (
		index < text.length &&
		(text[index] === " " ||
			text[index] === "\n" ||
			text[index] === "\r" ||
			text[index] === "\t")
	)
		index++;
	return index;
}

function jsonStringEnd(text: string, start: number): number {
	let index: number = start + 1;
	while (index < text.length) {
		if (text[index] === "\\") index += 2;
		else if (text[index] === '"') return index + 1;
		else index++;
	}
	throw new Error("Unterminated JSON string");
}

function parseJsonNode(text: string, start: number): JsonNode {
	const at: number = skipJsonSpace(text, start);
	const first: string | undefined = text[at];
	if (first === "{") {
		const entries: { key: string; keyStart: number; value: JsonNode }[] = [];
		let index: number = skipJsonSpace(text, at + 1);
		if (text[index] === "}")
			return { start: at, end: index + 1, type: "object", entries };
		while (index < text.length) {
			if (text[index] !== '"') throw new Error("Expected a JSON key");
			const keyStart: number = index;
			const keyEnd: number = jsonStringEnd(text, keyStart);
			const key: string = JSON.parse(text.slice(keyStart, keyEnd)) as string;
			index = skipJsonSpace(text, keyEnd);
			if (text[index] !== ":") throw new Error("Expected a JSON value");
			const value: JsonNode = parseJsonNode(text, index + 1);
			entries.push({ key, keyStart, value });
			index = skipJsonSpace(text, value.end);
			if (text[index] === ",") {
				index = skipJsonSpace(text, index + 1);
				continue;
			}
			if (text[index] === "}")
				return { start: at, end: index + 1, type: "object", entries };
			throw new Error("Expected a JSON object end");
		}
	}
	if (first === "[") {
		const items: JsonNode[] = [];
		let index: number = skipJsonSpace(text, at + 1);
		if (text[index] === "]")
			return { start: at, end: index + 1, type: "array", items };
		while (index < text.length) {
			const value: JsonNode = parseJsonNode(text, index);
			items.push(value);
			index = skipJsonSpace(text, value.end);
			if (text[index] === ",") {
				index = skipJsonSpace(text, index + 1);
				continue;
			}
			if (text[index] === "]")
				return { start: at, end: index + 1, type: "array", items };
			throw new Error("Expected a JSON array end");
		}
	}
	if (first === '"') {
		const end: number = jsonStringEnd(text, at);
		return { start: at, end, type: "string" };
	}
	if (text.startsWith("true", at))
		return { start: at, end: at + 4, type: "boolean" };
	if (text.startsWith("false", at))
		return { start: at, end: at + 5, type: "boolean" };
	if (text.startsWith("null", at))
		return { start: at, end: at + 4, type: "null" };
	let end: number = at + 1;
	while (end < text.length && /[0-9eE+.-]/.test(text[end] ?? "")) end++;
	return { start: at, end, type: "number" };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function sameJson(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (Array.isArray(left) || Array.isArray(right)) {
		if (
			!Array.isArray(left) ||
			!Array.isArray(right) ||
			left.length !== right.length
		)
			return false;
		return left.every((value, index) => sameJson(value, right[index]));
	}
	if (isJsonObject(left) && isJsonObject(right)) {
		const leftKeys: string[] = Object.keys(left);
		const rightKeys: string[] = Object.keys(right);
		return (
			leftKeys.length === rightKeys.length &&
			leftKeys.every(
				(key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]),
			)
		);
	}
	return false;
}

function jsonIndent(text: string): string {
	return /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";
}

function lineIndent(text: string, position: number): string {
	const start: number = text.lastIndexOf("\n", position - 1) + 1;
	return /^[ \t]*/.exec(text.slice(start, position))?.[0] ?? "";
}

function formatJsonValue(
	value: unknown,
	multiline: boolean,
	indent: string,
	unit: string,
): string {
	if (!multiline) return JSON.stringify(value);
	return JSON.stringify(value, null, unit).replaceAll("\n", "\n" + indent);
}

function replaceJsonNode(
	text: string,
	node: JsonNode,
	value: unknown,
	edits: JsonEdit[],
): void {
	const multiline: boolean = text.slice(node.start, node.end).includes("\n");
	edits.push({
		start: node.start,
		end: node.end,
		text: formatJsonValue(
			value,
			multiline,
			lineIndent(text, node.start),
			jsonIndent(text),
		),
	});
}

function removedJsonRuns(
	entries: { key: string; keyStart: number; value: JsonNode }[],
	removed: Set<string>,
): { start: number; end: number }[] {
	const runs: { start: number; end: number }[] = [];
	let index: number = 0;
	while (index < entries.length) {
		if (!removed.has(entries[index]!.key)) {
			index++;
			continue;
		}
		const first: number = index;
		while (index < entries.length && removed.has(entries[index]!.key)) index++;
		const previous:
			| { key: string; keyStart: number; value: JsonNode }
			| undefined = entries[first - 1];
		const next: { key: string; keyStart: number; value: JsonNode } | undefined =
			entries[index];
		runs.push({
			start: previous && !next ? previous.value.end : entries[first]!.keyStart,
			end: next ? next.keyStart : entries[index - 1]!.value.end,
		});
	}
	return runs;
}

function diffJson(
	text: string,
	node: JsonNode,
	before: unknown,
	after: unknown,
	edits: JsonEdit[],
): void {
	if (sameJson(before, after)) return;
	if (isJsonObject(before) && isJsonObject(after) && node.type === "object") {
		const entries = new Map(node.entries.map((entry) => [entry.key, entry]));
		const kept = node.entries.filter((entry) =>
			Object.hasOwn(after, entry.key),
		);
		if (!kept.length) {
			replaceJsonNode(text, node, after, edits);
			return;
		}
		for (const entry of kept)
			diffJson(text, entry.value, before[entry.key], after[entry.key], edits);
		const removed = new Set(
			node.entries
				.filter((entry) => !Object.hasOwn(after, entry.key))
				.map((entry) => entry.key),
		);
		for (const run of removedJsonRuns(node.entries, removed))
			edits.push({ ...run, text: "" });
		const additions = Object.entries(after).filter(
			([key]) => !entries.has(key),
		);
		if (additions.length) {
			const anchor = kept.at(-1)!;
			const multiline: boolean = text
				.slice(node.start, node.end)
				.includes("\n");
			const indent: string = lineIndent(text, anchor.keyStart);
			const separator: string = multiline ? ",\n" + indent : ", ";
			const body: string = additions
				.map(
					([key, value]) =>
						JSON.stringify(key) +
						": " +
						formatJsonValue(value, multiline, indent, jsonIndent(text)),
				)
				.join(separator);
			edits.push({
				start: anchor.value.end,
				end: anchor.value.end,
				text: separator + body,
			});
		}
		return;
	}
	if (Array.isArray(before) && Array.isArray(after) && node.type === "array") {
		if (!before.length || !after.length || !node.items.length) {
			replaceJsonNode(text, node, after, edits);
			return;
		}
		const common: number = Math.min(before.length, after.length);
		for (let index = 0; index < common; index++)
			diffJson(text, node.items[index]!, before[index], after[index], edits);
		if (after.length < before.length) {
			edits.push({
				start: node.items[after.length - 1]!.end,
				end: node.items.at(-1)!.end,
				text: "",
			});
		} else if (after.length > before.length) {
			const anchor: JsonNode = node.items[before.length - 1]!;
			const multiline: boolean = text
				.slice(node.start, node.end)
				.includes("\n");
			const indent: string = lineIndent(text, anchor.start);
			const separator: string = multiline ? ",\n" + indent : ", ";
			const body: string = after
				.slice(before.length)
				.map((value) =>
					formatJsonValue(value, multiline, indent, jsonIndent(text)),
				)
				.join(separator);
			edits.push({
				start: anchor.end,
				end: anchor.end,
				text: separator + body,
			});
		}
		return;
	}
	replaceJsonNode(text, node, after, edits);
}

function applyJsonEdits(text: string, edits: JsonEdit[]): string {
	const sorted: JsonEdit[] = [...edits].sort(
		(left, right) => left.start - right.start || left.end - right.end,
	);
	let cursor: number = 0;
	let result: string = "";
	for (const edit of sorted) {
		if (edit.start < cursor) continue;
		result += text.slice(cursor, edit.start) + edit.text;
		cursor = edit.end;
	}
	return result + text.slice(cursor);
}

function updateJsonContent(current: string, next: unknown): string {
	let before: unknown;
	let node: JsonNode;
	try {
		before = JSON.parse(current);
		node = parseJsonNode(current, 0);
	} catch {
		return JSON.stringify(next, null, 2) + "\n";
	}
	const after: unknown = JSON.parse(JSON.stringify(next));
	if (sameJson(before, after)) return current;
	const edits: JsonEdit[] = [];
	diffJson(current, node, before, after, edits);
	return applyJsonEdits(current, edits);
}

function uniqueResultName(outcomes: string[], base: string): string {
	let name: string = base;
	let index: number = 2;
	while (outcomes.includes(name)) name = `${base}_${index++}`;
	return name;
}

const newNodeTemplate: NewDefinition = {
	content:
		JSON.stringify(
			{ name: "", title: "", description: "", icon: defaultDefinitionIcon.node },
			null,
			2,
		) + "\n",
	path(content) {
		const name = Name.safeParse(parseDraft(content)?.name);
		return name.success ? `templates/nodes/${name.data}.json` : "";
	},
};

function NodeFile({
	path,
	newTemplate,
}: {
	path: string;
	newTemplate: boolean;
}) {
	const navigate = useNavigate();
	const creation: NewDefinition | undefined = newTemplate
		? newNodeTemplate
		: undefined;
	const file = useDefinitionDraft(path, false, creation);
	const takenNames: string[] = useTakenNames("templates/nodes", !!creation);
	const icons = useDefinitionIcons();
	const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus>();
	const [sidecarName, setSidecarName] = useState("");
	const [tab, setTab] = useViewState<"edit" | "test">("node.tab", "edit");
	const [testState, setTestState] = useState<NodeTestView["state"] | null>(
		null,
	);
	const [newContextFile] = useState(() =>
		newTemplate ? `node-context-${crypto.randomUUID()}.md` : "",
	);
	const sidecar = useRef<SidecarHandle>(null);
	const sidecarDirty: boolean = sidecarStatus?.dirty ?? false;
	const warn = useUnsaved(file.dirty || sidecarDirty);
	useEffect(() => {
		if (file.savedPath)
			void navigate(definitionUrl("node", file.savedPath), { replace: true });
	}, [file.savedPath, navigate]);
	const draft = parseDraft(file.content);
	const kind: string = string(draft?.kind);
	const human: boolean = kind === "human";
	const agent: boolean = kind === "agent";
	const command: boolean = kind === "command";
	const accountCommand: boolean = command && !!draft?.account;
	const builtin: boolean =
		!creation && accountCommand && draft?.name === "open-pr" && !draft.script;
	const remote: boolean = accountCommand && !builtin;
	const settings = useData(
		() => call("getSettings"),
		[],
		(event) =>
			event.type === "configuration.changed" && event.kind === "settings",
	);
	const filesAccess: FilesAccess =
		FilesAccess.safeParse(draft?.filesAccess).data ?? "read";
	const writeFiles: boolean = command && filesAccess === "write";
	const accountLocked: boolean =
		command &&
		settings.data?.value.protectedMode === true &&
		filesAccess !== "none";
	const [approvalOpen, setApprovalOpen] = useState(false);
	const [approvedHash, setApprovedHash] = useState<string>();
	const approval = file.chatApproval;
	const approve = useAction(async () => {
		if (!approval) return;
		await call("approveChatNode", {
			params: { path },
			body: { hash: approval.hash },
		});
		setApprovedHash(approval.hash);
		setApprovalOpen(false);
	});
	const nodeParams = object(draft?.params);
	const parameters = object(nodeParams.properties);
	const checkNames = object(parameters.checks);
	const tracker = object(draft?.tracker);
	const trackerAccess: string = string(tracker.access) || "none";
	const accounts = useData(
		() =>
			(command && !builtin) || (agent && trackerAccess !== "none")
				? call("getAccounts")
				: Promise.resolve(null),
		[command, builtin, agent, trackerAccess],
		(event) =>
			event.type === "configuration.changed" && event.kind === "accounts",
	);
	const jira = useData(
		() =>
			agent && trackerAccess !== "none"
				? call("getActiveJira")
				: Promise.resolve(null),
		[agent, trackerAccess],
	);
	const options: { value: string; label: string }[] = [
		...(command ? [{ value: "@none", label: "None" }] : []),
		{ value: "project.account", label: "Project account" },
	];
	for (const account of accounts.data?.value.accounts ?? []) {
		if (
			account.kind === "forge" &&
			accountEnabled(account) &&
			(command || account.forge === "github" || account.forge === "gitlab")
		) {
			options.push({ value: account.id, label: accountLabel(account) });
		}
		if (
			agent &&
			account.kind === "service" &&
			accountEnabled(account) &&
			(account.tool === "atlassian" || account.tool === "linear")
		) {
			options.push({ value: account.id, label: accountLabel(account) });
		}
	}
	if (agent && jira.data)
		options.push(
			{ value: "active-jira", label: activeJiraAccountLabel(jira.data.site) },
			{
				value: jira.data.account.id,
				label: accountLabel({ ...jira.data.account, site: jira.data.site }),
			},
		);
	const selectedAccount: string = string(
		agent ? tracker.account : draft?.account,
	);
	if (
		selectedAccount &&
		!options.some(({ value }) => value === selectedAccount)
	)
		options.push({ value: selectedAccount, label: "Account unavailable" });
	const iface: HumanInterface | undefined = HumanInterface.safeParse(
		draft?.interface,
	).data;
	const outcomes: string[] = Array.isArray(draft?.outcomes)
		? draft.outcomes.map(string)
		: [];
	const wait: Record<string, unknown> = object(draft?.wait);
	const waiting: boolean = draft?.wait !== undefined;
	const editableOutcomes: string[] = waiting
		? outcomes.filter(
				(outcome) => outcome !== "pending" && outcome !== "timeout",
			)
		: outcomes;
	const minimum: number =
		minimumWaitIntervalSec[kind === "agent" ? "agent" : "command"];
	const commandRules: unknown[] = Array.isArray(draft?.outcomeRules)
		? draft.outcomeRules
		: [];
	const pendingRules: unknown[] = commandRules.filter(
		(rule) => object(rule).outcome === "pending",
	);
	const pendingExitCode: unknown = object(pendingRules[0]).exitCode;
	const tags: string[] = Array.isArray(draft?.tags)
		? draft.tags.map(string)
		: [];
	const descriptiveTags: string[] = tags.filter((tag) => !isNodeKindTag(tag));
	const definitionPath: string = creation ? creation.path(file.content) : path;
	const reference: string = string(draft?.prompt);
	const validSidecar: string =
		kind === "agent" && /^[\w.-]+\.md$/.test(reference) ? reference : "";
	useEffect(() => {
		if (!sidecarDirty) setSidecarName(validSidecar);
	}, [validSidecar, sidecarDirty]);
	const sidecarPath: string =
		definitionPath && sidecarName
			? definitionPath.slice(0, definitionPath.lastIndexOf("/") + 1) +
				sidecarName
			: "";
	const needsContext: boolean = newTemplate && kind === "agent";
	const saveSidecar: boolean =
		sidecarDirty || (needsContext && sidecarStatus?.missing === true);
	const saveDefinition: boolean =
		file.dirty && (!sidecarDirty || sidecarName === validSidecar);
	const save = useAction(async () => {
		if (saveSidecar && !(await sidecar.current?.commit())) return;
		if (saveDefinition) await file.commit();
	});
	const editable: boolean = file.editable && !save.busy && !builtin;
	const canSave: boolean =
		editable &&
		(saveDefinition || sidecarDirty) &&
		(!saveDefinition || file.canCommit) &&
		(!needsContext ||
			(sidecarStatus?.path === sidecarPath && sidecarStatus.ready)) &&
		(!saveSidecar || sidecarStatus?.canCommit === true);
	const parsedNode = Node.safeParse(draft);
	const testNode: Node | null = parsedNode.success ? parsedNode.data : null;
	const testSidecars: Record<string, string> =
		sidecarStatus?.path === sidecarPath && sidecarName
			? { [sidecarName]: sidecarStatus.content }
			: {};
	const testNeedsSidecar: boolean = testNode?.kind === "agent";
	const testSidecarReady: boolean =
		!testNeedsSidecar ||
		(sidecarStatus?.path === sidecarPath &&
			sidecarStatus.ready &&
			sidecarStatus.content.trim() !== "");
	const write = (next: Record<string, unknown>): void => {
		const original: Record<string, unknown> | null =
			file.original === undefined ? null : parseDraft(file.original);
		if (
			file.original !== undefined &&
			original &&
			sameJson(original, JSON.parse(JSON.stringify(next)))
		) {
			file.update(file.original);
			return;
		}
		file.update(updateJsonContent(file.content, next));
	};
	const update = (key: string, value: unknown): void =>
		write({
			...draft,
			...(descriptiveTags.length !== tags.length
				? { tags: descriptiveTags }
				: {}),
			[key]: value,
		});
	const updateFields = (fields: Record<string, unknown>): void =>
		write({
			...draft,
			...(descriptiveTags.length !== tags.length
				? { tags: descriptiveTags }
				: {}),
			...fields,
		});
	const typedOutputs: Record<string, ArtifactType> = Object.fromEntries(
		Object.entries(object(draft?.outputs)).flatMap(([outcome, type]) => {
			const parsed = ArtifactType.safeParse(type);
			return parsed.success ? [[outcome, parsed.data]] : [];
		}),
	);
	const typedRules: Record<string, Record<string, string>> = Object.fromEntries(
		Object.entries(object(draft?.outputRules)).map(([outcome, rule]) => [
			outcome,
			object(rule) as Record<string, string>,
		]),
	);
	const nodeErrors: ValidationError[] = file.errors ?? [];
	const shownErrors = new Set<ValidationError>();
	const errorList = (
		predicate: (error: ValidationError) => boolean,
	): ValidationError[] => nodeErrors.filter(predicate);
	const exactErrors = (...paths: string[]): ValidationError[] =>
		errorList((error) => paths.includes(error.path));
	const prefixErrors = (key: string): ValidationError[] =>
		errorList(
			(error) => error.path === key || error.path.startsWith(key + "."),
		);
	const markShown = (list: ValidationError[]): ValidationError[] => {
		for (const error of list) shownErrors.add(error);
		return list;
	};
	const errorText = (list: ValidationError[]): string | undefined => {
		markShown(list);
		return list.length
			? [...new Set(list.map((error) => plainMessage(error.message)))].join(" ")
			: undefined;
	};
	const nameError = errorText(exactErrors("name", "title"));
	const kindError = errorText(exactErrors("kind"));
	const descriptionError = errorText(prefixErrors("description"));
	const tagsError = errorText(prefixErrors("tags"));
	const iconErrorList = prefixErrors("icon");
	markShown(iconErrorList);
	const interfaceError = human
		? errorText(prefixErrors("interface"))
		: undefined;
	const timeoutError =
		!human && kind && errorText(prefixErrors("timeoutSec"))
			? "Enter a number of minutes."
			: undefined;
	const changesFilesError = agent
		? errorText(prefixErrors("changesFiles"))
		: undefined;
	const filesAccessError = command
		? errorText(prefixErrors("filesAccess"))
		: undefined;
	const accountError = command ? errorText(exactErrors("account")) : undefined;
	const readOnlyError = remote
		? errorText(prefixErrors("readOnly"))
		: undefined;
	const sessionError = agent
		? errorText(prefixErrors("agentSession"))
		: undefined;
	const trackerError = agent
		? errorText(
				errorList(
					(error) =>
						error.path === "tracker" || error.path === "tracker.access",
				),
			)
		: undefined;
	const trackerAccountError =
		agent && trackerAccess !== "none"
			? errorText(exactErrors("tracker.account"))
			: undefined;
	const checksShown: boolean =
		command &&
		checkNames.type === "array" &&
		object(checkNames.items).type === "string";
	const checksError = checksShown
		? errorText(prefixErrors("params.properties.checks"))
		: undefined;
	const intervalError = waiting
		? errorText(prefixErrors("wait.intervalSec"))
		: undefined;
	const waitTimeoutError = waiting
		? errorText(prefixErrors("wait.timeoutSec"))
		: undefined;
	const inputsError = command ? errorText(prefixErrors("inputs")) : undefined;
	const optionalInputsError = command
		? errorText(prefixErrors("optionalInputs"))
		: undefined;
	const scriptError = command ? errorText(prefixErrors("script")) : undefined;
	const resultRows = editableOutcomes.map((outcome) => {
		const outcomeIndex: number = outcomes.indexOf(outcome);
		const failPaths: string[] = (
			Array.isArray(draft?.failOutcomes) ? draft.failOutcomes : []
		).flatMap((value, index) =>
			value === outcome ? [`failOutcomes.${index}`] : [],
		);
		const rulePaths: string[] = commandRules.flatMap((rule, index) =>
			object(rule).outcome === outcome ? [`outcomeRules.${index}.outcome`] : [],
		);
		const outputErrors: ValidationError[] = markShown(
			exactErrors(`outputs.${outcome}`, `outputRules.${outcome}`),
		);
		return {
			outcome,
			nameError: errorText(
				exactErrors(`outcomes.${outcomeIndex}`, ...failPaths, ...rulePaths),
			),
			outputError: errorText(
				outputErrors.filter(
					(error) => !error.message.startsWith("Invalid key in record"),
				),
			),
		};
	});
	const isWaitOutcomePath = (error: ValidationError): boolean => {
		const [key, index] = error.path.split(".");
		if (key === "outcomes")
			return (
				outcomes[Number(index)] === "timeout" ||
				outcomes[Number(index)] === "pending"
			);
		if (key === "outputs") return index === "timeout" || index === "pending";
		if (key === "failOutcomes") {
			const value: unknown = (
				Array.isArray(draft?.failOutcomes) ? draft.failOutcomes : []
			)[Number(index)];
			return value === "timeout" || value === "pending";
		}
		if (key === "outcomeRules")
			return object(commandRules[Number(index)]).outcome === "pending";
		return false;
	};
	const resultErrors: ValidationError[] = errorList((error) =>
		[
			"outcomes",
			"outputs",
			"outputRules",
			"outcomeRules",
			"failOutcomes",
		].includes(error.path.split(".")[0] ?? ""),
	);
	const canWait: boolean = kind === "agent" || kind === "command";
	const waitResultErrors: ValidationError[] =
		canWait && waiting
			? markShown(
					resultErrors.filter(
						(error) => isWaitOutcomePath(error) && !shownErrors.has(error),
					),
				)
			: [];
	const resultsGroupErrors: ValidationError[] = kind
		? markShown(resultErrors.filter((error) => !shownErrors.has(error)))
		: [];
	const runGroupErrors: ValidationError[] = canWait
		? markShown(
				errorList((error) => {
					if (shownErrors.has(error)) return false;
					const key: string = error.path.split(".")[0] ?? "";
					return [
						"agent",
						"retry",
						"scratchPaths",
						"params",
						"changesFiles",
						"filesAccess",
						"readOnly",
					].includes(key);
				}),
			)
		: [];
	const waitGroupErrors: ValidationError[] = canWait
		? waitResultErrors.concat(
				markShown(
					errorList((error) => {
						if (shownErrors.has(error)) return false;
						return error.path === "wait" || error.path.startsWith("wait.");
					}),
				),
			)
		: [];
	const leftoverErrors: ValidationError[] = nodeErrors.filter(
		(error) => !shownErrors.has(error),
	);
	const help = (label: string, text: ReactNode): ReactNode => (
		<FieldHelp title={label}>{text}</FieldHelp>
	);
	const changeOutcome = (from: string, to: string): void => {
		const nextOutputs = renameKey(typedOutputs, from, to);
		const nextRules = renameKey(typedRules, from, to);
		updateFields({
			outcomes: outcomes.map((outcome) => (outcome === from ? to : outcome)),
			...(Object.keys(typedOutputs).length
				? { outputs: Object.keys(nextOutputs).length ? nextOutputs : undefined }
				: {}),
			...(command && Object.keys(typedRules).length
				? { outputRules: Object.keys(nextRules).length ? nextRules : undefined }
				: {}),
			...(command && Array.isArray(draft?.outcomeRules)
				? {
						outcomeRules: commandRules.map((rule) =>
							object(rule).outcome === from
								? { ...object(rule), outcome: to }
								: rule,
						),
					}
				: {}),
			...(Array.isArray(draft?.failOutcomes)
				? {
						failOutcomes: draft.failOutcomes.map((outcome) =>
							outcome === from ? to : outcome,
						),
					}
				: {}),
		});
	};
	const addOutcome = (): void => {
		const base: string = human ? "choice" : "result";
		updateFields({ outcomes: [...outcomes, uniqueResultName(outcomes, base)] });
	};
	const removeOutcome = (outcome: string): void => {
		const remaining: string[] = outcomes.filter((value) => value !== outcome);
		const remainingVisible: string[] = editableOutcomes.filter(
			(value) => value !== outcome,
		);
		const nextOutputs = omitKey(typedOutputs, outcome);
		const nextRules = commandRules.filter(
			(rule) => object(rule).outcome !== outcome,
		);
		const nextOutputRules = omitKey(typedRules, outcome);
		updateFields({
			outcomes: remaining,
			...(Object.keys(typedOutputs).length
				? { outputs: Object.keys(nextOutputs).length ? nextOutputs : undefined }
				: {}),
			...(command
				? {
						outcomeRules: nextRules.length
							? nextRules
							: [
									{
										exitCode: "other",
										outcome: remainingVisible[0] ?? remaining[0],
									},
								],
						...(Object.keys(typedRules).length
							? {
									outputRules: Object.keys(nextOutputRules).length
										? nextOutputRules
										: undefined,
								}
							: {}),
					}
				: {}),
			...(Array.isArray(draft?.failOutcomes)
				? {
						failOutcomes: draft.failOutcomes.filter(
							(value) => value !== outcome,
						),
					}
				: {}),
		});
	};
	const setType = (outcome: string, type: ArtifactType | undefined): void => {
		const nextOutputs = { ...typedOutputs };
		const nextRules = { ...typedRules };
		if (type) nextOutputs[outcome] = type;
		else delete nextOutputs[outcome];
		if (command) {
			if (!type) delete nextRules[outcome];
			else if (!nextRules[outcome])
				nextRules[outcome] =
					type === "sha" ? { stdoutLastLine: "sha" } : { file: "" };
		}
		updateFields({
			outputs: Object.keys(nextOutputs).length ? nextOutputs : undefined,
			...(command
				? { outputRules: Object.keys(nextRules).length ? nextRules : undefined }
				: {}),
		});
	};
	const setRule = (outcome: string, rule: Record<string, string>): void =>
		updateFields({ outputRules: { ...typedRules, [outcome]: rule } });
	const setNote = (outcome: string, checked: boolean): void =>
		setType(
			outcome,
			checked
				? iface === "code-review" && outcome === "changes_requested"
					? "code_review"
					: "feedback"
				: undefined,
		);
	const toggleWait = (checked: boolean): void => {
		updateFields({
			wait: checked ? { intervalSec: minimum, timeoutSec: 1800 } : undefined,
			...(!checked &&
			command &&
			!outcomes.includes("pending") &&
			pendingRules.length
				? {
						outcomeRules: commandRules.filter(
							(rule) => object(rule).outcome !== "pending",
						),
					}
				: {}),
			...(!checked &&
			!outcomes.includes("timeout") &&
			Array.isArray(draft?.failOutcomes)
				? {
						failOutcomes: draft.failOutcomes.filter(
							(outcome) => outcome !== "timeout",
						),
					}
				: {}),
		});
	};
	const scriptEditor = (): ReactNode => (
		<FieldFrame label="Script" error={scriptError}>
			<div role="group" aria-label="Script">
				<Editor
					content={string(draft?.script)}
					disabled={!editable}
					change={(value) => update("script", value)}
					isMarkdown={false}
				/>
			</div>
		</FieldFrame>
	);
	const resultTitle: string =
		human && iface === "decision" ? "Choices" : "Results";
	const resultsHelp: ReactNode = human ? (
		iface === "decision" ? (
			<>
				Each choice is a button in Notifications and a result you can connect in
				the recipe. For example, yes can continue to the next node and no can go
				to End. Turn on Allow a note where the person may write a note with the
				answer.
			</>
		) : (
			<>
				Reviews use approved, changes_requested and rejected. Connect each
				result to the next node or End. Turn on Allow a note where the person
				may write a note; a code review can also send comments on individual
				lines.
			</>
		)
	) : (
		<>
			A result is one way this node can end, such as success or needs_fix. In
			the recipe, each result can lead to a different next node. The command or
			agent must end with one of these names.
		</>
	);
	const outputHelp: ReactNode = (
		<>
			What the next nodes receive when this node ends with this result, such as
			a spec or a code analysis. Choose None if they need nothing. A node
			receives it only if it reads this node in the recipe.{typesHelp}
		</>
	);
	const resultLabel: string =
		human && iface === "decision" ? "Choice" : "Result";
	const resultProblems: string[] = [
		...new Set([
			...resultRows.flatMap(({ outcome, nameError, outputError }) => [
				...(nameError
					? [`${resultLabel} “${outcome || "(empty)"}”: ${nameError}`]
					: []),
				...(outputError
					? [`${resultLabel} “${outcome}”, output: ${outputError}`]
					: []),
			]),
			...resultsGroupErrors.map((error) => plainMessage(error.message)),
		]),
	];
	const kindLabel: string =
		nodeKinds.find((option) => option.value === kind)?.label ?? kind;
	const title: string = definitionTitle(
		string(draft?.name) ||
			path
				.split("/")
				.at(-1)
				?.replace(/\.json$/, "") ||
			"",
		draft?.title,
	);
	return (
		<Page
			title={creation ? "New Node" : title || "Node editor"}
			width={pageWidth}
			back={
				newTemplate || path.startsWith("templates/")
					? { to: "/templates", label: "Back to templates" }
					: undefined
			}
			actions={
				<>
					{!creation && !builtin && path.startsWith("templates/nodes/") && (
						<DeleteTemplateButton
							path={path}
							sha256={file.sha256}
							title={title}
							disabled={!editable || file.dirty || sidecarDirty}
						/>
					)}
					{!builtin && (
						<Button
							variant={tab === "test" ? "secondary" : "primary"}
							loading={save.busy}
							disabled={!canSave}
							onClick={() => void save.run()}
						>
							Save
						</Button>
					)}
				</>
			}
		>
			{file.feedback}
			{remote &&
				approval &&
				!approval.approved &&
				approvedHash !== approval.hash && (
					<Alert
						tone="warning"
						title="To approve"
						actions={
							<Button
								disabled={file.dirty || !editable}
								onClick={() => {
									approve.clear();
									setApprovalOpen(true);
								}}
							>
								Approve
							</Button>
						}
					>
						This node needs your approval before the Project Manager can run it
						from chat.
					</Alert>
				)}
			{approval && (
				<Dialog
					open={approvalOpen}
					onOpenChange={setApprovalOpen}
					title="Approve script for chat?"
					footer={
						<>
							<Button
								disabled={approve.busy}
								onClick={() => setApprovalOpen(false)}
							>
								Cancel
							</Button>
							<Button
								variant="primary"
								loading={approve.busy}
								disabled={file.dirty || !editable}
								onClick={() => void approve.run()}
							>
								Approve script
							</Button>
						</>
					}
				>
					<Stack>
						<Text>
							The Project Manager can run this script with the node’s account.
							Review the code before approving it.
						</Text>
						<Editor
							content={string(draft?.script)}
							disabled
							change={() => undefined}
							isMarkdown={false}
						/>
						{Object.entries(approval.checks).map(([name, body]) => (
							<FieldGroup key={name} label="Saved check">
								<CodeBlock>{body}</CodeBlock>
							</FieldGroup>
						))}
						{Array.isArray(draft?.probe) && (
							<FieldGroup label="Repeat check">
								<CodeBlock>{JSON.stringify(draft.probe)}</CodeBlock>
							</FieldGroup>
						)}
						{Array.isArray(draft?.mergedCheck) && (
							<FieldGroup label="Merge check">
								<CodeBlock>{JSON.stringify(draft.mergedCheck)}</CodeBlock>
							</FieldGroup>
						)}
						<ErrorText error={approve.error} />
					</Stack>
				</Dialog>
			)}
			{file.ready && (
				<Tabs
					value={tab}
					onValueChange={(value) => setTab(value === "test" ? "test" : "edit")}
					keepMounted
					tabs={[
						{
							value: "edit",
							label: "Edit",
							content: (
								<>
									{builtin && (
										<Card padded>
											<Text>
												Opens or updates a pull request on GitHub or a merge
												request on GitLab. On private Git and CodeCommit, it
												verifies the pushed branch.
											</Text>
											<Text>
												Connect a repository and select a Git hosting account in
												Project Settings, then add a delivery recipe in Recipes.
											</Text>
											<Inline>
												<Link to="/settings?section=accounts">
													Git hosting settings
												</Link>
												<Link to="/projects">Projects</Link>
											</Inline>
										</Card>
									)}
									{!builtin && (
										<Card padded>
											{draft ? (
												<Stack disabled={!editable}>
													<TextField
														label="Name"
														required
														value={
															typeof draft.title === "string"
																? draft.title
																: templateTitle(string(draft.name))
														}
														disabled={!!creation && sidecarDirty}
														error={nameError}
														labelAction={help(
															"Name",
															"Shown on the node card, in recipes and in jobs.",
														)}
														onValueChange={(title) =>
															creation
																? updateFields({
																		title,
																		name: title.trim()
																			? uniqueName(title, takenNames, "node")
																			: "",
																	})
																: update("title", title)
														}
													/>
													{creation ? (
														<>
															<Select
																label="Kind"
																error={kindError}
																labelAction={help(
																	"Kind",
																	"Agent gives a task to an AI model. Command runs a program or script. Human pauses the job for a person to respond.",
																)}
																options={nodeKinds}
																value={kind || null}
																disabled={sidecarDirty}
																onValueChange={(value) => {
																	const next: Node["kind"] | undefined =
																		nodeKinds.find(
																			(option) => option.value === value,
																		)?.value;
																	if (!next) return;
																	const {
																		name,
																		title,
																		description,
																		icon,
																		params,
																	} = draft;
																	write({
																		name,
																		title,
																		description,
																		icon,
																		tags: descriptiveTags,
																		params,
																		kind: next,
																		...initialNodeFields[next],
																		...(next === "agent"
																			? { prompt: newContextFile }
																			: {}),
																	});
																}}
															/>
														</>
													) : (
														<ReadOnlyField
															label="Kind"
															description="Chosen when the node was created."
															error={kindError}
														>
															{kindLabel}
														</ReadOnlyField>
													)}
													{human && (
														<Select
															label="Interface"
															options={interfaceOptions}
															value={iface ?? null}
															error={interfaceError}
															description={
																iface
																	? humanInterfaces[iface].description
																	: undefined
															}
															labelAction={help(
																"Interface",
																"Choose what the person uses to respond. Decision asks a question in Notifications. Code review shows the job's code changes. Report review shows what the nodes it reads produced.",
															)}
															onValueChange={(value) => {
																const next = HumanInterface.safeParse(value);
																if (next.success)
																	updateFields(humanFields[next.data]);
															}}
														/>
													)}
													<TextArea
														label="Description"
														value={string(draft.description)}
														error={descriptionError}
														onValueChange={(value) =>
															update("description", value)
														}
													/>
													<TextField
														label="Tags (comma separated)"
														value={(file.dirty ? tags : descriptiveTags).join(
															",",
														)}
														error={tagsError}
														labelAction={help(
															"Tags (comma separated)",
															"Add terms people can search for, such as lint or deployment. The kind is already searchable.",
														)}
														onValueChange={(value) =>
															update(
																"tags",
																value === "" ? undefined : value.split(","),
															)
														}
													/>
													<DefinitionIconField
														icons={icons.data}
														type="node"
														name={string(draft.name)}
														value={string(draft.icon)}
														disabled={!editable}
														onChange={(value) => update("icon", value)}
													/>
													<DefinitionErrors
														errors={iconErrorList}
														showPath={false}
													/>

													{(agent || command) && (
														<>
															<NumberField
																label="Timeout"
																unit="min"
																fullWidth
																min={1}
																error={timeoutError}
																description="Stops the node if it runs longer than this."
																value={
																	typeof draft.timeoutSec === "number"
																		? draft.timeoutSec / 60
																		: null
																}
																onValueChange={(value) =>
																	update(
																		"timeoutSec",
																		value === null ? undefined : value * 60,
																	)
																}
															/>
															{agent && (
																<FieldFrame error={changesFilesError}>
																	<Switch
																		label="Can edit files"
																		checked={draft.changesFiles === true}
																		disabled={!editable}
																		detail="Allow this node to edit the job's files. PE/CORE records those edits as a diff for the nodes that read it. If this is off, edits fail the step."
																		onCheckedChange={(checked) =>
																			update("changesFiles", checked)
																		}
																	/>
																</FieldFrame>
															)}
															{command && (
																<FieldGroup label="Access">
																	<RowList label="Access">
																		<Stack>
																			<FieldFrame
																				label="Files Access"
																				labelAction={help(
																					"Files Access",
																					"Choose what this command sees of the job's files. None runs in an empty folder. Read runs on the job's files without changing them. Write may change them and passes a diff to later nodes.",
																				)}
																				description={
																					filesAccessHelp[filesAccess]
																				}
																				error={filesAccessError}
																				disabled={!editable}
																			>
																				<Segmented
																					label="Files Access"
																					value={filesAccess}
																					disabled={!editable}
																					options={[
																						{ value: "none", label: "None" },
																						{ value: "read", label: "Read" },
																						{ value: "write", label: "Write" },
																					]}
																					onValueChange={(value) => {
																						const next =
																							FilesAccess.safeParse(value);
																						if (next.success)
																							update("filesAccess", next.data);
																					}}
																				/>
																			</FieldFrame>
																			<Select
																				label="Account Access"
																				value={string(draft.account) || "@none"}
																				options={options}
																				error={accountError}
																				disabled={!editable || accountLocked}
																				description={
																					accountLocked
																						? commandFilesAccessNote
																						: "An account runs this command with its credentials and login."
																				}
																				onValueChange={(value) => {
																					if (value && value !== "@none")
																						updateFields({
																							account: value,
																							...(accountCommand ||
																							(draft?.name === "open-pr" &&
																								!draft.script) ||
																							writeFiles
																								? {}
																								: { readOnly: true }),
																						});
																					else
																						updateFields({
																							account: undefined,
																							readOnly: undefined,
																							probe: undefined,
																							probeRules: undefined,
																							mergedCheck: undefined,
																							mergedCheckRules: undefined,
																						});
																				}}
																			/>
																			{remote && (
																				<FieldFrame error={readOnlyError}>
																					<Switch
																						label="Allow writes"
																						checked={
																							writeFiles ||
																							draft.readOnly !== true
																						}
																						disabled={
																							!editable ||
																							accountLocked ||
																							writeFiles
																						}
																						detail={
																							writeFiles
																								? "On: Files Access Write always asks before each chat run."
																								: "Off: the node only reads, and chats run it without asking. On: chats ask you before each run."
																						}
																						onCheckedChange={(checked) =>
																							update(
																								"readOnly",
																								checked ? undefined : true,
																							)
																						}
																					/>
																				</FieldFrame>
																			)}
																		</Stack>
																	</RowList>
																</FieldGroup>
															)}
															{agent && (
																<>
																	<AgentSessionField
																		value={
																			AgentSession.safeParse(draft.agentSession)
																				.data ?? "job"
																		}
																		disabled={!editable}
																		error={sessionError}
																		onChange={(value) =>
																			update("agentSession", value)
																		}
																	/>
																	<FieldGroup label="Tracker">
																		<RowList label="Tracker">
																			<Stack>
																				<FieldFrame
																					label="Access"
																					error={trackerError}
																				>
																					<Segmented
																						wide
																						label="Tracker access"
																						value={trackerAccess}
																						disabled={!editable}
																						options={[
																							{ value: "none", label: "None" },
																							{ value: "read", label: "Read" },
																							{
																								value: "read-write",
																								label: "Write",
																							},
																						]}
																						onValueChange={(access) =>
																							update(
																								"tracker",
																								access === "none"
																									? undefined
																									: {
																											access,
																											account:
																												tracker.account ??
																												"project.account",
																										},
																							)
																						}
																					/>
																				</FieldFrame>
																				{trackerAccess !== "none" && (
																					<Select
																						label="Tracker account"
																						value={selectedAccount || null}
																						options={options}
																						error={trackerAccountError}
																						onValueChange={(account) =>
																							update("tracker", {
																								access: trackerAccess,
																								account: account ?? "",
																							})
																						}
																					/>
																				)}
																			</Stack>
																		</RowList>
																	</FieldGroup>
																</>
															)}
															{checksShown && (
																<TextArea
																	key={file.sha256 ?? ""}
																	label="Checks"
																	description="Enter one check name per line. Leave empty to wait for all checks."
																	error={checksError}
																	defaultValue={
																		Array.isArray(checkNames.default)
																			? checkNames.default
																					.map(string)
																					.join("\n")
																			: ""
																	}
																	onValueChange={(names) =>
																		update("params", {
																			...nodeParams,
																			properties: {
																				...parameters,
																				checks: {
																					...checkNames,
																					default: names
																						.split("\n")
																						.map((value) => value.trim())
																						.filter(Boolean),
																				},
																			},
																		})
																	}
																/>
															)}
															<DefinitionErrors
																errors={runGroupErrors}
																showPath={false}
															/>
														</>
													)}

													{(agent || command) && (
														<FieldGroup
															label="Repeat"
															action={
																<FieldHelp title="Repeat">
																	When the node ends with pending, it runs again
																	after the interval in Every, until it ends
																	with another result or Stop after passes.
																</FieldHelp>
															}
														>
															<RowList label="Repeat">
																<Stack>
																	<Switch
																		label="Repeat while pending"
																		detail="Runs the node again while it ends with pending, for example while it waits for CI, a deploy or another service."
																		checked={waiting}
																		disabled={!editable}
																		onCheckedChange={toggleWait}
																	/>
																	{waiting && (
																		<>
																			<Columns>
																				<NumberField
																					label="Every"
																					unit="sec"
																					fullWidth
																					min={minimum}
																					error={intervalError}
																					description={`At least ${minimum} seconds.${agent ? " Each run of an agent costs tokens." : ""}`}
																					value={
																						typeof wait.intervalSec === "number"
																							? wait.intervalSec
																							: null
																					}
																					onValueChange={(value) =>
																						update("wait", {
																							...wait,
																							intervalSec: value ?? undefined,
																						})
																					}
																				/>
																				<NumberField
																					label="Stop after"
																					unit="min"
																					fullWidth
																					min={1}
																					error={waitTimeoutError}
																					description="Counted from the first repeat."
																					value={
																						typeof wait.timeoutSec === "number"
																							? wait.timeoutSec / 60
																							: null
																					}
																					onValueChange={(value) =>
																						update("wait", {
																							...wait,
																							timeoutSec:
																								value === null
																									? undefined
																									: value * 60,
																						})
																					}
																				/>
																			</Columns>
																			{command &&
																				(pendingRules.length === 0 ||
																					(pendingRules.length === 1 &&
																						typeof pendingExitCode ===
																							"number")) && (
																					<NumberField
																						label="Pending exit code"
																						fullWidth
																						min={1}
																						max={255}
																						placeholder="e.g. 75"
																						labelAction={
																							<Text tone="muted" size="sm">
																								1-255
																							</Text>
																						}
																						description="The command returns this exit code to schedule another check."
																						value={
																							typeof pendingExitCode ===
																							"number"
																								? pendingExitCode
																								: null
																						}
																						onValueChange={(value) =>
																							update("outcomeRules", [
																								...(value === null
																									? []
																									: [
																											{
																												exitCode: value,
																												outcome: "pending",
																											},
																										]),
																								...commandRules.filter(
																									(rule) =>
																										rule !== pendingRules[0],
																								),
																							])
																						}
																					/>
																				)}
																			<DefinitionErrors
																				errors={waitGroupErrors}
																				showPath={false}
																			/>
																		</>
																	)}
																</Stack>
															</RowList>
														</FieldGroup>
													)}

													{command && (
														<Inputs
															inputs={draft.inputs}
															optional={draft.optionalInputs}
															inputsError={inputsError}
															optionalInputsError={optionalInputsError}
															disabled={!editable}
															onChange={(commandInputs, optionalInputs) =>
																updateFields({
																	inputs: commandInputs.length
																		? commandInputs
																		: undefined,
																	optionalInputs: optionalInputs.length
																		? optionalInputs
																		: undefined,
																})
															}
														/>
													)}

													{kind && (
														<FieldGroup
															label={resultTitle}
															action={
																<FieldHelp title={resultTitle}>
																	{resultsHelp}
																</FieldHelp>
															}
														>
															<Stack>
																<RowList
																	label={resultTitle}
																	action={
																		(!human || iface === "decision") && (
																			<Button
																				size="sm"
																				icon={<PlusIcon />}
																				disabled={!editable}
																				onClick={addOutcome}
																			>
																				{human ? "Add choice" : "Add result"}
																			</Button>
																		)
																	}
																>
																	{editableOutcomes.map((outcome, index) => {
																		const row = resultRows.find(
																			(entry) => entry.outcome === outcome,
																		);
																		const type: ArtifactType | undefined =
																			typedOutputs[outcome];
																		const rule: Record<string, string> =
																			typedRules[outcome] ?? {};
																		const ruleKind: string =
																			Object.keys(rule)[0] ?? "";
																		const nameLabel: string =
																			human && iface === "decision"
																				? "Choice"
																				: "Result";
																		return (
																			<Stack key={index}>
																				<FieldRow
																					fields={human ? 1 : 2}
																					label={`${nameLabel} ${outcome}`}
																					action={
																						<Inline>
																							{human && (
																								<Switch
																									label="Allow a note"
																									checked={!!type}
																									disabled={!editable}
																									onCheckedChange={(checked) =>
																										setNote(outcome, checked)
																									}
																								/>
																							)}
																							{(!human ||
																								iface === "decision") && (
																								<IconButton
																									label={`Remove ${human ? "choice" : "result"} ${outcome}`}
																									icon={<TrashIcon />}
																									disabled={
																										!editable ||
																										editableOutcomes.length <= 1
																									}
																									onClick={() =>
																										removeOutcome(outcome)
																									}
																								/>
																							)}
																						</Inline>
																					}
																				>
																					{human && iface !== "decision" ? (
																						<ReadOnlyField
																							label="Result"
																							error={
																								row?.nameError ||
																								row?.outputError
																									? true
																									: undefined
																							}
																						>
																							{outcome}
																						</ReadOnlyField>
																					) : (
																						<TextField
																							label={nameLabel}
																							value={outcome}
																							disabled={!editable}
																							error={
																								row?.nameError
																									? true
																									: undefined
																							}
																							onValueChange={(value) =>
																								changeOutcome(
																									outcome,
																									resultName(value),
																								)
																							}
																						/>
																					)}
																					{!human && (
																						<Select
																							label="Output"
																							labelAction={
																								<FieldHelp title="Output">
																									{outputHelp}
																								</FieldHelp>
																							}
																							options={typeOptions}
																							value={type ?? ""}
																							disabled={!editable}
																							error={
																								row?.outputError
																									? true
																									: undefined
																							}
																							onValueChange={(value) =>
																								setType(
																									outcome,
																									NodeOutputType.safeParse(
																										value,
																									).data,
																								)
																							}
																						/>
																					)}
																				</FieldRow>
																				{!human && command && type && (
																					<Columns>
																						<Select
																							label="Read it from"
																							options={ruleKinds}
																							value={ruleKind || null}
																							disabled={!editable}
																							onValueChange={(value) =>
																								value &&
																								setRule(outcome, {
																									[value]: rule[ruleKind] ?? "",
																								})
																							}
																						/>
																						{ruleKind && (
																							<TextField
																								label={
																									ruleHints[ruleKind] ?? "Value"
																								}
																								mono
																								value={rule[ruleKind] ?? ""}
																								disabled={!editable}
																								onValueChange={(value) =>
																									setRule(outcome, {
																										[ruleKind]: value,
																									})
																								}
																							/>
																						)}
																					</Columns>
																				)}
																			</Stack>
																		);
																	})}
																</RowList>
																{resultProblems.length > 0 && (
																	<Alert tone="danger">
																		{resultProblems.map((problem) => (
																			<div key={problem}>{problem}</div>
																		))}
																	</Alert>
																)}
															</Stack>
														</FieldGroup>
													)}

													{command && scriptEditor()}
												</Stack>
											) : (
												<ErrorText error="Unable to read the node definition." />
											)}
											<DefinitionErrors
												errors={draft ? leftoverErrors : file.errors}
												showPath={false}
											/>
											{sidecarDirty && sidecarName !== validSidecar && (
												<Alert tone="warning">
													Save the open file before switching.
												</Alert>
											)}
											{sidecarPath && (
												<SidecarFile
													key={sidecarPath}
													ref={sidecar}
													path={sidecarPath}
													disabled={!editable}
													onStatus={setSidecarStatus}
												/>
											)}
										</Card>
									)}
								</>
							),
						},
						{
							value: "test",
							label: (
								<>
									Test{" "}
									{(testState === "running" || testState === "waiting") && (
										<Badge
											dot
											pulse={testState === "running"}
											tone={testState === "running" ? "accent" : "warning"}
										>
											{testState === "running" ? "Running" : "Waiting"}
										</Badge>
									)}
								</>
							),
							content: (
								<NodeTestPanel
									node={testNode}
									sidecars={testSidecars}
									sidecarReady={testSidecarReady}
									disabled={!file.editable}
									onStateChange={setTestState}
								/>
							),
						},
					]}
				/>
			)}
			{warn}
		</Page>
	);
}

export function NodeEditor({ newTemplate = false }: { newTemplate?: boolean }) {
	const path: string = useParams()["*"] ?? "";
	return (
		<NodeFile
			key={newTemplate ? "new-template" : path}
			path={path}
			newTemplate={newTemplate}
		/>
	);
}
