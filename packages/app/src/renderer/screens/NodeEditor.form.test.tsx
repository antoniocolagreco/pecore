import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Node } from "@pecore/schemas";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import builder from "../../../resources/templates/nodes/builder.json";
import builderRaw from "../../../resources/templates/nodes/builder.json?raw";
import checkCi from "../../../resources/templates/nodes/check-ci.json";
import checkCiRaw from "../../../resources/templates/nodes/check-ci.json?raw";
import humanDecision from "../../../resources/templates/nodes/human-decision.json";
import humanDecisionRaw from "../../../resources/templates/nodes/human-decision.json?raw";
import humanReview from "../../../resources/templates/nodes/human-code-review.json";
import humanReviewRaw from "../../../resources/templates/nodes/human-code-review.json?raw";
import editorStyles from "./Editors.module.css?raw";
import field from "../ds/field.module.css";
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

const poll = Node.parse({
  name: "poll", description: "Poll a condition", kind: "command", script: "true",
  changesFiles: false, timeoutSec: 30, outcomes: ["success", "failure"],
  outcomeRules: [{ exitCode: 0, outcome: "success" }, { exitCode: "other", outcome: "failure" }],
  outputs: { failure: "log" }, outputRules: { failure: { stdoutLastLine: "log" } }, failOutcomes: ["failure"],
});

it("groups an Agent's settings and shows switches instead of checkboxes", async () => {
  stubNode(builder, { sidecar: "Build the change" });
  renderNode("builder");
  const node = await screen.findByRole("region", { name: "Node" });
  expect(within(node).getByText("Kind")).toBeTruthy();
  expect(within(node).getByText("Agent")).toBeTruthy();
  expect(within(node).getByText("Chosen when the node was created.")).toBeTruthy();
  expect(within(node).queryByRole("combobox", { name: "Kind" })).toBeNull();
  expect(within(node).queryByRole("textbox", { name: "Kind" })).toBeNull();
  const run = screen.getByRole("region", { name: "Run" });
  expect(within(run).getByRole("switch", { name: "Can edit files" }).getAttribute("aria-checked")).toBe("true");
  expect(within(run).queryByRole("checkbox", { name: "Can edit files" })).toBeNull();
  expect(within(run).getByRole("combobox", { name: "Agent session" })).toBeTruthy();
  expect(within(run).getByRole("combobox", { name: "Tracker" })).toBeTruthy();
  expect(within(run).queryByRole("combobox", { name: "Account" })).toBeNull();
  expect(screen.getByRole("region", { name: "Wait and check again" })).toBeTruthy();
  const results = screen.getByRole("region", { name: "Results" });
  expect(within(results).getByRole("group", { name: "Result success" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result tests_disputed" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Inputs" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: /Outcomes|Choices/ })).toBeNull();
  expect(screen.queryByText("Notes")).toBeNull();
});

it("shows the Command boxes and a collapsible wait box", async () => {
  stubNode(checkCi);
  const user = renderNode("check-ci");
  expect(await screen.findByRole("heading", { name: "Node" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Run" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Inputs" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Results" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Choices" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Agent session" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Tracker" })).toBeNull();
  const wait = screen.getByRole("region", { name: "Wait and check again" });
  expect(within(wait).getByRole("checkbox", { name: "Wait and check again" }).getAttribute("aria-checked")).toBe("true");
  expect(within(wait).getByText("Polling enabled")).toBeTruthy();
  expect(within(wait).getByText("Minimum 30 seconds.")).toBeTruthy();
  expect(within(wait).getByText("From first check.")).toBeTruthy();
  expect(within(wait).getAllByText("sec")).toHaveLength(2);
  expect(within(wait).getByRole("textbox", { name: "Pending exit code" }).getAttribute("placeholder")).toBe("e.g. 75");
  expect(within(wait).getByText("1-255")).toBeTruthy();
  expect(within(wait).getByText("The command returns this exit code to schedule another check.")).toBeTruthy();
  await user.click(within(wait).getByRole("button", { name: "Collapse wait settings" }));
  expect(within(wait).queryByRole("textbox", { name: "Check interval" })).toBeNull();
  await user.click(within(wait).getByRole("button", { name: "Expand wait settings" }));
  expect(within(wait).getByRole("textbox", { name: "Check interval" })).toBeTruthy();
});

it("turns polling on and off from the wait box", async () => {
  stubNode(poll);
  const user = renderNode("poll");
  const wait = await screen.findByRole("region", { name: "Wait and check again" });
  const toggle = within(wait).getByRole("checkbox", { name: "Wait and check again" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(within(wait).queryByText("Polling enabled")).toBeNull();
  expect(within(wait).queryByRole("textbox", { name: "Check interval" })).toBeNull();
  await user.click(toggle);
  expect(within(wait).getByText("Polling enabled")).toBeTruthy();
  expect(within(wait).getByRole("textbox", { name: "Check interval" })).toBeTruthy();
  await user.click(toggle);
  expect(within(wait).queryByText("Polling enabled")).toBeNull();
  expect(within(wait).queryByRole("textbox", { name: "Check interval" })).toBeNull();
});

it("shows the Agent wait hints without a pending exit code", async () => {
  stubNode(builder, { sidecar: "Build the change" });
  const user = renderNode("builder");
  const wait = await screen.findByRole("region", { name: "Wait and check again" });
  await user.click(within(wait).getByRole("checkbox", { name: "Wait and check again" }));
  expect(within(wait).getByText("Minimum 600 seconds. Each agent check costs tokens.")).toBeTruthy();
  expect(within(wait).queryByRole("textbox", { name: "Pending exit code" })).toBeNull();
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
  expect(await within(frame(description)).findByText("Enter a description.")).toBeTruthy();
  const tags = screen.getByRole("textbox", { name: "Tags (comma separated)" });
  await user.clear(tags);
  await user.type(tags, "lint,");
  expect(await within(frame(tags)).findByText("Enter a tag or clear the field.")).toBeTruthy();
  const timeout = screen.getByRole("textbox", { name: "Node timeout" });
  await user.clear(timeout);
  expect(await within(frame(timeout)).findByText("Enter a number of seconds.")).toBeTruthy();
  const interval = screen.getByRole("textbox", { name: "Check interval" });
  await user.clear(interval);
  expect(await within(frame(interval)).findByText("Enter a check interval in seconds.")).toBeTruthy();
  const waitTimeout = screen.getByRole("textbox", { name: "Wait timeout" });
  await user.clear(waitTimeout);
  expect(await within(frame(waitTimeout)).findByText("Enter a number of seconds.")).toBeTruthy();
  expect(screen.queryByText(/Too small|Invalid input/)).toBeNull();
});

it("renames a Command result and keeps every other field", async () => {
  const node = { ...poll, outcomes: ["success", "failure"] };
  stubNode(node);
  const user = renderNode("poll");
  const results = await screen.findByRole("region", { name: "Results" });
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
  const results = await screen.findByRole("region", { name: "Results" });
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

it("keeps a wait-enabled Command's rules and outcomes when results change", async () => {
  stubNode(checkCi, { content: checkCiRaw });
  const user = renderNode("check-ci");
  const results = await screen.findByRole("region", { name: "Results" });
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

const namedResults: { kind: string; node: unknown; name: string; label: string; from: string; to: string; sidecar?: string }[] = [
  { kind: "Agent", node: builder, name: "builder", label: "Result", from: "success", to: "Bad Name", sidecar: "Build the change" },
  { kind: "Command", node: poll, name: "poll", label: "Result", from: "success", to: "Bad Name" },
  { kind: "Human decision", node: humanDecision, name: "human-decision", label: "Choice", from: "yes", to: "Yes" },
];

it.each(namedResults)("shows a plain error under an invalid $kind result row", async ({ node, name, label, from, to, sidecar }) => {
  stubNode(node, { sidecar });
  const user = renderNode(name);
  const results = await screen.findByRole("region", { name: label === "Choice" ? "Choices" : "Results" });
  const input = within(within(results).getByRole("group", { name: `${label} ${from}` })).getByRole("textbox", { name: label });
  await user.clear(input);
  await user.type(input, to);
  const row = await screen.findByRole("group", { name: `${label} ${to}` });
  expect(await within(row).findByText("Use lowercase letters, digits and underscores, starting with a letter.")).toBeTruthy();
  expect(screen.queryByText(/outcomes\.\d+:/)).toBeNull();
});

it("shows a plain error under a Human review row", async () => {
  stubNode({ ...humanReview, outputs: { approved: "spec" } });
  renderNode("human-review");
  const results = await screen.findByRole("region", { name: "Results" });
  const row = within(results).getByRole("group", { name: "Result approved" });
  expect(await within(row).findByText("Choose feedback or a code review for human input.")).toBeTruthy();
  expect(screen.queryByText(/outputs\.approved:/)).toBeNull();
});

it("shows an invalid Human review result under its read-only row", async () => {
  const node = { ...humanReview, outcomes: ["Bad Name", "changes_requested", "rejected"] };
  stubNode(node);
  renderNode("human-review");
  const results = await screen.findByRole("region", { name: "Results" });
  const row = within(results).getByRole("group", { name: "Result Bad Name" });
  expect(await within(row).findByText("Use lowercase letters, digits and underscores, starting with a letter.")).toBeTruthy();
  expect(screen.queryByText(/outcomes\.0:/)).toBeNull();
});

it("shows a Choices box with one Allow a note switch per choice", async () => {
  stubNode(humanDecision);
  const user = renderNode("human-decision");
  const choices = await screen.findByRole("region", { name: "Choices" });
  expect(within(choices).getByRole("group", { name: "Choice yes" })).toBeTruthy();
  expect(within(choices).getByRole("group", { name: "Choice no" })).toBeTruthy();
  expect(within(choices).getAllByRole("switch", { name: "Allow a note" })).toHaveLength(2);
  expect(within(choices).queryByText(/person can write a note/)).toBeNull();
  expect(screen.queryByRole("region", { name: "Results" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Run" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Wait and check again" })).toBeNull();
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
  const results = await screen.findByRole("region", { name: "Results" });
  expect(within(results).getByRole("group", { name: "Result approved" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result changes_requested" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result rejected" })).toBeTruthy();
  expect(within(results).queryAllByRole("textbox")).toHaveLength(0);
  expect(within(results).queryByRole("button", { name: "Add result" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Run" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Wait and check again" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Inputs" })).toBeNull();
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
  const results = await screen.findByRole("region", { name: "Results" });
  expect(within(results).getByRole("group", { name: "Result approved" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result changes_requested" })).toBeTruthy();
  expect(within(results).getByRole("group", { name: "Result rejected" })).toBeTruthy();
  expect(within(results).queryByRole("button", { name: "Add result" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Choices" })).toBeNull();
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
  { kind: "Agent", node: builder, content: builderRaw, name: "builder", scope: "Run", switchName: "Can edit files", sidecar: "Build the change" },
  { kind: "Command", node: checkCi, content: checkCiRaw, name: "check-ci", scope: "Run", switchName: "Reads only" },
  { kind: "Human decision", node: humanDecision, content: humanDecisionRaw, name: "human-decision", scope: "Choices", row: "Choice yes", switchName: "Allow a note" },
  { kind: "Human review", node: humanReview, content: humanReviewRaw, name: "human-review", scope: "Results", row: "Result approved", switchName: "Allow a note" },
  { kind: "Human report review", node: humanReport, content: humanReportRaw, name: "human-report", scope: "Results", row: "Result approved", switchName: "Allow a note" },
];

it.each(unchanged)("opens an unchanged $kind node without rewriting it", async ({ node, content, name, scope, row, switchName, sidecar }) => {
  stubNode(node, { sidecar, content });
  const user = renderNode(name);
  const region = await screen.findByRole("region", { name: scope });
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

it("animates the wait box open and closed over 150-200 ms", () => {
  const duration: string | undefined = /\.waitPanel \{[^}]*transition: height (\d+)ms/s.exec(editorStyles)?.[1];
  expect(duration).toBeTruthy();
  expect(Number(duration)).toBeGreaterThanOrEqual(150);
  expect(Number(duration)).toBeLessThanOrEqual(200);
  expect(editorStyles).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.waitPanel \{\s*transition: none;\s*\}\s*\}/s);
});

const labelLayout: {
  kind: string; node: unknown; content: string; name: string; sidecar?: string; labels: string[];
}[] = [
  {
    kind: "Agent", node: builder, content: builderRaw, name: "builder", sidecar: "Build the change",
    labels: ["Kind", "Description", "Tags (comma separated)", "Icon", "Node timeout", "Agent session", "Tracker", "Result", "Hands on"],
  },
  {
    kind: "Command", node: checkCi, content: checkCiRaw, name: "check-ci",
    labels: ["Kind", "Description", "Tags (comma separated)", "Icon", "Node timeout", "Account", "Checks", "Check interval", "Wait timeout",
      "Pending exit code", "Required inputs", "Optional inputs", "Script", "Result", "Hands on", "Read it from"],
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
  await screen.findByRole("region", { name: "Node" });
  for (const labelName of labels) {
    const matches: HTMLElement[] = screen.getAllByText(labelName).filter((element) => element.tagName === "LABEL");
    expect(matches.length, labelName).toBeGreaterThan(0);
    for (const label of matches) expect(label.closest(`.${field.field}`), labelName).toBeTruthy();
  }
});
