import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatDetail, ChatMessageView, LiveMessage, ProjectView, RouteInput } from "@pecore/schemas";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatPanel } from "./AssistantChat";
import chatStyles from "./AssistantChat.module.css?raw";

const api = vi.hoisted(() => ({ call: vi.fn(), listeners: new Set<(message: LiveMessage) => void>() }));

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

beforeEach(() => {
  api.call.mockReset();
  model = true;
  projects = [];
  chat = { unread: 0, messages: [], actions: [], attachments: [], supportsImages: false };
  api.call.mockImplementation(async (route: string, input?: RouteInput<"sendChatMessage">) => {
    if (route === "listProjects") return projects;
    if (route === "getChat" || route === "getProjectChat") return chat;
    if (route === "getChatAgentSettings") return { effectiveModel: model ? { account: "test", model: "assistant" } : null };
    if (route === "markChatRead" || route === "markProjectChatRead") return { ok: true };
    if (route === "uploadChatAttachment") return { id: "attachment-1", messageId: null, name: "notes.txt", mime: "text/plain", size: 4 };
    if (route === "retryChatMessage") {
      chat = { ...chat, messages: [request, reply] };
      return { ok: true };
    }
    if (route === "sendChatMessage") {
      const sent: ChatMessageView = { id: "sent", role: "user", text: input?.body.text ?? "", context: [], createdAt: 3, state: "queued", error: null, replyTo: null };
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
  vi.unstubAllGlobals();
});

it("uploads a selected attachment and sends the draft when Enter is pressed", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup({ pointerEventsCheck: 0 });
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("What can I help you with?")).toBeTruthy();
  const upload: HTMLElement = screen.getByLabelText("Attach files");
  await user.upload(upload, new File(["png"], "image.png", { type: "image/png" }));
  expect(await screen.findByText(/cannot read images/)).toBeTruthy();
  await user.upload(upload, new File(["note"], "notes.txt", { type: "text/plain" }));
  expect(screen.getByText("notes.txt")).toBeTruthy();
  expect(api.call.mock.calls.some(([route]) => route === "uploadChatAttachment")).toBe(false);

  const editor: HTMLTextAreaElement = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  await user.type(editor, "Review this{Enter}");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("sendChatMessage", { body: { text: "Review this", attachmentIds: ["attachment-1"] } }));
  expect(api.call).toHaveBeenCalledWith("uploadChatAttachment", { body: { name: "notes.txt", mime: "text/plain", data: "bm90ZQ==" } });
  expect(editor.value).toBe("");
  expect(await screen.findByText("Review this")).toBeTruthy();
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
  expect(await screen.findByText("What can I help you with?")).toBeTruthy();
});

const emit = (message: LiveMessage): void => act(() => {
  for (const listener of [...api.listeners]) listener(message);
});

it("shows the Assistant as unavailable when its account is disabled", async () => {
  const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("What can I help you with?")).toBeTruthy();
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
  expect(screen.getByRole("link", { name: "Open agent card" }).getAttribute("href")).toBe("/agents/edit/agent-default");
  expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
  expect(api.call).toHaveBeenCalledWith("getProjectChat", { params: { id: "demo" } });
});

it("shows pages read by the Project Manager under its reply", async () => {
  chat = { ...chat, messages: [request, reply], actions: [{ id: "read-page", messageId: request.id, tool: "read_web_page", target: {}, createdAt: 2 }] };
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  expect(await screen.findByText("Read: web page")).toBeTruthy();
});

const shop: ProjectView = {
  id: "demo",
  project: { name: "Shop", pm: { name: "Aura", color: "#FBBF24" } },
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

it("labels a Project Manager report with its name and project only", async () => {
  projects = [shop];
  const report: ChatMessageView = {
    id: "report", role: "assistant", text: "Order done", context: [{ project: "demo" }], createdAt: 4, state: "completed", error: null, replyTo: null, sender: "pm",
  };
  chat = { ...chat, messages: [report] };
  render(<MemoryRouter><ChatPanel /></MemoryRouter>);
  await screen.findByText("Aura - Shop");
  const article: HTMLElement = screen.getAllByRole("article")[0]!;
  const meta: HTMLElement = article.firstElementChild?.firstElementChild as HTMLElement;
  expect(meta.textContent).toBe("Aura - Shop");
  expect(meta.querySelector("time")).toBeNull();
  expect(meta.querySelector("svg")).toBeNull();
  expect(article.querySelector("svg")).toBeNull();
  expect(within(article).queryByText("Project Manager")).toBeNull();
  expect(article.textContent).toBe("Aura - ShopOrder done");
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
  expect(within(forwarded).queryByText("Aura - Shop")).toBeNull();
  const replied: HTMLElement = articles[1]!;
  expect(replied.children).toHaveLength(1);
  expect(replied.textContent).toBe("Job added");
  expect(replied.querySelector("time")).toBeNull();
  expect(replied.querySelector("svg")).toBeNull();
  expect(within(replied).queryByText("Aura - Shop")).toBeNull();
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

it("shows the Project Manager's initial in the chat header", async () => {
  projects = [shop];
  render(<MemoryRouter initialEntries={["/projects/demo"]}><ChatPanel /></MemoryRouter>);
  const heading: HTMLElement = await screen.findByRole("heading", { name: "Aura" });
  expect(heading.previousElementSibling?.textContent).toBe("A");
  expect(heading.previousElementSibling?.querySelector("svg")).toBeNull();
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

it("keeps the user bubble borderless and the Assistant reply full width", () => {
  const declarations = (selector: string): Map<string, string> => {
    const block: string = new RegExp(`(?:^|\\n)${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "s").exec(chatStyles)?.[1] ?? "";
    return new Map(block.split(";").map((line) => line.trim()).filter(Boolean).map((line): [string, string] => {
      const colon: number = line.indexOf(":");
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }));
  };
  const bubble: Map<string, string> = declarations(".user .bubble");
  expect(bubble.get("background")).toBe("var(--bubble-user)");
  expect(bubble.get("color")).toBe("var(--text)");
  expect([...bubble.keys()].filter((property) => /^border(?!-.*radius)/.test(property))).toEqual([]);
  expect(bubble.has("box-shadow")).toBe(false);
  expect(declarations(".body").get("max-width")).toBe("100%");
  expect(chatStyles).not.toMatch(/\.assistant \.body\s*\{/);
  expect(declarations(".assistant .bubble").get("padding")).toBe("2px 0");
});

it("uses the accent colour on the header icon and theme text on the initial", () => {
  expect(chatStyles).toMatch(/\.avatar \{[^}]*color: var\(--text\);/s);
  expect(chatStyles).toMatch(/\.avatar svg \{[^}]*color: var\(--accent\);/s);
});
