import { describe, expect, it } from "vitest";
import { codeCommitProfile, ForgeAccount, forgeForHost, forgeHost, withForgeHosts } from "./accounts";
import type { Accounts } from "./accounts";

describe("forge host", () => {
  it("keeps only the host name the forge tools log in to", () => {
    expect(forgeHost("https://gitlab.com/")).toBe("gitlab.com");
    expect(forgeHost(" HTTPS://GitLab.example.com/team/app.git ")).toBe("gitlab.example.com");
    expect(forgeHost("ssh://git@git.example.com:2222/team/app.git")).toBe("git.example.com:2222");
    expect(forgeHost("git@git.example.com")).toBe("git.example.com");
    expect(forgeHost("git@git.example.com:team/app.git")).toBe("git.example.com");
    expect(forgeHost("github.com")).toBe("github.com");
    expect(forgeHost("")).toBe("");
  });

  it("requires an AWS profile for a CodeCommit account and reads it as the profile", () => {
    const account = { id: "aws-work", kind: "forge", forge: "codecommit", tool: "aws", host: "git-codecommit.eu-west-1.amazonaws.com", user: "work", author: { name: "", email: "" } };
    expect(ForgeAccount.safeParse(account).success).toBe(false);
    const parsed = ForgeAccount.parse({ ...account, awsProfile: "work-profile" });
    expect(codeCommitProfile(parsed)).toBe("work-profile");
  });

  it("names the forge of a known host and leaves every other host to Git credentials", () => {
    expect(forgeForHost("github.com")).toBe("github");
    expect(forgeForHost("https://GitHub.com/acme/app.git")).toBe("github");
    expect(forgeForHost("gitlab.com")).toBe("gitlab");
    expect(forgeForHost("https://bitbucket.org/acme/app.git")).toBe("bitbucket");
    expect(forgeForHost("git-codecommit.eu-west-1.amazonaws.com")).toBe("codecommit");
    expect(forgeForHost("git-codecommit.cn-north-1.amazonaws.com.cn")).toBe("codecommit");
    expect(forgeForHost("github.example.com")).toBe("git");
    expect(forgeForHost("git.example.com:2222")).toBe("git");
  });

  it("cleans the host of forge accounts loaded from an accounts file and leaves other accounts alone", () => {
    const file: Accounts = {
      accounts: [
        { id: "glab-me", kind: "forge", forge: "gitlab", host: "https://gitlab.com/", tool: "glab", user: "me", author: { name: "Me", email: "me@example.com" } },
        { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", email: null, maxParallel: 2 },
      ],
    };
    expect(withForgeHosts(file).accounts).toEqual([
      { id: "glab-me", kind: "forge", forge: "gitlab", host: "gitlab.com", tool: "glab", user: "me", author: { name: "Me", email: "me@example.com" } },
      { id: "claude", kind: "model", provider: "anthropic", connector: "claude-code", login: "subscription", email: null, maxParallel: 2 },
    ]);
  });
});
