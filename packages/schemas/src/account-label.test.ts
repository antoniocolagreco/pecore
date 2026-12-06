import { describe, expect, it } from "vitest";
import { activeJiraAccountLabel, accountLabel } from "./account-label";
import type { ForgeAccount, ServiceAccount } from "./accounts";

const author = { name: "Alice", email: "alice@example.test" };

describe("accountLabel", () => {
  it("labels a forge account with its provider, CLI, user and host", () => {
    const github: ForgeAccount = { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "alice", author };
    const gitlab: ForgeAccount = { id: "glab-alice", kind: "forge", forge: "gitlab", tool: "glab", host: "gitlab.com", user: "alice", author };
    const codecommit: ForgeAccount = { id: "aws-alice", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-west-1.amazonaws.com", user: "alice", awsProfile: "work", author };
    const git: ForgeAccount = { id: "git-alice", kind: "forge", forge: "git", tool: "git", host: "git.example.com", user: "alice", author };
    const bitbucket: ForgeAccount = { id: "git-bitbucket-org", kind: "forge", forge: "bitbucket", tool: "git", host: "bitbucket.org", user: "alice", author };
    expect(accountLabel(github)).toBe("GitHub · CLI · alice · github.com");
    expect(accountLabel(gitlab)).toBe("GitLab · CLI · alice · gitlab.com");
    expect(accountLabel(bitbucket)).toBe("Bitbucket · Git credentials · alice · bitbucket.org");
    expect(accountLabel(codecommit)).toBe("AWS CodeCommit · CLI · alice · git-codecommit.eu-west-1.amazonaws.com");
    expect(accountLabel(git)).toBe("Private Git server · CLI · alice · git.example.com");
  });

  it("labels a CodeCommit account by its username or AWS profile", () => {
    const user: ForgeAccount = { id: "aws-alice", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-west-1.amazonaws.com", user: "alice", awsProfile: "work", author };
    const profile: ForgeAccount = { id: "aws-work", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-west-1.amazonaws.com", user: "", awsProfile: "work", author };
    expect(accountLabel(user)).toBe("AWS CodeCommit · CLI · alice · git-codecommit.eu-west-1.amazonaws.com");
    expect(accountLabel(profile)).toBe("AWS CodeCommit · CLI · work · git-codecommit.eu-west-1.amazonaws.com");
  });

  it("labels a Jira account with its technology, email and site", () => {
    const mcp: ServiceAccount = { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice@example.com", site: "acme.atlassian.net" };
    const cli: ServiceAccount = { id: "jira-alice", kind: "service", service: "Jira", tool: "acli", user: "alice@example.com", site: "acme.atlassian.net" };
    expect(accountLabel(mcp)).toBe("Jira · MCP · alice@example.com · acme.atlassian.net");
    expect(accountLabel(cli)).toBe("Jira · CLI · alice@example.com · acme.atlassian.net");
  });

  it("labels a Linear account with its email and workspace as separate parts", () => {
    const combined: ServiceAccount = { id: "linear", kind: "service", service: "Linear", tool: "linear", user: "alice@example.com @ Acme" };
    const separate: ServiceAccount = { id: "linear", kind: "service", service: "Linear", tool: "linear", user: "alice@example.com", site: "Acme" };
    expect(accountLabel(combined)).toBe("Linear · MCP · alice@example.com · Acme");
    expect(accountLabel(separate)).toBe("Linear · MCP · alice@example.com · Acme");
  });

  it("labels the active Jira login with its site", () => {
    expect(activeJiraAccountLabel("acme.atlassian.net")).toBe("Jira · CLI · active login · acme.atlassian.net");
  });

  it("leaves out a part that is not known", () => {
    const forge: ForgeAccount = { id: "gh-alice", kind: "forge", forge: "github", tool: "gh", host: "github.com", user: "", author };
    const service: ServiceAccount = { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "alice@example.com" };
    const placeholder: ServiceAccount = { id: "atlassian", kind: "service", service: "Atlassian", tool: "atlassian", user: "Atlassian account", site: "acme.atlassian.net" };
    expect(accountLabel(forge)).toBe("GitHub · CLI · github.com");
    expect(accountLabel(service)).toBe("Jira · MCP · alice@example.com");
    expect(accountLabel(placeholder)).toBe("Jira · MCP · acme.atlassian.net");
    expect(activeJiraAccountLabel(null)).toBe("Jira · CLI · active login");
  });
});
