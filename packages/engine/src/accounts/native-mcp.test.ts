import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { atlassianAccount } from "@pecore/schemas";
import { apiProject } from "../../test/api-project";
import { setTestConfiguration } from "../../test/configuration";
import { shippedTemplates, tempDir } from "../../test/tmp";
import { Engine } from "../main";
import { checkTrackerBridge, setBrowserOpener, setMcpHome, trackerBridgeTool, trackerBridgeTools, trackerIdentity } from "./native-mcp";
import * as jira from "./jira";
import * as atlassian from "./atlassian";
import * as forges from "./forges";
import { TrackerMcpAuthError, TrackerMcpUnavailableError, trackerServers } from "./tracker-mcp";

const original = { ...trackerServers.atlassian };
const originalLinear = { ...trackerServers.linear };
let server: Server | undefined;

afterEach(async () => {
  setBrowserOpener(() => undefined);
  vi.restoreAllMocks();
  trackerServers.atlassian.url = original.url;
  trackerServers.atlassian.listUrl = original.listUrl;
  trackerServers.atlassian.authHost = original.authHost;
  trackerServers.linear.url = originalLinear.url;
  trackerServers.linear.authHost = originalLinear.authHost;
  trackerServers.linear.readUrl = originalLinear.readUrl;
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve());
  server = undefined;
});

beforeEach(() => {
  vi.spyOn(jira, "activeJiraAccount").mockResolvedValue(null);
});

afterAll(async () => { server?.closeAllConnections(); await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve()); });

function json(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function rpc(id: unknown, result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, result });
}

type TokenMode = "ok" | "503" | "invalid_grant" | "network" | "hang";
type StateMode = "ok" | "wrong";

type MockControl = {
  tokenMode: TokenMode;
  stateMode: StateMode;
  hang: boolean;
  tokenRequests: number;
  unauthorized: boolean;
  workspace: string;
  echoRefreshToken: boolean;
  userInfo: Record<string, unknown> | undefined;
  requests: string[];
};

async function mockMcp(): Promise<{ base: string; control: MockControl }> {
  const control: MockControl = { tokenMode: "ok", stateMode: "ok", hang: false, tokenRequests: 0, unauthorized: false, workspace: "workspace-one", echoRefreshToken: false, userInfo: undefined, requests: [] };
  const http = createServer((request, response) => {
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const url = new URL(request.url ?? "/", base);
    if (url.pathname === "/mcp") {
      control.requests.push(`${url.pathname}${url.search}`);
      if (control.hang) return;
      const auth = request.headers.authorization;
      if (control.unauthorized || (auth !== "Bearer test-access" && auth !== "Bearer refreshed-access")) {
        response.writeHead(401, { "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
        response.end();
        return;
      }
      response.setHeader("Content-Type", "application/json");
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (part) => { body += part; });
      request.on("end", () => {
        const message = JSON.parse(body || "{}") as { id?: unknown; method?: string; params?: { name?: string } };
        if (message.id === undefined) {
          response.writeHead(202);
          response.end();
          return;
        }
        if (message.method === "initialize") {
          response.end(rpc(message.id, { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } }));
          return;
        }
        if (message.method === "tools/list") {
          response.end(rpc(message.id, { tools: [
            { name: "atlassianUserInfo", description: "", inputSchema: { type: "object" } },
            { name: "getAccessibleAtlassianResources", description: "", inputSchema: { type: "object" } },
            { name: "forbidden", description: "", inputSchema: { type: "object" } },
          ] }));
          return;
        }
        if (message.method === "tools/call") {
          const name = message.params?.name;
          if (name === "forbidden") {
            response.end(rpc(message.id, { content: [{ type: "text", text: "Permission denied" }], isError: true }));
            return;
          }
          const value = name === "getAccessibleAtlassianResources"
            ? { data: { resources: [{ url: "https://team.atlassian.net", products: [{ id: "jira" }] }] } }
            : name === "whoami"
              ? { data: { user: { email: "alice@example.test" }, workspace: { name: control.workspace } } }
              : { data: control.userInfo ?? { accountId: "alice" } };
          response.end(rpc(message.id, { content: [{ type: "text", text: JSON.stringify(value) }], isError: false }));
          return;
        }
        response.end(rpc(message.id, {}));
      });
      return;
    }
    if (url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      json(response, { resource: `${base}/mcp`, authorization_servers: [base] });
      return;
    }
    if (url.pathname === "/.well-known/oauth-authorization-server" || url.pathname === "/.well-known/openid-configuration") {
      json(response, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
      return;
    }
    if (url.pathname === "/register") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (part) => { body += part; });
      request.on("end", () => {
        json(response, {
          client_id: "test-client",
          client_id_issued_at: 1,
          redirect_uris: (JSON.parse(body) as { redirect_uris: string[] }).redirect_uris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        });
      });
      return;
    }
    if (url.pathname === "/authorize") {
      const redirect = url.searchParams.get("redirect_uri")!;
      const state = control.stateMode === "wrong" ? "wrong-state" : url.searchParams.get("state");
      response.writeHead(302, { Location: `${redirect}?code=test-code${state ? `&state=${encodeURIComponent(state)}` : ""}` });
      response.end();
      return;
    }
    if (url.pathname === "/token") {
      control.tokenRequests++;
      if (control.tokenMode === "network") {
        request.socket.destroy();
        return;
      }
      if (control.tokenMode === "hang") return;
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (part) => { body += part; });
      request.on("end", () => {
        const form = new URLSearchParams(body);
        if (control.tokenMode === "503") {
          response.writeHead(503, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: "temporarily_unavailable" }));
          return;
        }
        if (control.tokenMode === "invalid_grant") {
          const refresh = form.get("refresh_token");
          response.writeHead(400, { "Content-Type": "application/json" });
          response.end(JSON.stringify({
            error: "invalid_grant",
            ...(control.echoRefreshToken && refresh ? { error_description: `Refresh token ${refresh} was rejected.` } : {}),
          }));
          return;
        }
        const refreshed = form.get("grant_type") === "refresh_token";
        json(response, { access_token: refreshed ? "refreshed-access" : "test-access", token_type: "bearer", expires_in: 3600, refresh_token: "test-refresh", scope: "read write" });
      });
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", resolve);
  });
  server = http;
  return { base: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, control };
}

async function fileExists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}

it("reports authentication without opening a browser or registering a client when no tokens exist", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const home = await tempDir();
  setMcpHome(home);
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {})).rejects.toThrow("Sign in to Atlassian");
  expect(await fileExists(join(home, "mcp", "atlassian", "client.json"))).toBe(false);
});

async function login(mock: { base: string }, home: string): Promise<void> {
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.listUrl = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  await checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    onAuthorize: (url) => { if (url) void fetch(url); },
  });
}

it("checks an enabled tracker account once at startup and keeps its state", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  setBrowserOpener(() => undefined);
  await login(mock, home);
  await setTestConfiguration(home, "accounts", { accounts: [{ ...atlassianAccount, site: "team.atlassian.net" }] });
  const site = vi.spyOn(atlassian, "atlassianSite");
  const identity = vi.spyOn(atlassian, "trackerIdentity");
  const engine = await Engine.start({ home, templates: shippedTemplates, discoverTrackers: true });
  try {
    await engine.setupDone;
    await expect.poll(() => engine.accountStates()["atlassian"]).toBe("logged_in");
    expect(site).toHaveBeenCalledTimes(1);
    expect(identity).toHaveBeenCalledTimes(1);
    expect(engine.accountStates()).toEqual({ atlassian: "logged_in" });
  } finally {
    await engine.shutdown();
  }
});

it("stores and announces a tracker login state without Settings mounted", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, call, close } = await apiProject();
  try {
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    let changes: number = 0;
    engine.on("live", (message) => {
      if (message.type === "login.progress") {
        if (message.url) void fetch(message.url);
        if (message.done) done();
      }
      if (message.type === "accounts.states_changed") changes++;
    });
    await engine.startTrackerLogin("atlassian");
    await finished;
    await expect.poll(() => engine.accountStates()["atlassian"]).toBe("logged_in");
    expect(changes).toBeGreaterThan(0);
    expect(await call("getAccountStates")).toEqual({ atlassian: "logged_in" });
  } finally {
    await close();
  }
});

it("logs in through native OAuth, stores secure files and reconnects without a browser", async () => {
  const opened = vi.fn();
  setBrowserOpener(opened);
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  expect(opened).toHaveBeenCalled();
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const clientFile = join(home, "mcp", "atlassian", "client.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  expect(tokens.access_token).toBe("test-access");
  expect(tokens.refresh_token).toBe("test-refresh");
  expect((await stat(tokenFile)).mode & 0o777).toBe(0o600);
  expect((await stat(clientFile)).mode & 0o777).toBe(0o600);
  const client = JSON.parse(await readFile(clientFile, "utf8")) as { redirect_uris: string[] };
  expect(client.redirect_uris[0]).not.toContain(":0/");
  expect((await stat(join(home, "mcp", "atlassian"))).mode & 0o777).toBe(0o700);

  const result = await trackerBridgeTool("atlassian", "atlassian", "getAccessibleAtlassianResources", {});
  expect(result).toEqual({ data: { resources: [{ url: "https://team.atlassian.net", products: [{ id: "jira" }] }] } });
  expect((await trackerBridgeTools("atlassian", "atlassian")).map(({ name }) => name))
    .toEqual(["atlassianUserInfo", "getAccessibleAtlassianResources", "forbidden"]);
});

it("opens the browser for a Linear sign-in and combines user and workspace in the identity", async () => {
  const opened = vi.fn();
  setBrowserOpener(opened);
  const mock = await mockMcp();
  trackerServers.linear.url = `${mock.base}/mcp`;
  trackerServers.linear.authHost = new URL(mock.base).hostname;
  const home = await tempDir();
  setMcpHome(home);
  await checkTrackerBridge("linear", "linear", {
    interactive: true,
    onAuthorize: (url) => { if (url) void fetch(url); },
  });
  expect(originalLinear.authHost).toBe("mcp.linear.app");
  expect(opened).toHaveBeenCalled();
  expect(await trackerIdentity("linear", "linear")).toBe("alice@example.test @ workspace-one");
  mock.control.workspace = "workspace-two";
  expect(await trackerIdentity("linear", "linear")).toBe("alice@example.test @ workspace-two");
  opened.mockClear();
  await trackerBridgeTool("linear", "linear", "list_issues", { limit: 1 });
  expect(opened).not.toHaveBeenCalled();
});

it("lists Atlassian tools from the catalog URL and calls tools on the normal URL", async () => {
  expect(trackerServers.atlassian.url).toBe("https://mcp.atlassian.com/v2/mcp");
  expect(trackerServers.atlassian.listUrl).toBe("https://mcp.atlassian.com/v2/mcp?tools=all");
  setBrowserOpener(() => undefined);
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.listUrl = `${mock.base}/mcp?tools=all`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  const home = await tempDir();
  setMcpHome(home);
  await login(mock, home);
  trackerServers.atlassian.listUrl = `${mock.base}/mcp?tools=all`;
  for (let previous = -1; previous !== mock.control.requests.length;) {
    previous = mock.control.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  mock.control.requests.length = 0;
  expect((await trackerBridgeTools("atlassian", "atlassian")).map(({ name }) => name))
    .toEqual(["atlassianUserInfo", "getAccessibleAtlassianResources", "forbidden"]);
  expect(mock.control.requests).toContain("/mcp?tools=all");
  expect(mock.control.requests).not.toContain("/mcp");
  mock.control.requests.length = 0;
  await trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {});
  expect(mock.control.requests.length).toBeGreaterThan(0);
  expect([...new Set(mock.control.requests)]).toEqual(["/mcp"]);
});

it("uses the Linear read-only endpoint for read calls", async () => {
  expect(trackerServers.linear.readUrl).toBe("https://mcp.linear.app/mcp/readonly");
  setBrowserOpener(() => undefined);
  const mock = await mockMcp();
  trackerServers.linear.url = `${mock.base}/mcp`;
  trackerServers.linear.authHost = new URL(mock.base).hostname;
  const home = await tempDir();
  setMcpHome(home);
  await checkTrackerBridge("linear", "linear", {
    interactive: true,
    onAuthorize: (url) => { if (url) void fetch(url); },
  });
  trackerServers.linear.url = `${mock.base}/full`;
  trackerServers.linear.readUrl = `${mock.base}/mcp`;
  expect((await trackerBridgeTools("linear", "linear", { readOnly: true })).map(({ name }) => name))
    .toEqual(["atlassianUserInfo", "getAccessibleAtlassianResources", "forbidden"]);
  await expect(trackerBridgeTools("linear", "linear")).rejects.toBeTruthy();
});

it("uses the Atlassian email, then the display name, then the account ID as the identity", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const home = await tempDir();
  await login(mock, home);
  mock.control.userInfo = { emailAddress: "alice@example.test", displayName: "Alice", accountId: "account-1" };
  expect(await trackerIdentity("atlassian", "atlassian")).toBe("alice@example.test");
  mock.control.userInfo = { email: "mail@example.test", displayName: "Alice", accountId: "account-1" };
  expect(await trackerIdentity("atlassian", "atlassian")).toBe("mail@example.test");
  mock.control.userInfo = { displayName: "Alice", accountId: "account-1" };
  expect(await trackerIdentity("atlassian", "atlassian")).toBe("Alice");
  mock.control.userInfo = { accountId: "account-1" };
  expect(await trackerIdentity("atlassian", "atlassian")).toBe("account-1");
});

it("refreshes an expired access token and preserves the session", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
  await trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {});
  const refreshed = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  expect(refreshed.access_token).toBe("refreshed-access");
  expect(refreshed.refresh_token).toBe("test-refresh");
});

it("serializes concurrent refreshes and keeps a Check browser-free", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
  mock.control.tokenRequests = 0;
  const [first, second] = await Promise.all([
    trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {}),
    trackerBridgeTool("atlassian", "atlassian", "getAccessibleAtlassianResources", {}),
  ]);
  expect(first).toBeTruthy();
  expect(second).toBeTruthy();
  expect(mock.control.tokenRequests).toBe(1);
});

it("reports a transient refresh failure as unavailable, not logged out", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
  mock.control.tokenMode = "503";
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {})).rejects.toBeInstanceOf(TrackerMcpUnavailableError);
  mock.control.tokenMode = "network";
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {})).rejects.toBeInstanceOf(TrackerMcpUnavailableError);
});

it("reports a revoked refresh token as authentication required", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
  mock.control.tokenMode = "invalid_grant";
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {})).rejects.toBeInstanceOf(TrackerMcpAuthError);
});

it("keeps tokens out of refresh error messages", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
  mock.control.tokenMode = "invalid_grant";
  mock.control.echoRefreshToken = true;
  const raw: Response = await fetch(`${mock.base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "test-refresh" }),
  });
  expect(await raw.text()).toContain("test-refresh");
  const error: unknown = await trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {}).catch((value: unknown) => value);
  expect(error).toBeInstanceOf(TrackerMcpAuthError);
  const text: string = error instanceof Error ? `${error.message} ${String(error.cause ?? "")}` : String(error);
  expect(text).not.toContain("test-access");
  expect(text).not.toContain("test-refresh");
});

it("leaves credentials in place when a refresh times out", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  const tokenFile = join(home, "mcp", "atlassian", "tokens.json");
  const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
  const expired: string = JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n";
  await writeFile(tokenFile, expired, { mode: 0o600 });
  mock.control.tokenRequests = 0;
  mock.control.tokenMode = "hang";
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {}, { timeoutMs: 500 })).rejects.toBeInstanceOf(TrackerMcpUnavailableError);
  expect(mock.control.tokenRequests).toBe(1);
  expect(await readFile(tokenFile, "utf8")).toBe(expired);
});

it("treats a 401 after successful authentication as a login requirement", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  mock.control.unauthorized = true;
  await expect(trackerBridgeTool("atlassian", "atlassian", "atlassianUserInfo", {})).rejects.toBeInstanceOf(TrackerMcpAuthError);
});

it("rejects a callback whose state does not match", async () => {
  const mock = await mockMcp();
  mock.control.stateMode = "wrong";
  const home = await tempDir();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  await expect(checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    onAuthorize: (url) => { if (url) void fetch(url); },
  })).rejects.toThrow("state did not match");
});

it("shows a provider error as escaped text on the callback page", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  let page: Promise<Response> | undefined;
  const check = checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    onAuthorize: (url) => {
      const callback = new URL(new URL(url ?? "").searchParams.get("redirect_uri") ?? "");
      callback.searchParams.set("error", "<script>alert(1)</script>");
      page = fetch(callback);
    },
  });
  await expect(check).rejects.toThrow("OAuth error");
  const response: Response = await page!;
  const body: string = await response.text();
  expect(response.status).toBe(400);
  expect(response.headers.get("content-type")).toContain("text/html");
  expect(body).toContain("Authorization failed");
  expect(body).toContain("&#60;script&#62;");
  expect(body).not.toContain("<script>");
});

it("cancels an interactive sign-in", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  let stop: (() => Promise<void>) | undefined;
  await expect(checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    onStart: (value) => { stop = value; },
    onAuthorize: () => { void stop?.(); },
  })).rejects.toThrow(/cancelled/i);
});

it("keeps tool refusals distinct from connection errors", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  await login(mock, home);
  await expect(trackerBridgeTool("atlassian", "atlassian", "forbidden", {})).rejects.toThrow("tool refused");
});

it("keeps a sign-in timeout distinct", async () => {
  const mock = await mockMcp();
  const home = await tempDir();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  await expect(checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    timeoutMs: 50,
  })).rejects.toThrow("Sign-in to Atlassian timed out.");
});

it("times out a token exchange that stops responding", async () => {
  const mock = await mockMcp();
  mock.control.tokenMode = "hang";
  const home = await tempDir();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  trackerServers.atlassian.authHost = new URL(mock.base).hostname;
  setMcpHome(home);
  await expect(checkTrackerBridge("atlassian", "atlassian", {
    interactive: true,
    timeoutMs: 500,
    onAuthorize: (url) => { if (url) void fetch(url); },
  })).rejects.toBeInstanceOf(TrackerMcpUnavailableError);
  expect(mock.control.tokenRequests).toBe(1);
  expect(await fileExists(join(home, "mcp", "atlassian", "tokens.json"))).toBe(false);
});

it("creates a tracker account only after sign-in and reports a transient refresh as unknown", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, close } = await apiProject();
  try {
    engine.on("live", (message) => {
      if (message.type === "login.progress" && message.url) void fetch(message.url);
    });
    expect(await engine.startTrackerLogin("atlassian")).toBe("tool:atlassian");
    await expect.poll(() => engine.global().accounts.accounts.find((account) => account.id === "atlassian"))
      .toMatchObject({ kind: "service", service: "Atlassian", tool: "atlassian", user: "alice", site: "team.atlassian.net" });
    const opened = vi.fn();
    setBrowserOpener(opened);
    expect(await engine.recheckAccount("atlassian")).toBe("logged_in");
    expect(opened).not.toHaveBeenCalled();
    setBrowserOpener(null);
    const tokenFile = join(engine.opts.home, "mcp", "atlassian", "tokens.json");
    const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
    await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
    mock.control.tokenMode = "503";
    expect(await engine.recheckAccount("atlassian")).toBe("unknown");
  } finally {
    await close();
  }
});

it("does not create a tracker account when sign-in fails", async () => {
  const mock = await mockMcp();
  mock.control.stateMode = "wrong";
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, close } = await apiProject();
  try {
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    engine.on("live", (message) => {
      if (message.type !== "login.progress") return;
      if (message.url) void fetch(message.url);
      if (message.done) done();
    });
    await engine.startTrackerLogin("atlassian");
    await finished;
    expect(engine.global().accounts.accounts.some((account) => account.id === "atlassian")).toBe(false);
  } finally {
    await close();
  }
});

it("does not create a Jira account when the login cannot reach a Jira site", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, close } = await apiProject();
  try {
    setBrowserOpener(() => undefined);
    vi.spyOn(atlassian, "atlassianSite").mockResolvedValue(null);
    const texts: string[] = [];
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    engine.on("live", (message) => {
      if (message.type !== "login.progress") return;
      if (message.url) void fetch(message.url);
      texts.push(message.text);
      if (message.done) done();
    });
    await engine.startTrackerLogin("atlassian");
    await finished;
    expect(texts.join("\n")).toContain("cannot access a Jira site");
    expect(engine.global().accounts.accounts.some((account) => account.id === "atlassian")).toBe(false);
  } finally {
    await close();
  }
});

it("does not create a tracker account when sign-in is cancelled", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, close } = await apiProject();
  try {
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    const texts: string[] = [];
    engine.on("live", (message) => {
      if (message.type !== "login.progress") return;
      texts.push(message.text);
      if (message.done) done();
    });
    await engine.startTrackerLogin("atlassian");
    const runner = (engine as unknown as { loginRunner: { stopAll(): Promise<void> } }).loginRunner;
    await runner.stopAll();
    await finished;
    expect(texts.join("\n")).toMatch(/cancelled/i);
    expect(engine.global().accounts.accounts.some((account) => account.id === "atlassian")).toBe(false);
  } finally {
    await close();
  }
});

it("signs in again to an existing tracker account without changing its id", async () => {
  const mock = await mockMcp();
  trackerServers.atlassian.url = `${mock.base}/mcp`;
  const { engine, close } = await apiProject();
  try {
    const accounts = engine.global().accounts.accounts;
    engine.configuration.write({ accounts: { accounts: [...accounts, { ...atlassianAccount, user: "Old identity" }] } });
    await engine.reloadGlobal();
    let done: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    engine.on("live", (message) => {
      if (message.type !== "login.progress") return;
      if (message.url) void fetch(message.url);
      if (message.done) done();
    });
    expect(await engine.startAccountLogin("atlassian")).toBe("tool:atlassian");
    await finished;
    const tracker = engine.global().accounts.accounts.filter((account) => account.id === "atlassian");
    expect(tracker).toHaveLength(1);
    expect(tracker[0]).toMatchObject({ id: "atlassian", user: "alice", site: "team.atlassian.net" });
  } finally {
    await close();
  }
});

it("discovers and refreshes a stored Atlassian MCP session without a browser", async () => {
  vi.spyOn(forges, "discoverForgeAccounts").mockResolvedValue([]);
  const mock = await mockMcp();
  const { engine, close } = await apiProject();
  try {
    setBrowserOpener(() => undefined);
    await login(mock, engine.opts.home);
    const opened = vi.fn();
    setBrowserOpener(opened);
    await engine.discoverAccounts();
    expect(opened).not.toHaveBeenCalled();
    expect(engine.global().accounts.accounts.find((account) => account.id === "atlassian"))
      .toMatchObject({ kind: "service", service: "Atlassian", tool: "atlassian", user: "alice", site: "team.atlassian.net" });
    const accounts = engine.global().accounts.accounts;
    engine.configuration.write({ accounts: { accounts: accounts.map((account) =>
      account.id === "atlassian" && account.kind === "service" ? { ...account, user: "Old identity", site: "old.atlassian.net" } : account) } });
    await engine.reloadGlobal();
    await engine.discoverAccounts();
    expect(engine.global().accounts.accounts.find((account) => account.id === "atlassian"))
      .toMatchObject({ user: "alice", site: "team.atlassian.net" });
  } finally {
    await close();
  }
});

it("discovers a stored Linear MCP session without a browser", async () => {
  vi.spyOn(forges, "discoverForgeAccounts").mockResolvedValue([]);
  const mock = await mockMcp();
  const { engine, close } = await apiProject();
  try {
    setBrowserOpener(() => undefined);
    trackerServers.linear.url = `${mock.base}/mcp`;
    trackerServers.linear.authHost = new URL(mock.base).hostname;
    setMcpHome(engine.opts.home);
    await checkTrackerBridge("linear", "linear", {
      interactive: true,
      onAuthorize: (url) => { if (url) void fetch(url); },
    });
    const opened = vi.fn();
    setBrowserOpener(opened);
    await engine.discoverAccounts();
    expect(engine.global().accounts.accounts.find((account) => account.id === "linear"))
      .toMatchObject({ kind: "service", service: "Linear", tool: "linear", user: "alice@example.test @ workspace-one" });
    expect(opened).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("keeps an existing tracker account when discovery hits a transient failure", async () => {
  vi.spyOn(forges, "discoverForgeAccounts").mockResolvedValue([]);
  const mock = await mockMcp();
  const { engine, close } = await apiProject();
  try {
    setBrowserOpener(() => undefined);
    await login(mock, engine.opts.home);
    const accounts = engine.global().accounts.accounts;
    engine.configuration.write({ accounts: { accounts: [...accounts, { ...atlassianAccount, user: "Old identity", site: "old.atlassian.net" }] } });
    await engine.reloadGlobal();
    const tokenFile = join(engine.opts.home, "mcp", "atlassian", "tokens.json");
    const tokens = JSON.parse(await readFile(tokenFile, "utf8")) as { access_token: string; refresh_token: string };
    await writeFile(tokenFile, JSON.stringify({ ...tokens, access_token: "invalid-access" }, null, 2) + "\n", { mode: 0o600 });
    mock.control.tokenMode = "503";
    const opened = vi.fn();
    setBrowserOpener(opened);
    await engine.discoverAccounts();
    expect(engine.global().accounts.accounts.find((account) => account.id === "atlassian"))
      .toMatchObject({ user: "Old identity", site: "old.atlassian.net" });
    expect(opened).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("creates no tracker account when credentials are missing or revoked", async () => {
  vi.spyOn(forges, "discoverForgeAccounts").mockResolvedValue([]);
  const mock = await mockMcp();
  const { engine, close } = await apiProject();
  try {
    const opened = vi.fn();
    setBrowserOpener(opened);
    await engine.discoverAccounts();
    expect(engine.global().accounts.accounts.some((account) => account.kind === "service")).toBe(false);
    setBrowserOpener(() => undefined);
    await login(mock, engine.opts.home);
    mock.control.unauthorized = true;
    setBrowserOpener(opened);
    await engine.discoverAccounts();
    expect(engine.global().accounts.accounts.some((account) => account.kind === "service")).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});
