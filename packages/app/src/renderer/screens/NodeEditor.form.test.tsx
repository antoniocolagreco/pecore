import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Node } from "@pecore/schemas";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import writeCode from "../../../resources/templates/nodes/write-code.json";
import writeCodeRaw from "../../../resources/templates/nodes/write-code.json?raw";
import checkCi from "../../../resources/templates/nodes/check-ci.json";
import checkCiRaw from "../../../resources/templates/nodes/check-ci.json?raw";
import humanDecision from "../../../resources/templates/nodes/human-decision.json";
import humanDecisionRaw from "../../../resources/templates/nodes/human-decision.json?raw";
import humanReview from "../../../resources/templates/nodes/human-code-review.json";
import humanReviewRaw from "../../../resources/templates/nodes/human-code-review.json?raw";
import field from "../ds/field.module.css";
import layout from "../ds/layout.module.css";
import { ViewHistoryProvider } from "../components/ViewHistoryProvider";
import { NodeEditor } from "./NodeEditor";

const api = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock("../api/client", () => ({ call: api.call }));
vi.mock("../api/live", () => ({ useConnected: () => true, onLive: () => () => undefined, useLive: () => undefined, subscribeLog: () => () => undefined }));

afterEach(cleanup);

const humanReport = {
  name: "human-report",
  tags: ["review"],
  description: "Review the report the nodes it reads produced",
  kind: "human",
  interface: "report-review",
  outcomes: ["approved", "changes_requested", "rejected"],
  outputs: { changes_requested: "feedback" },
};
const humanReportRaw: string = JSON.stringify(humanReport, null, 2) + "\n";

type ApiInput = { params?: { path?: string }; body?: { content?: string } };

let saved: string | undefined;

function stubNode(node: unknown, options: { sidecar?: string; content?: string } = {}) {
  saved = undefined;
  api.call.mockImplementation(async (route: string, input?: ApiInput) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "getDefinition") {
      return (input?.params?.path ?? "").endsWith(".md")
        ? { content: options.sidecar ?? "", sha256: "sidecar-v1" }
        : { content: options.content ?? JSON.stringify(node, null, 2), sha256: "node-v1" };
    }
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body?.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "saveDefinition") {
      saved = input?.body?.content;
      return { sha256: "node-v2" };
    }
    if (route === "getNodeTemplateUsage") return [];
    if (route === "getAccounts") return { value: { accounts: [] } };
    if (route === "getActiveJira") return null;
    if (route === "getActiveNodeTest") return null;
    throw new Error(`Unexpected route ${route}`);
  });
}

function renderNode(name: string) {
  const router = createMemoryRouter([{ path: "/edit/node/*", element: <NodeEditor /> }], { initialEntries: [`/edit/node/templates/nodes/${name}.json`] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  return userEvent.setup();
}

async function rowList(name: string): Promise<HTMLElement> {
  const groups = await screen.findAllByRole("group", { name });
  const list = groups.find((group) => group.classList.contains(`${layout.rowList}`));
  expect(list, name).toBeTruthy();
  return list!;
}

const poll = Node.parse({
  name: "poll", description: "Poll a condition", kind: "command", script: "true",
  filesAccess: "read", timeoutSec: 30, outcomes: ["success", "failure"],
  outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
  outputs: { failure: "log" }, outputRules: { failure: { stdoutLastLine: "log" } }, failOutcomes: ["failure"],
});

it("groups an Agent's settings and shows switches instead of checkboxes", async () => {
  stubNode(writeCode, { sidecar: "Build the change" });
  renderNode("write-code");
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  expect(within(form).getByText("Kind")).toBeTruthy();
  expect(within(form).getByText("Agent")).toBeTruthy();
  expect(within(form).getByText("Chosen when the node was created.")).toBeTruthy();
  expect(within(form).queryByRole("combobox", { name: "Kind" })).toBeNull();
  expect(within(form).queryByRole("textbox", { name: "Kind" })).toBeNull();
  expect(within(form).getByRole("switch", { name: "Can edit files" }).getAttribute("aria-checked")).toBe("true");
  expect(within(form).queryByRole("checkbox", { name: "Can edit files" })).toBeNull();
  expect(within(form).getByRole("combobox", { name: "Agent session" })).toBeTruthy();
  expect(within(form).getByRole("group", { name: "Tracker access" })).toBeTruthy();
  expect(within(form).queryByRole("combobox", { name: "Account" })).toBeNull();
  expect(within(form).getByRole("switch", { name: "Repeat while pending" })).toBeTruthy();
  const results = await rowList("Results");
  expect(within(results).getByRole("group", { name: "Result success" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result tests_disputed" })).toBeTruthy();
  expect(within(form).queryByRole("group", { name: "Required inputs" })).toBeNull();
  expect(within(form).queryByRole("group", { name: "Optional inputs" })).toBeNull();
  expect(within(form).queryByRole("textbox", { name: /Outcomes|Choices/ })).toBeNull();
  expect(within(form).queryByText("Notes")).toBeNull();
});

it("shows the Command boxes and the Repeat box", async () => {
  stubNode(checkCi);
  renderNode("check-ci");
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  expect(within(form).getByText("Chosen when the node was created.")).toBeTruthy();
  expect(within(form).getByRole("textbox", { name: "Timeout" })).toBeTruthy();
  expect(within(form).getByRole("combobox", { name: "Account Access" })).toBeTruthy();
  expect(within(form).getByRole("textbox", { name: "Checks" })).toBeTruthy();
  expect(within(form).getByRole("group", { name: "Required inputs" })).toBeTruthy();
  expect(within(form).getByRole("group", { name: "Optional inputs" })).toBeTruthy();
  expect(await rowList("Results")).toBeTruthy();
  expect(within(form).queryByRole("group", { name: "Choices" })).toBeNull();
  expect(within(form).queryByRole("combobox", { name: "Agent session" })).toBeNull();
  expect(within(form).queryByRole("group", { name: "Tracker access" })).toBeNull();
  expect(within(form).getByRole("switch", { name: "Repeat while pending" }).getAttribute("aria-checked")).toBe("true");
  expect(within(form).getByText("At least 30 seconds.")).toBeTruthy();
  expect(within(form).getByText("Counted from the first repeat.")).toBeTruthy();
  expect(within(form).getAllByText("sec")).toHaveLength(1);
  expect(within(form).getAllByText("min")).toHaveLength(2);
  expect(within(form).getByRole("textbox", { name: "Pending exit code" }).getAttribute("placeholder")).toBe("e.g. 75");
  expect(within(form).getByText("1-255")).toBeTruthy();
  expect(within(form).getByText("The command returns this exit code to schedule another check.")).toBeTruthy();
});

it("turns polling on and off from the Repeat box", async () => {
  stubNode(poll);
  const user = renderNode("poll");
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  const toggle = within(form).getByRole("switch", { name: "Repeat while pending" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(within(form).queryByRole("textbox", { name: "Every" })).toBeNull();
  await user.click(toggle);
  expect(within(form).getByRole("textbox", { name: "Every" })).toBeTruthy();
  await user.click(toggle);
  expect(within(form).queryByRole("textbox", { name: "Every" })).toBeNull();
});

it("shows the Agent Repeat hints without a pending exit code", async () => {
  stubNode(writeCode, { sidecar: "Build the change" });
  const user = renderNode("write-code");
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  await user.click(within(form).getByRole("switch", { name: "Repeat while pending" }));
  expect(within(form).getByText("At least 600 seconds. Each run of an agent costs tokens.")).toBeTruthy();
  expect(within(form).queryByRole("textbox", { name: "Pending exit code" })).toBeNull();
});

it("shows plain errors under node fields", async () => {
  stubNode(checkCi, { content: checkCiRaw });
  const user = renderNode("check-ci");
  const frame = (element: HTMLElement): HTMLElement => {
    const inner = element.closest<HTMLElement>(`.${field.field}`);
    return inner?.parentElement?.closest<HTMLElement>(`.${field.field}`) ?? inner!;
  };
  const description = await screen.findByRole("textbox", { name: "Description" });
  await user.clear(description);
  expect(within(frame(description)).queryByText("Enter a description.")).toBeNull();
  await user.tab();
  expect(await within(frame(description)).findByText("Enter a description.")).toBeTruthy();
  const tags = screen.getByRole("textbox", { name: "Tags (comma separated)" });
  await user.clear(tags);
  await user.type(tags, "lint,");
  await user.tab();
  expect(await within(frame(tags)).findByText("Enter a tag or clear the field.")).toBeTruthy();
  const timeout = screen.getByRole("textbox", { name: "Timeout" });
  await user.clear(timeout);
  expect(within(frame(timeout)).queryByText("Enter a number of minutes.")).toBeNull();
  await user.tab();
  expect(await within(frame(timeout)).findByText("Enter a number of minutes.")).toBeTruthy();
  const interval = screen.getByRole("textbox", { name: "Every" });
  await user.clear(interval);
  expect(within(frame(interval)).queryByText("Enter a check interval in seconds.")).toBeNull();
  await user.tab();
  expect(await within(frame(interval)).findByText("Enter a check interval in seconds.")).toBeTruthy();
  const waitTimeout = screen.getByRole("textbox", { name: "Stop after" });
  await user.clear(waitTimeout);
  expect(within(frame(waitTimeout)).queryByText("Enter a number of seconds.")).toBeNull();
  await user.tab();
  expect(await within(frame(waitTimeout)).findByText("Enter a number of seconds.")).toBeTruthy();
  expect(screen.queryByText(/Too small|Invalid input/)).toBeNull();
});

it("does not show the Kind error while the Name is being typed", async () => {
  api.call.mockImplementation(async (route: string, input?: ApiInput) => {
    if (route === "getSettings") return { value: { protectedMode: false }, sha256: "settings-v1" };
    if (route === "listDefinitions") return [];
    if (route === "validateDefinition") {
      const parsed = Node.safeParse(JSON.parse(input?.body?.content ?? ""));
      return { errors: parsed.success ? [] : parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })), warnings: [] };
    }
    if (route === "getActiveNodeTest") return null;
    throw new Error(`Unexpected route ${route}`);
  });
  const router = createMemoryRouter([{ path: "/templates/nodes/new", element: <NodeEditor newTemplate /> }], { initialEntries: ["/templates/nodes/new"] });
  render(<RouterProvider router={router} />, { wrapper: ViewHistoryProvider });
  const user = userEvent.setup();
  const name = await screen.findByRole("textbox", { name: "Name" });
  await user.type(name, "Jack");
  await waitFor(() => expect(api.call).toHaveBeenCalledWith("validateDefinition", expect.anything()));
  expect(screen.queryByText("Choose Agent, Command or Human.")).toBeNull();
  await user.tab();
  expect(screen.queryByText("Choose Agent, Command or Human.")).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Kind" }));
  await user.click(await screen.findByRole("option", { name: "Command" }));
  expect(screen.queryByText("Choose Agent, Command or Human.")).toBeNull();
});

it("renames a Command result and keeps every other field", async () => {
  const node = { ...poll, outcomes: ["success", "failure"] };
  stubNode(node);
  const user = renderNode("poll");
  const results = await rowList("Results");
  expect(within(results).queryByRole("textbox", { name: /Outcomes|Choices/ })).toBeNull();
  const input = within(within(results).getByRole("group", { name: "Result success" })).getByRole("textbox", { name: "Result" });
  await user.clear(input);
  await user.type(input, "passed");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(Node.parse(JSON.parse(saved!))).toMatchObject({
    outcomes: ["passed", "failure"],
    outcomeRules: [{ exitCode: 0, outcome: "passed" }, { exitCode: "other", outcome: "failure" }],
    outputs: { failure: "log" }, outputRules: { failure: { stdoutLastLine: "log" } }, failOutcomes: ["failure"],
  });
});

it("adds and removes result rows", async () => {
  const node = { ...poll, outcomes: ["success", "failure"] };
  stubNode(node);
  const user = renderNode("poll");
  const results = await rowList("Results");
  await user.click(within(results).getByRole("button", { name: "Add result" }));
  expect(within(results).getByRole("group", { name: "Result result" })).toBeTruthy();
  await user.click(within(results).getByRole("button", { name: "Remove result success" }));
  expect(within(results).queryByRole("group", { name: "Result success" })).toBeNull();
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(Node.parse(JSON.parse(saved!))).toMatchObject({ outcomes: ["failure", "result"] });
});

it("shows one alert when two results get the same name", async () => {
  const node = { ...poll, outcomes: ["success", "failure"] };
  stubNode(node);
  const user = renderNode("poll");
  const results = await rowList("Results");
  await user.click(within(results).getByRole("button", { name: "Add result" }));
  const input = within(within(results).getByRole("group", { name: "Result result" })).getByRole("textbox", { name: "Result" });
  await user.clear(input);
  await user.type(input, "success");
  expect(within(results).getAllByRole("group", { name: "Result success" })).toHaveLength(2);
  const alerts = await screen.findAllByRole("alert");
  expect(alerts).toHaveLength(1);
  expect(within(alerts[0]!).getByText("Each result needs a different name.")).toBeTruthy();
  expect(screen.queryByText(/outcomes:/)).toBeNull();
});

it("keeps a wait-enabled Command's rules and outcomes when results change", async () => {
  stubNode(checkCi, { content: checkCiRaw });
  const user = renderNode("check-ci");
  const results = await rowList("Results");
  const success = within(results).getByRole("group", { name: "Result success" });
  const input = within(success).getByRole("textbox", { name: "Result" });
  await user.clear(input);
  await user.type(input, "passed");
  await user.click(within(results).getByRole("button", { name: "Remove result failure" }));
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(Node.parse(JSON.parse(saved!))).toMatchObject({
    outcomes: ["passed"],
    outcomeRules: [{ exitCode: 0, outcome: "passed" }, { exitCode: 75, outcome: "pending" }],
    outputs: {},
    outputRules: {},
    failOutcomes: ["timeout"],
    wait: { intervalSec: 30, timeoutSec: 1800 },
  });
});

const namedResults: { kind: string; node: unknown; name: string; label: string; from: string; typed: string; expected: string; sidecar?: string }[] = [
  { kind: "Agent", node: writeCode, name: "write-code", label: "Result", from: "success", typed: "Bad Name", expected: "bad_name", sidecar: "Build the change" },
  { kind: "Command", node: poll, name: "poll", label: "Result", from: "success", typed: "Bad Name", expected: "bad_name" },
  { kind: "Human decision", node: humanDecision, name: "human-decision", label: "Choice", from: "yes", typed: "Yes", expected: "yes" },
];

it.each(namedResults)("normalises an invalid $kind result name while typing", async ({ node, name, label, from, typed, expected, sidecar }) => {
  stubNode(node, { sidecar });
  const user = renderNode(name);
  const results = await rowList(label === "Choice" ? "Choices" : "Results");
  const input = within(within(results).getByRole("group", { name: `${label} ${from}` })).getByRole("textbox", { name: label });
  await user.clear(input);
  await user.type(input, typed);
  const row = await within(results).findByRole("group", { name: `${label} ${expected}` });
  expect((within(row).getByRole("textbox", { name: label }) as HTMLInputElement).value).toBe(expected);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(/Use lowercase letters, digits and underscores, starting with a letter\./)).toBeNull();
  expect(screen.queryByText(/outcomes\.\d+:/)).toBeNull();
});

it("shows a Human review output problem once in the results box alert", async () => {
  stubNode({ ...humanReview, outputs: { approved: "spec" } });
  renderNode("human-review");
  const results = await rowList("Results");
  const row = within(results).getByRole("group", { name: "Result approved" });
  const alerts = await screen.findAllByRole("alert");
  expect(alerts).toHaveLength(1);
  expect(within(alerts[0]!).getByText("Result “approved”, output: Choose feedback or a code review for human input.")).toBeTruthy();
  expect(within(row).queryByText("Choose feedback or a code review for human input.")).toBeNull();
  expect(screen.queryByText(/outputs\.approved:/)).toBeNull();
});

it("shows an invalid Human review result once in the results box alert", async () => {
  const node = { ...humanReview, outcomes: ["Bad Name", "changes_requested", "rejected"] };
  stubNode(node);
  renderNode("human-review");
  const results = await rowList("Results");
  const row = within(results).getByRole("group", { name: "Result Bad Name" });
  const alerts = await screen.findAllByRole("alert");
  expect(alerts).toHaveLength(1);
  const alert = within(alerts[0]!);
  expect(alert.getByText("Result “Bad Name”: Use lowercase letters, digits and underscores, starting with a letter.")).toBeTruthy();
  expect(alert.getByText("Code review needs approved, changes_requested, rejected")).toBeTruthy();
  expect(within(row).queryByText(/Use lowercase letters, digits and underscores, starting with a letter\./)).toBeNull();
  expect(screen.queryByText(/outcomes\.0:/)).toBeNull();
});

it("shows a Choices box with one Allow a note switch per choice", async () => {
  stubNode(humanDecision);
  const user = renderNode("human-decision");
  const choices = await rowList("Choices");
  expect(within(choices).getByRole("group", { name: "Choice yes" })).toBeTruthy();
  expect(within(choices).getByRole("group", { name: "Choice no" })).toBeTruthy();
  expect(within(choices).getAllByRole("switch", { name: "Allow a note" })).toHaveLength(2);
  expect(within(choices).queryByText(/person can write a note/)).toBeNull();
  expect(screen.queryByRole("group", { name: "Results" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Timeout" })).toBeNull();
  expect(screen.queryByRole("switch", { name: "Can edit files" })).toBeNull();
  expect(screen.queryByRole("switch", { name: "Repeat while pending" })).toBeNull();
  await user.click(within(choices).getByRole("button", { name: "Add choice" }));
  expect(within(choices).getByRole("group", { name: "Choice choice" })).toBeTruthy();
  await user.click(within(choices).getByRole("button", { name: "Remove choice choice" }));
  expect(within(choices).queryByRole("group", { name: "Choice choice" })).toBeNull();
  await user.click(within(within(choices).getByRole("group", { name: "Choice no" })).getByRole("switch", { name: "Allow a note" }));
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(JSON.parse(saved!)).toMatchObject({ outputs: { no: "feedback" } });
});

it("shows a Results box with a note switch per review outcome", async () => {
  stubNode(humanReview);
  const user = renderNode("human-review");
  const results = await rowList("Results");
  expect(within(results).getByRole("group", { name: "Result approved" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result changes_requested" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result rejected" })).toBeTruthy();
  expect(within(results).queryAllByRole("textbox")).toHaveLength(0);
  expect(within(results).queryByRole("button", { name: "Add result" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Timeout" })).toBeNull();
  expect(screen.queryByRole("switch", { name: "Repeat while pending" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Required inputs" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Optional inputs" })).toBeNull();
  const approved = within(results).getByRole("group", { name: "Result approved" });
  expect(within(approved).getByRole("switch", { name: "Allow a note" }).getAttribute("aria-checked")).toBe("false");
  await user.click(within(approved).getByRole("switch", { name: "Allow a note" }));
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(JSON.parse(saved!)).toMatchObject({ outputs: { approved: "feedback", changes_requested: "code_review" } });
});

it("shows a Results box with feedback for a report review", async () => {
  stubNode(humanReport, { content: humanReportRaw });
  const user = renderNode("human-report");
  const results = await rowList("Results");
  expect(within(results).getByRole("group", { name: "Result approved" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result changes_requested" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result rejected" })).toBeTruthy();
  expect(within(results).queryByRole("button", { name: "Add result" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Choices" })).toBeNull();
  const changes = within(results).getByRole("group", { name: "Result changes_requested" });
  expect(within(changes).getByRole("switch", { name: "Allow a note" }).getAttribute("aria-checked")).toBe("true");
  const approved = within(results).getByRole("group", { name: "Result approved" });
  await user.click(within(approved).getByRole("switch", { name: "Allow a note" }));
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(JSON.parse(saved!)).toMatchObject({ outputs: { approved: "feedback", changes_requested: "feedback" } });
});

const unchanged: {
  kind: string; node: unknown; content: string; name: string; scope: string; row?: string; switchName: string; sidecar?: string;
}[] = [
  { kind: "Agent", node: writeCode, content: writeCodeRaw, name: "write-code", scope: "Form", switchName: "Can edit files", sidecar: "Build the change" },
  { kind: "Command", node: checkCi, content: checkCiRaw, name: "check-ci", scope: "Form", switchName: "Allow writes" },
  { kind: "Human decision", node: humanDecision, content: humanDecisionRaw, name: "human-decision", scope: "Choices", row: "Choice yes", switchName: "Allow a note" },
  { kind: "Human review", node: humanReview, content: humanReviewRaw, name: "human-review", scope: "Results", row: "Result approved", switchName: "Allow a note" },
  { kind: "Human report review", node: humanReport, content: humanReportRaw, name: "human-report", scope: "Results", row: "Result approved", switchName: "Allow a note" },
];

it.each(unchanged)("opens an unchanged $kind node without rewriting it", async ({ node, content, name, scope, row, switchName, sidecar }) => {
  stubNode(node, { sidecar, content });
  const user = renderNode(name);
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  const region = scope === "Form" ? form : await rowList(scope);
  const holder = row ? within(region).getByRole("group", { name: row }) : region;
  const toggle = within(holder).getByRole("switch", { name: switchName });
  await user.click(toggle);
  await user.click(toggle);
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  expect(save.disabled).toBe(true);
  await user.click(save);
  expect(saved).toBeUndefined();
});

it("saves an edit without rewriting the rest of the node file", async () => {
  stubNode(humanReview, { content: humanReviewRaw });
  const user = renderNode("human-review");
  const description = await screen.findByRole("textbox", { name: "Description" });
  await user.clear(description);
  await user.type(description, "Review the report");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() => expect(saved).toBeDefined());
  expect(saved).toBe(humanReviewRaw.replace(JSON.stringify(humanReview.description), JSON.stringify("Review the report")));
});

const labelLayout: {
  kind: string; node: unknown; content: string; name: string; sidecar?: string; labels: string[];
}[] = [
  {
    kind: "Agent", node: writeCode, content: writeCodeRaw, name: "write-code", sidecar: "Build the change",
    labels: ["Kind", "Description", "Tags (comma separated)", "Icon", "Timeout", "Agent session", "Access", "Result", "Output"],
  },
  {
    kind: "Command", node: checkCi, content: checkCiRaw, name: "check-ci",
    labels: ["Kind", "Description", "Tags (comma separated)", "Icon", "Timeout", "Files Access", "Account Access", "Checks", "Every", "Stop after",
      "Pending exit code", "Required inputs", "Optional inputs", "Script", "Result", "Output", "Read it from"],
  },
  {
    kind: "Human decision", node: humanDecision, content: humanDecisionRaw, name: "human-decision",
    labels: ["Kind", "Interface", "Description", "Tags (comma separated)", "Icon", "Choice"],
  },
  {
    kind: "Human code review", node: humanReview, content: humanReviewRaw, name: "human-review",
    labels: ["Kind", "Interface", "Description", "Tags (comma separated)", "Icon", "Result"],
  },
  {
    kind: "Human report review", node: humanReport, content: humanReportRaw, name: "human-report",
    labels: ["Kind", "Interface", "Description", "Tags (comma separated)", "Icon", "Result"],
  },
];

it.each(labelLayout)("places every $kind field label with the design system field layout", async ({ node, content, name, sidecar, labels }) => {
  stubNode(node, { content, sidecar });
  renderNode(name);
  const form = await screen.findByRole("tabpanel", { name: "Edit" });
  for (const labelName of labels) {
    const matches: HTMLElement[] = within(form).getAllByText(labelName).filter((element) => element.tagName === "LABEL");
    expect(matches.length, labelName).toBeGreaterThan(0);
    for (const label of matches) expect(label.closest(`.${field.field}`), labelName).toBeTruthy();
  }
});
