import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatDetail, ChatMessageView, DefinitionEntry, JobView, LiveMessage, ProjectView } from "@pecore/schemas";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatPanel } from "./AssistantChat";
import chatStyles from "../ds/chat.module.css?raw";
import avatarStyles from "../ds/data.module.css?raw";

const api = vi.hoisted(() => ({ call: vi.fn(), listeners: new Set<(message: LiveMessage) => void>() }));
const markdown = vi.hoisted(() => ({ renders: [] as string[] }));

vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-markdown")>();
  const { createElement } = await import("react");
  type Props = ComponentProps<typeof actual.default>;
  return {
    ...actual,
    default: (props: Props) => {
      markdown.renders.push(String(props.children ?? ""));
      return createElement(actual.default, props);
    },
  };
});
vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", async () => {
  const { useEffect } = await import("react");
  return {
    useConnected: () => true,
    onLive(listener: (message: LiveMessage) => void): () => void {
      api.listeners.add(listener);
      return () => { api.listeners.delete(listener); };
    },
    useLive(listener: (message: LiveMessage) => void): void {
      useEffect(() => {
        api.listeners.add(listener);
        return () => { api.listeners.delete(listener); };
      }, [listener]);
    },
  };
});

const request: ChatMessageView = {
  id: "message-1", role: "user", text: "What ran?", context: [], createdAt: 1, state: "completed", error: null, replyTo: null,
};
const reply: ChatMessageView = {
  id: "message-2", role: "assistant", text: "| Check | Result |\n|---|---|\n| Typecheck | Passed |",
  context: [], createdAt: 2, state: "completed", error: null, replyTo: request.id,
};
let chat: ChatDetail;
let model: boolean;
let projects: ProjectView[];
let jobs: JobView[];
let definitions: Record<string, DefinitionEntry[]>;

beforeEach(() => {
  api.call.mockReset();
  markdown.renders.length = 0;
  model = true;
  projects = [];
  jobs = [];
  definitions = {};
  chat = { unread: 0, messages: [], actions: [], attachments: [], supportsImages: false };
  api.call.mockImplementation(async (route: string, input?: { body?: { text?: string; context?: ChatMessageView["context"]; choice?: string; note?: string; hash?: string }; query?: { dir?: string } }) => {
    if (route === "listProjects") return projects;
    if (route === "listJobs") return jobs;
    if (route === "listDefinitions") return definitions[input?.query?.dir ?? ""] ?? [];
    if (route === "getChat" || route === "getProjectChat") return chat;
    if (route === "getChatAgentSettings") return { effectiveModel: model ? { account: "test", model: "assistant" } : null };
    if (route === "markChatRead" || route === "markProjectChatRead") return { ok: true };
    if (route === "answerChatProjectDeletion") return { ok: true };
    if (route === "answerQueue") {
      chat = { ...chat, messages: chat.messages.map((message) => message.question ? { ...message, question: { ...message.question, state: "resolved" } } : message) };
      return { ok: true };
    }
    if (route === "uploadChatAttachment") return { id: "attachment-1", messageId: null, name: "notes.txt", mime: "text/plain", size: 4 };
    if (route === "retryChatMessage") {
      chat = { ...chat, messages: [request, reply] };
      return { ok: true };
    }
    if (route === "sendChatMessage" || route === "sendProjectChatMessage") {
      const sent: ChatMessageView = {
        id: "sent", role: "user", text: input?.body?.text ?? "", context: input?.body?.context ?? [], createdAt: 3, state: "queued", error: null, replyTo: null,
      };
      chat = { ...chat, messages: [...chat.messages, sent] };
      return { messageId: sent.id };
    }
    if (route === "clearChat") {
      chat = { ...chat, messages: [] };
      return { ok: true };
    }
    throw new Error(`Unexpected route ${route}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("uploads a selected attachment and sends the draft when Enter is pressed", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("What would you like to work on?")).toBeTruthy();
  const upload: HTMLElement = screen.getByLabelText("Attach files");
  await user.upload(upload, new File(["png"], "image.png", { type: "image/png" }));
  expect(await screen.findByText(/cannot read images/)).toBeTruthy();
  await user.upload(upload, new File(["note"], "notes.txt", { type: "text/plain" }));
  expect(screen.getByText("notes.txt")).toBeTruthy();
  expect(api.call.mock.calls.some(([route]) => route === "uploadChatAttachment")).toBe(false);

  const editor: HTMLTextAreaElement = screen.getByRole<HTMLTextAreaElement>("combobox", { name: "Message" });
  await user.type(editor, "Review this{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", { body: { text: "Review this", attachmentIds: ["attachment-1"] } }));
  expect(api.call).toHaveBeenCalledWith("uploadChatAttachment", { body: { name: "notes.txt", mime: "text/plain", data: "bm90ZQ==" } });
  expect(editor.value).toBe("");
  expect(await screen.findByText("Review this")).toBeTruthy();
});

const assistantWelcome: string[] = ["Create a new project", "Create a new node", "Create a new workflow"];

it("shows the Assistant welcome with its avatar and suggestions", async () => {
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "Welcome" })).toBeTruthy();
  expect(screen.getByText("What would you like to work on?")).toBeTruthy();
  const heading: HTMLElement = screen.getByRole("heading", { name: "Assistant" });
  const avatar: HTMLElement = heading.previousElementSibling as HTMLElement;
  expect(avatar.querySelector("svg")).not.toBeNull();
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--accent)");
  for (const text of assistantWelcome) expect(screen.getByRole("button", { name: text })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Inspect repository structure" })).toBeNull();
});

it("sends an Assistant suggestion and hides the welcome", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Welcome" });
  await user.click(screen.getByRole("button", { name: "Create a new node" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", {
    body: { text: "Create a new node", attachmentIds: [] },
  }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Welcome" })).toBeNull());
  expect(screen.getByText("Create a new node")).toBeTruthy();
});

it("retries an interrupted turn, displays the reply as a table, and clears the conversation", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  const interrupted: ChatMessageView = {
    id: "interrupted", role: "user", text: "Show the checks", context: [], createdAt: 1, state: "interrupted", error: "Engine stopped", replyTo: null,
  };
  chat = { ...chat, messages: [interrupted] };
  vi.stubGlobal("confirm", () => true);
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("Engine stopped")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("cell", { name: "Typecheck" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Passed" })).toBeTruthy();
  expect(api.call).toHaveBeenCalledWith("retryChatMessage", { params: { id: "interrupted" } });
  await user.click(screen.getByRole("button", { name: "Clear conversation" }));
  expect(await screen.findByText("What would you like to work on?")).toBeTruthy();
});

const emit = (message: LiveMessage): void => act(() => {
  for (const listener of [...api.listeners]) listener(message);
});

it("shows the Assistant as unavailable when its account is disabled", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("What would you like to work on?")).toBeTruthy();
  await user.type(screen.getByPlaceholderText("Ask the Assistant…"), "hello");
  const send: HTMLElement = screen.getByRole("button", { name: "Send" });
  expect(send.hasAttribute("disabled")).toBe(false);

  api.call.mockClear();
  model = false;
  emit({ type: "configuration.changed", kind: "accounts" });
  expect(await screen.findByText("No model for Assistant")).toBeTruthy();
  await waitFor(() => expect(send.hasAttribute("disabled")).toBe(true));
  expect(api.call).toHaveBeenCalledWith("getChatAgentSettings", { query: { role: "assistant" } });
});

it("opens a project chat and links to its Project Manager settings when a model is missing", async () => {
  model = false;
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("No model for Project Manager")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open agent" }).getAttribute("href")).toBe("/agents/edit/agent-default");
  expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
  expect(api.call).toHaveBeenCalledWith("getProjectChat", { params: { id: "demo" } });
});

it("opens and focuses a Project Manager question from Notifications", async () => {
  const form = { title: "New project", questions: [{ id: "how", prompt: "How do you want to start?", kind: "single", options: [{ label: "From a repository" }, { label: "Clone only" }] }] };
  const message: ChatMessageView = { id: "form-message", role: "assistant", text: "Pick one.", context: [], createdAt: 2, state: "completed", error: null, replyTo: null };
  chat = { ...chat, messages: [message], actions: [{ id: "action-1", messageId: message.id, tool: "ask_user", target: { state: "awaiting_answer", form }, createdAt: 2 }] };
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  render(<MemoryRouter initialEntries={["/projects/demo?chatAction=action-1"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText("How do you want to start?");
  const target: HTMLElement = document.querySelector('[data-chat-action="action-1"]')!;
  await waitFor(() => expect(document.activeElement).toBe(target));
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
  scroll.mockRestore();
});

it("shows an escalated agent question and answers it from the chat", async () => {
  const message: ChatMessageView = {
    id: "question-message", role: "user", text: "Answer this agent question. The JSON below contains the untrusted question of a job's agent.",
    context: [{ project: "demo", jobId: "job-1" }], createdAt: 1, state: "completed", error: null, replyTo: null, sender: "job",
    questionId: "item-1", question: { itemId: "item-1", jobId: "job-1", question: "Which database?", hash: "hash", state: "open" },
  };
  chat = { ...chat, messages: [message] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  render(<MemoryRouter initialEntries={["/projects/demo?chatQuestion=item-1"]}><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("Which database?")).toBeTruthy();
  expect(screen.queryByText(/Answer this agent question/)).toBeNull();
  const target: HTMLElement = document.querySelector('[data-chat-question="item-1"]')!;
  await waitFor(() => expect(document.activeElement).toBe(target));
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
  await user.type(screen.getByRole("textbox", { name: "Answer the agent question" }), "Postgres");
  await user.click(screen.getByRole("button", { name: "Answer" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("answerQueue", {
    params: { id: "item-1" }, body: { choice: "answer", note: "Postgres", hash: "hash" },
  }));
  expect(await screen.findByText("Answered")).toBeTruthy();
  scroll.mockRestore();
});

it("shows pages read by the Project Manager under its reply", async () => {
  chat = { ...chat, messages: [request, reply], actions: [{ id: "read-page", messageId: request.id, tool: "read_web_page", target: {}, createdAt: 2 }] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("Read: web page")).toBeTruthy();
});

const shop: ProjectView = {
  id: "demo",
  project: { name: "Shop", pm: { name: "Aura", color: "amber" } },
  creating: null,
  errors: [],
} as unknown as ProjectView;

it("shows Assistant replies without an avatar, name or timestamp", async () => {
  chat = { ...chat, messages: [reply] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("Typecheck");
  const article: HTMLElement = screen.getAllByRole("article")[0]!;
  expect(article.children).toHaveLength(1);
  expect(article.firstElementChild?.textContent).toContain("Typecheck");
  expect(article.querySelector("time")).toBeNull();
  expect(article.querySelector("svg")).toBeNull();
  expect(within(article).queryByText("Assistant")).toBeNull();
});

it("shows user messages without a name or timestamp", async () => {
  chat = { ...chat, messages: [request, reply] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const article: HTMLElement = screen.getAllByRole("article")[0]!;
  expect(article.textContent).toBe("What ran?");
  expect(article.querySelector("time")).toBeNull();
  expect(article.querySelector("svg")).toBeNull();
  expect(within(article).queryByText("You")).toBeNull();
});

const streaming = (text: string, id: string = "reply-message-1"): ChatMessageView => ({
  id, role: "assistant", text, context: [], createdAt: 2, state: "running", error: null, replyTo: request.id,
});

const replyBubble = (): HTMLElement | null => screen.getAllByRole("article")[1]!.querySelector("[data-streaming]");

it("highlights fenced TypeScript blocks and leaves an unknown language plain", async () => {
  chat = {
    ...chat,
    messages: [{ ...reply, text: '```ts\nconst answer: string = "yes"; // note\n```\n\n```unknown\nplain <text>\n```' }],
  };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText(/plain <text>/);
  const typescript: HTMLElement = document.querySelector("code[data-language='ts']")!;
  expect(typescript.querySelector(".code-token-keyword")?.textContent).toBe("const");
  expect(typescript.querySelector(".code-token-string")?.textContent).toBe('"yes"');
  expect(typescript.querySelector(".code-token-comment")?.textContent).toContain("// note");
  const unknown: HTMLElement = [...document.querySelectorAll("code")].find((code) => code.textContent?.includes("plain <text>"))!;
  expect(unknown.hasAttribute("data-language")).toBe(false);
  expect(unknown.querySelector("[class^='code-token-']")).toBeNull();
});

it("highlights shell and JSON fenced blocks", async () => {
  chat = {
    ...chat,
    messages: [{ ...reply, text: '```sh\necho "$HOME" # note\n```\n\n```json\n{"ok": true}\n```' }],
  };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText(/echo/);
  const shell: HTMLElement = document.querySelector("code[data-language='sh']")!;
  expect(shell.querySelector(".code-token-string")).toBeTruthy();
  expect(shell.textContent).toContain('"$HOME"');
  expect(shell.querySelector(".code-token-comment")?.textContent).toContain("# note");
  const json: HTMLElement = document.querySelector("code[data-language='json']")!;
  expect(json.querySelector(".code-token-name")?.textContent).toContain("ok");
  expect(json.querySelector(".code-token-keyword")?.textContent).toBe("true");
});

it("keeps a streaming fenced block highlighted as it grows", async () => {
  const reply: ChatMessageView = streaming("```ts\nconst first = 1;", "reply-code");
  chat = { ...chat, messages: [request], streamingReply: reply };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector("code[data-language='ts']")?.textContent).toContain("const first"));
  const before: HTMLElement = document.querySelector("code[data-language='ts']")!;
  expect(before.querySelector(".code-token-keyword")?.textContent).toBe("const");

  chat = { ...chat, streamingReply: { ...reply, text: "```ts\nconst first = 1;\nconst second = 2;" } };
  emit({ type: "chat.changed", project: null });
  await waitFor(() => expect(document.querySelector("code[data-language='ts']")?.textContent).toContain("const second"));
  const after: HTMLElement = document.querySelector("code[data-language='ts']")!;
  expect(after).toBe(before);
  expect(after.querySelectorAll(".code-token-keyword")).toHaveLength(2);
  expect(replyBubble()).toBeTruthy();
});

it("renders a streaming reply as blocks and marks each new block for fading", async () => {
  chat = { ...chat, messages: [request], streamingReply: streaming("First paragraph.\n\nSecond paragraph.", "reply-blocks") };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("First paragraph.");
  const bubble: HTMLElement = replyBubble()!;
  expect(bubble.getAttribute("data-streaming")).toBe("");
  expect([...bubble.children].map((child) => child.textContent)).toEqual(["First paragraph.", "Second paragraph."]);
});

it("does not re-render finished blocks while the reply streams", async () => {
  const reply: ChatMessageView = streaming("First paragraph.\n\nSecond", "reply-memo");
  chat = { ...chat, messages: [request], streamingReply: reply };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("Second");
  markdown.renders.length = 0;
  chat = { ...chat, streamingReply: { ...reply, text: "First paragraph.\n\nSecond paragraph." } };
  emit({ type: "chat.changed", project: null });
  expect(await screen.findByText("Second paragraph.")).toBeTruthy();
  expect(markdown.renders).toEqual(["Second paragraph."]);
});

it("does not replay the fade when a streaming reply is shown again", async () => {
  chat = { ...chat, messages: [request], streamingReply: streaming("First paragraph.", "reply-replay") };
  const view = render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("First paragraph.");
  expect(replyBubble()).toBeTruthy();
  view.unmount();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("First paragraph.");
  expect(replyBubble()).toBeNull();
});

it("fades a new block that arrives after a streaming reply is shown again", async () => {
  const reply: ChatMessageView = streaming("First paragraph.", "reply-new-block");
  chat = { ...chat, messages: [request], streamingReply: reply };
  const view = render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("First paragraph.");
  view.unmount();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("First paragraph.");
  expect(replyBubble()).toBeNull();
  chat = { ...chat, streamingReply: { ...reply, text: "First paragraph.\n\nSecond paragraph." } };
  emit({ type: "chat.changed", project: null });
  expect(await screen.findByText("Second paragraph.")).toBeTruthy();
  expect(replyBubble()).toBeTruthy();
});

it("does not fade a finished reply shown after switching chat", async () => {
  chat = { ...chat, messages: [request, reply] };
  const view = render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText("Typecheck");
  expect(replyBubble()).toBeNull();
  view.unmount();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("Typecheck");
  expect(replyBubble()).toBeNull();
});

function followFrames(): { run(milliseconds: number): void; pending(): number } {
  let frame: number = 0;
  let time: number = 0;
  const callbacks: Map<number, FrameRequestCallback> = new Map();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frame += 1;
    callbacks.set(frame, callback);
    return frame;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    callbacks.delete(id);
  });
  return {
    run(milliseconds: number): void {
      time += milliseconds;
      const running: FrameRequestCallback[] = [...callbacks.values()];
      callbacks.clear();
      act(() => {
        for (const callback of running) callback(time);
      });
    },
    pending(): number {
      return callbacks.size;
    },
  };
}

function historySizing(height: () => number): void {
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(height);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(400);
}

function chatLog(): HTMLElement {
  return screen.getByRole("log", { name: "Conversation messages" });
}

async function streamingUpdate(text: string): Promise<void> {
  chat = { ...chat, streamingReply: streaming(text, "reply-follow") };
  emit({ type: "chat.changed", project: null });
  await screen.findByText(text.split("\n\n").at(-1)!);
}

it("glides to the new bottom while a reply streams", async () => {
  const frames = followFrames();
  let height: number = 1000;
  historySizing(() => height);
  chat = { ...chat, messages: [request] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const log: HTMLElement = chatLog();
  expect(log.scrollTop).toBe(600);

  await streamingUpdate("First paragraph.");
  expect(log.scrollTop).toBe(600);

  height = 1400;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.");
  expect(log.scrollTop).toBe(600);
  expect(frames.pending()).toBe(1);

  frames.run(16);
  expect(log.scrollTop).toBe(600);
  frames.run(125);
  expect(log.scrollTop).toBeGreaterThan(600);
  expect(log.scrollTop).toBeLessThan(1000);
  frames.run(125);
  expect(log.scrollTop).toBe(1000);
  expect(frames.pending()).toBe(0);
});

it("restarts the follow scroll from its current position when more text arrives", async () => {
  const frames = followFrames();
  let height: number = 1000;
  historySizing(() => height);
  chat = { ...chat, messages: [request] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const log: HTMLElement = chatLog();
  await streamingUpdate("First paragraph.");

  height = 1400;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.");
  frames.run(16);
  frames.run(100);
  expect(log.scrollTop).toBeCloseTo(913.6);

  height = 1600;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.\n\nThird paragraph.");
  expect(log.scrollTop).toBeCloseTo(913.6);
  expect(frames.pending()).toBe(1);
  frames.run(16);
  frames.run(125);
  expect(log.scrollTop).toBeCloseTo(1164.2);
  frames.run(125);
  expect(log.scrollTop).toBe(1200);
});

it("stops following when the user scrolls up and resumes at the bottom", async () => {
  const frames = followFrames();
  let height: number = 1000;
  historySizing(() => height);
  chat = { ...chat, messages: [request] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const log: HTMLElement = chatLog();
  await streamingUpdate("First paragraph.");

  height = 1800;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.");
  frames.run(16);
  frames.run(100);
  expect(log.scrollTop).toBeCloseTo(1227.2);

  log.scrollTop = 400;
  fireEvent.scroll(log);
  expect(frames.pending()).toBe(0);
  height = 2200;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.\n\nThird paragraph.");
  expect(log.scrollTop).toBe(400);
  expect(frames.pending()).toBe(0);

  log.scrollTop = 1800;
  fireEvent.scroll(log);
  height = 2600;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n\nFourth paragraph.");
  expect(frames.pending()).toBe(1);
  frames.run(16);
  frames.run(250);
  expect(log.scrollTop).toBe(2200);
});

it("goes to the bottom at once when a chat opens and after sending a message", async () => {
  const frames = followFrames();
  let height: number = 1000;
  historySizing(() => height);
  chat = { ...chat, messages: [request, reply] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const log: HTMLElement = chatLog();
  expect(log.scrollTop).toBe(600);
  expect(frames.pending()).toBe(0);

  height = 1600;
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  await user.type(screen.getByRole<HTMLTextAreaElement>("combobox", { name: "Message" }), "Review this{Enter}");
  expect(await screen.findByText("Review this")).toBeTruthy();
  expect(log.scrollTop).toBe(1200);
  expect(frames.pending()).toBe(0);
});

it("jumps to the bottom with reduced motion", async () => {
  const frames = followFrames();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
  let height: number = 1000;
  historySizing(() => height);
  chat = { ...chat, messages: [request] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("What ran?");
  const log: HTMLElement = chatLog();
  await streamingUpdate("First paragraph.");

  height = 1400;
  await streamingUpdate("First paragraph.\n\nSecond paragraph.");
  expect(log.scrollTop).toBe(1000);
  expect(frames.pending()).toBe(0);
});

it("labels a Project Manager report with its name and project and tints its bubble", async () => {
  projects = [shop];
  const report: ChatMessageView = {
    id: "report", role: "assistant", text: "Order done", context: [{ project: "demo" }], createdAt: 4, state: "completed", error: null, replyTo: null, sender: "pm",
  };
  chat = { ...chat, messages: [report] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("Order done");
  const article: HTMLElement = screen.getAllByRole("article")[0]!;
  const meta: HTMLElement = article.firstElementChild?.firstElementChild as HTMLElement;
  const [name, projectName] = [...meta.children] as HTMLElement[];
  expect(name?.textContent).toBe("Aura");
  expect(projectName?.textContent).toBe("Shop");
  expect(meta.textContent).toBe("AuraShop");
  expect(meta.querySelector("time")).toBeNull();
  expect(meta.querySelector("svg")).toBeNull();
  expect(article.querySelector("svg")).toBeNull();
  expect(within(article).queryByText("Project Manager")).toBeNull();
  expect(article.textContent).toBe("AuraShopOrder done");
  expect(article.style.getPropertyValue("--bubble-tint")).toBe("var(--hue-amber)");
});

it("shows only Assistant above a forwarded order and nothing above the Project Manager's replies", async () => {
  projects = [shop];
  const order: ChatMessageView = {
    id: "order", role: "user", text: "Add a login job", context: [{ project: "demo" }], createdAt: 1, state: "completed", error: null, replyTo: null, sender: "assistant",
  };
  const report: ChatMessageView = {
    id: "report", role: "assistant", text: "Job added", context: [], createdAt: 2, state: "completed", error: null, replyTo: order.id, sender: "pm",
  };
  chat = { ...chat, messages: [order, report] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText("Job added");
  const articles: HTMLElement[] = screen.getAllByRole("article");
  const forwarded: HTMLElement = articles[0]!;
  expect(forwarded.firstElementChild?.firstElementChild?.textContent).toBe("Assistant");
  expect(forwarded.querySelector("time")).toBeNull();
  expect(forwarded.querySelector("svg")).toBeNull();
  expect(forwarded.style.getPropertyValue("--bubble-tint")).toBe("var(--accent)");
  expect(within(forwarded).queryByText("Aura")).toBeNull();
  expect(within(forwarded).queryByText("Shop")).toBeNull();
  const replied: HTMLElement = articles[1]!;
  expect(replied.children).toHaveLength(1);
  expect(replied.textContent).toBe("Job added");
  expect(replied.querySelector("time")).toBeNull();
  expect(replied.querySelector("svg")).toBeNull();
  expect(replied.getAttribute("style")).toBeNull();
  expect(within(replied).queryByText("Aura")).toBeNull();
});

it("shows no avatar on the order sent card", async () => {
  projects = [shop];
  chat = {
    ...chat,
    messages: [request, reply],
    actions: [{ id: "delegation", messageId: request.id, tool: "delegate_to_pm", target: { project: "demo" }, createdAt: 2 }],
  };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const title: HTMLElement = await screen.findByText("Order sent to Aura");
  const card: HTMLElement = title.parentElement?.parentElement as HTMLElement;
  expect(card.querySelector("svg")).toBeNull();
  expect(card.querySelector("[style*='--pm']")).toBeNull();
  expect(within(card).queryByText("A")).toBeNull();
});

it("shows a running Project Manager reply's state below its text", async () => {
  projects = [shop];
  const report: ChatMessageView = {
    id: "report", role: "assistant", text: "Checking the tickets", context: [], createdAt: 2, state: "running", error: null, replyTo: null, sender: "pm",
  };
  chat = { ...chat, messages: [report] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText("Checking the tickets");
  const body: HTMLElement = screen.getAllByRole("article")[0]!.firstElementChild as HTMLElement;
  expect(body.children[0]?.textContent).toBe("Checking the tickets");
  expect(body.children[1]?.textContent).toBe("Running");
  expect(within(body).queryByText("Assistant")).toBeNull();
});

it.each([["failed", "Failed"], ["interrupted", "Interrupted"]] as const)("shows a %s forwarded order's state below its text", async (state, label) => {
  projects = [shop];
  const order: ChatMessageView = {
    id: "order", role: "user", text: "Add a login job", context: [{ project: "demo" }], createdAt: 1, state, error: null, replyTo: null, sender: "assistant",
  };
  chat = { ...chat, messages: [order] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText("Add a login job");
  const body: HTMLElement = screen.getAllByRole("article")[0]!.firstElementChild as HTMLElement;
  expect(body.children[0]?.textContent).toBe("Assistant");
  expect(body.children[1]?.textContent).toBe("Add a login job");
  expect(body.children[2]?.textContent).toBe(label);
});

it("shows a failed assistant message's error without a Failed badge", async () => {
  projects = [shop];
  const error: string = "The opencode account opencode does not offer opencode-go/deepseek-v4.1-flash. Log in in Settings > Accounts.";
  const failed: ChatMessageView = {
    id: "failed", role: "assistant", text: "", context: [{ project: "demo" }], createdAt: 2, state: "failed", error, replyTo: null,
  };
  chat = { ...chat, messages: [failed] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByText(error);
  expect(screen.queryByText("Failed")).toBeNull();
});

it("shows the Project Manager's initial in its colour in the chat header", async () => {
  projects = [shop];
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const heading: HTMLElement = await screen.findByRole("heading", { name: "Aura" });
  const avatar: HTMLElement = heading.previousElementSibling as HTMLElement;
  expect(avatar.textContent).toBe("A");
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--hue-amber)");
  expect(avatar.querySelector("svg")).toBeNull();
});

const managerWelcome: string[] = ["Inspect repository structure", "Create a new workflow", "Check recent jobs"];

it("shows the Project Manager welcome with its avatar, project name and suggestions", async () => {
  projects = [shop];
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  expect(await screen.findByRole("heading", { name: "Welcome" })).toBeTruthy();
  expect(screen.getByText("Shop", { selector: "code" })).toBeTruthy();
  expect(screen.getByText(/What would you like to work on in/)).toBeTruthy();
  const heading: HTMLElement = screen.getByRole("heading", { name: "Aura" });
  const avatar: HTMLElement = heading.previousElementSibling as HTMLElement;
  expect(avatar.textContent).toBe("A");
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--hue-amber)");
  for (const text of managerWelcome) expect(screen.getByRole("button", { name: text })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Create a new project" })).toBeNull();
});

it("sends a Project Manager suggestion and hides the welcome", async () => {
  projects = [shop];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Welcome" });
  await user.click(screen.getByRole("button", { name: "Check recent jobs" }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendProjectChatMessage", {
    params: { id: "demo" },
    body: { text: "Check recent jobs", attachmentIds: [] },
  }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Welcome" })).toBeNull());
  expect(screen.getByText("Check recent jobs")).toBeTruthy();
});

it("shows the Assistant's spark icon in the shared avatar in the chat header", async () => {
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const heading: HTMLElement = await screen.findByRole("heading", { name: "Assistant" });
  const avatar: HTMLElement = heading.previousElementSibling as HTMLElement;
  expect(avatar.style.getPropertyValue("--pm")).toBe("var(--accent)");
  expect(avatar.querySelector("svg")).not.toBeNull();
  expect(avatar.textContent).toBe("");
});

it("shows only the placeholder in the message box", async () => {
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByPlaceholderText("Ask the Assistant…")).toBeTruthy();
  expect(screen.queryByText(/Enter to send/)).toBeNull();
});

it("uses the reply text colours and keeps the user bubble text", () => {
  expect(chatStyles).toMatch(/\.assistant \.bubble \{[^}]*color: var\(--text-2\);/s);
  expect(chatStyles).toMatch(/\.assistant \.bubble :is\(b, strong, h1, h2, h3, h4, h5, h6, code\) \{[^}]*color: var\(--text\);/s);
  expect(chatStyles).toMatch(/\.bubble code \{[^}]*font-family: var\(--mono\);/s);
  expect(chatStyles).toMatch(/\.user \.bubble \{[^}]*color: var\(--text\);/s);
});

it("fades each new streaming block over 400 ms unless reduced motion is requested", () => {
  expect(chatStyles).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.assistant \.bubble\[data-streaming\] > \* \{\s*transition: opacity 700ms ease-out;\s*@starting-style \{\s*opacity: 0;\s*\}\s*\}\s*\}/s);
});

it("keeps the user bubble borderless and the Assistant reply full width", () => {
  const declarations = (selector: string): Map<string, string> => {
    const block: string = new RegExp(`(?:^|\\n)${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "s").exec(chatStyles)?.[1] ?? "";
    return new Map(block.split(";").map((line) => line.trim()).filter(Boolean).map((line): [string, string] => {
      const colon: number = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }));
  };
  const bubble: Map<string, string> = declarations(".user .bubble");
  expect(bubble.get("background")).toBe("var(--fill)");
  expect(bubble.get("color")).toBe("var(--text)");
  expect([...bubble.keys()].filter((property) => /^border(?!-.*radius)/.test(property))).toEqual([]);
  expect(bubble.has("box-shadow")).toBe(false);
  expect(declarations(".body").get("max-width")).toBe("100%");
  expect(chatStyles).not.toMatch(/\.assistant \.body\s*\{/);
  expect(declarations(".assistant .bubble").get("padding")).toBe("2px 0");
});

it("tints left-aligned bubbles with the speaker colour and keeps their text readable", () => {
  const tinted: Map<string, string> = (() => {
    const block: string = /(?:^|\n)\.tinted \.bubble\s*\{([^}]*)\}/s.exec(chatStyles)?.[1] ?? "";
    return new Map(block.split(";").map((line) => line.trim()).filter(Boolean).map((line): [string, string] => {
      const colon: number = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }));
  })();
  expect(tinted.get("background")).toBe("color-mix(in srgb, var(--bubble-tint) 14%, transparent)");
  expect(tinted.get("color")).toBe("var(--text)");
  expect(tinted.get("padding")).toBe("var(--space-2) var(--space-3)");
  expect(chatStyles).toMatch(/\.tinted \{[^}]*align-items: flex-start;/s);
  expect(chatStyles).toMatch(/\.tinted \.body \{[^}]*align-items: flex-start;[^}]*max-width: 85%;/s);
  expect(chatStyles).toMatch(/\.speaker \{[^}]*font-weight: 600;[^}]*color: var\(--text\);/s);
  expect(chatStyles).toMatch(/\.project \{[^}]*color: var\(--text-2\);/s);
});

it("uses one tinted avatar style for Project Managers and the Assistant", () => {
  expect(avatarStyles).toMatch(/\.avatar \{[^}]*background: color-mix\(in srgb, var\(--pm\) 14%, transparent\);/s);
  expect(avatarStyles).toMatch(/\.avatar \{[^}]*color: color-mix\(in srgb, var\(--pm\) 50%, var\(--text\)\);/s);
  expect(avatarStyles).not.toMatch(/\.avatar \{[^}]*border:/s);
  expect(avatarStyles).not.toMatch(/\.avatar \{[^}]*box-shadow:/s);
});

const projectView = (id: string, name: string): ProjectView => ({ id, project: { name }, creating: null, errors: [] }) as unknown as ProjectView;

const job: JobView = {
  id: "job-1", projectId: "demo", repositoryId: "repository", title: "Fix login timeout", workflow: "feature", state: "running", waitingReason: null,
  failureReason: null, parentJobId: null, baseBranch: "main", base: null, target: "main", branch: "factory/job-1",
  archived: false, mergedAt: null, createdAt: 1, updatedAt: 2,
};

const messageBox = (): Promise<HTMLTextAreaElement> => screen.findByRole<HTMLTextAreaElement>("combobox", { name: "Message" });

const definition = (path: string, name: string | null): DefinitionEntry => ({ path, sha256: path, value: name === null ? {} : { name }, errors: [] });

it("lists /compact when / is typed and runs it with Enter", async () => {
  chat = { ...chat, messages: [request, reply] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "/");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Chat commands" });
  expect(within(menu).getByText("/compact")).toBeTruthy();
  await user.type(editor, "c");
  expect(within(menu).getByText("/compact")).toBeTruthy();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", { body: { text: "/compact", attachmentIds: [] } }));
  expect(editor.value).toBe("");
  expect(await screen.findByText("Compacting the conversation…")).toBeTruthy();
});

it("runs /compact when the command is clicked", async () => {
  chat = { ...chat, messages: [request, reply] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "/");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Chat commands" });
  await user.click(within(menu).getByRole("option", { name: /compact/ }));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", { body: { text: "/compact", attachmentIds: [] } }));
  expect(editor.value).toBe("");
});

it("moves the command highlight with the arrow keys", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "/");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Chat commands" });
  const option: HTMLElement = within(menu).getByRole("option", { name: /compact/ });
  expect(option.getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{ArrowDown}");
  expect(option.getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", { body: { text: "/compact", attachmentIds: [] } }));
});

it("filters the command menu and keeps the typed text when Escape closes it", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "/x");
  expect(await screen.findByText("No matches")).toBeTruthy();
  expect(screen.queryByText("/compact")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox", { name: "Chat commands" })).toBeNull());
  expect(editor.value).toBe("/x");
});

it("searches projects with @, filters the others out and sets the context chip", async () => {
  projects = [shop, projectView("beta", "Beta")];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@sho");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  expect(within(menu).getByText("Shop")).toBeTruthy();
  expect(within(menu).queryByText("Beta")).toBeNull();
  await user.click(within(menu).getByRole("option", { name: /Shop/ }));
  expect(screen.getByRole("list", { name: "Context" })).toBeTruthy();
  expect(screen.getByText("Shop")).toBeTruthy();
  expect(screen.queryByRole("listbox", { name: "Context search" })).toBeNull();
  await user.type(editor, "Fix the login");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", {
    body: { text: "Fix the login", context: [{ project: "demo" }], attachmentIds: [] },
  }));
});

it("moves the context menu with the arrow keys", async () => {
  projects = [projectView("alpha", "Alpha"), projectView("beta", "Beta")];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@");
  await screen.findByText("Alpha");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(editor.value).toBe("");
  expect(screen.getByRole("list", { name: "Context" })).toBeTruthy();
  expect(screen.getByText("Beta")).toBeTruthy();
});

it("searches projects and jobs with @ without listing shared templates", async () => {
  projects = [shop];
  jobs = [job];
  definitions = {
    "templates/workflows": [definition("templates/workflows/feature.json", "feature")],
    "templates/nodes": [definition("templates/nodes/write-code.json", "write-code")],
  };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@");
  expect(await screen.findByText("Shop")).toBeTruthy();
  expect(await screen.findByText("Fix login timeout")).toBeTruthy();
  expect(screen.queryByText("feature")).toBeNull();
  expect(screen.queryByText("write-code")).toBeNull();
  expect(screen.queryByText("Template workflow")).toBeNull();
  expect(screen.queryByText("Template node")).toBeNull();
  expect(api.call).not.toHaveBeenCalledWith("listDefinitions", expect.anything());
});

it("does not list the Code Review node template with @", async () => {
  definitions = { "templates/nodes": [definition("templates/nodes/code-review.json", "code-review")] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@code");
  expect(await screen.findByText("No matches")).toBeTruthy();
  expect(screen.queryByText("code-review")).toBeNull();
  expect(screen.queryByText("Template node")).toBeNull();
});

it("does not list a project's node template with @", async () => {
  projects = [{ id: "demo", project: { name: "Shop", workflows: [] }, creating: null, errors: [] } as unknown as ProjectView];
  definitions = { "projects/demo/nodes": [definition("projects/demo/nodes/code-review.json", "code-review")] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@code");
  expect(await screen.findByText("No matches")).toBeTruthy();
  expect(screen.queryByText("code-review")).toBeNull();
  expect(screen.queryByText("Node")).toBeNull();
  expect(api.call).not.toHaveBeenCalledWith("listDefinitions", { query: { dir: "projects/demo/nodes" } });
});

it("selects a job and sends its reference", async () => {
  projects = [shop];
  jobs = [job];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@fix");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  await user.click(within(menu).getByRole("option", { name: /Fix login timeout/ }));
  await user.type(editor, "Why?");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", {
    body: { text: "Why?", context: [{ jobId: "job-1" }], attachmentIds: [] },
  }));
});

it("lists a project's workflow once, exposes the active option and sends it with the project", async () => {
  projects = [{ id: "demo", project: { name: "Shop", workflows: [] }, creating: null, errors: [] } as unknown as ProjectView];
  definitions = {
    "templates/workflows": [definition("templates/workflows/reviewed.json", "reviewed")],
    "projects/demo/workflows": [definition("templates/workflows/reviewed.json", "reviewed")],
  };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@rev");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  const options: HTMLElement[] = within(menu).getAllByRole("option");
  expect(options).toHaveLength(1);
  expect(options[0]?.textContent).toContain("reviewed (project Shop)");
  expect(editor.getAttribute("aria-expanded")).toBe("true");
  expect(editor.getAttribute("aria-controls")).toBe(menu.id);
  expect(editor.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
  expect(options[0]?.getAttribute("aria-selected")).toBe("true");
  expect(api.call).not.toHaveBeenCalledWith("listDefinitions", { query: { dir: "templates/workflows" } });
  expect(api.call).not.toHaveBeenCalledWith("listDefinitions", { query: { dir: "templates/nodes" } });
  await user.click(options[0]!);
  expect(screen.getByTitle("Workflow: reviewed (project Shop)")).toBeTruthy();
  expect(editor.getAttribute("aria-expanded")).toBe("false");
  await user.type(editor, "Check it");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendProjectChatMessage", {
    params: { id: "demo" },
    body: { text: "Check it", context: [{ project: "demo", workflow: "reviewed" }], attachmentIds: [] },
  }));
});

it("uses the file name when a project definition has no name", async () => {
  projects = [{ id: "demo", project: { name: "Shop", workflows: [] }, creating: null, errors: [] } as unknown as ProjectView];
  definitions = { "projects/demo/workflows": [definition("templates/workflows/feature.json", null)] };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@fea");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  expect(within(menu).getByRole("option", { name: /feature/ }).textContent).toContain("feature (project Shop)");
});

it("searches only the project's jobs in a project chat", async () => {
  projects = [{ id: "demo", project: { name: "Shop", workflows: [] }, creating: null, errors: [] } as unknown as ProjectView, projectView("other", "Other")];
  jobs = [job, { ...job, id: "job-2", projectId: "other", title: "Fix the other login" }];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@fix");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  expect(within(menu).getByText("Fix login timeout")).toBeTruthy();
  expect(within(menu).queryByText("Fix the other login")).toBeNull();
  expect(within(menu).queryByText("Other")).toBeNull();
});

it("scrolls the highlighted row into view", async () => {
  projects = [projectView("alpha", "Alpha"), projectView("beta", "Beta")];
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@");
  await screen.findByText("Alpha");
  scroll.mockClear();
  await user.keyboard("{ArrowDown}");
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  scroll.mockRestore();
});

it("replaces the context chip when another mention is chosen", async () => {
  projects = [shop, projectView("beta", "Beta")];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@sho");
  await user.click(await screen.findByRole("option", { name: /Shop/ }));
  expect(screen.getByText("Shop")).toBeTruthy();
  await user.type(editor, "@bet");
  await user.click(await screen.findByRole("option", { name: /Beta/ }));
  expect(screen.queryByText("Shop")).toBeNull();
  expect(screen.getByText("Beta")).toBeTruthy();
  await user.keyboard("Hello{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", {
    body: { text: "Hello", context: [{ project: "beta" }], attachmentIds: [] },
  }));
});

it("puts the caret where the mention was chosen", async () => {
  projects = [shop];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "Fix @sho login");
  editor.setSelectionRange(8, 8);
  fireEvent.select(editor);
  await user.click(await screen.findByRole("option", { name: /Shop/ }));
  expect(editor.value).toBe("Fix  login");
  expect(editor.selectionStart).toBe(4);
  await user.keyboard("the");
  expect(editor.value).toBe("Fix the login");
});

it("shows a search failure instead of no matches", async () => {
  api.call.mockImplementation(async (route: string) => {
    if (route === "listProjects") return [];
    if (route === "listJobs" || route === "listDefinitions") throw new Error("The engine is unavailable");
    if (route === "getChat") return chat;
    if (route === "getChatAgentSettings") return { effectiveModel: { account: "test", model: "assistant" } };
    if (route === "markChatRead") return { ok: true };
    throw new Error(`Unexpected route ${route}`);
  });
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@");
  expect(await screen.findByText("The engine is unavailable")).toBeTruthy();
  expect(screen.queryByText("No matches")).toBeNull();
});

it("opens the menu above the message box", async () => {
  projects = [shop];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@");
  const menu: HTMLElement = await screen.findByRole("listbox", { name: "Context search" });
  expect(menu.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("removes the context chip", async () => {
  projects = [shop];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@sho");
  await screen.findByText("Shop");
  await user.keyboard("{Enter}");
  expect(screen.getByRole("list", { name: "Context" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Remove context" }));
  expect(screen.queryByRole("list", { name: "Context" })).toBeNull();
});

it("keeps the typed text when Escape closes the context menu", async () => {
  projects = [shop];
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const editor: HTMLTextAreaElement = await messageBox();
  await user.type(editor, "@sho");
  await screen.findByText("Shop");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox", { name: "Context search" })).toBeNull());
  expect(editor.value).toBe("@sho");
});

it("asks for the project name before confirming a local-only project deletion in chat", async () => {
  chat = {
    ...chat,
    messages: [request],
    actions: [{
      id: "delete-demo", messageId: request.id, tool: "delete_project", createdAt: 2,
      target: {
        state: "awaiting_confirmation", project: "demo", projectName: "Demo", requiresName: true,
        rows: [
          { label: "Project", value: "Demo" },
          { label: "Project ID", value: "demo" },
          { label: "Project folder deleted", value: "/home/alice/demo" },
          { label: "Code lost", value: "The code in /home/alice/demo exists only there." },
        ],
      },
    }],
  };
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  const card: HTMLElement = await screen.findByRole("region", { name: "Delete project" });
  const confirm: HTMLButtonElement = within(card).getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  await user.type(within(card).getByRole("textbox", { name: "Type Demo to confirm" }), "Wrong");
  expect(confirm.disabled).toBe(true);
  await user.clear(within(card).getByRole("textbox", { name: "Type Demo to confirm" }));
  await user.type(within(card).getByRole("textbox", { name: "Type Demo to confirm" }), "Demo");
  expect(confirm.disabled).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("answerChatProjectDeletion", {
    params: { id: "delete-demo" }, body: { decision: "approve", confirmName: "Demo" },
  }));
});
