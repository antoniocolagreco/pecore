# PE/CORE

PE/CORE (Product Engineering Core) is a desktop software factory. It runs workflows with agent, human, command and repository steps. It uses your existing Claude Code, Codex, OpenCode and Pi logins. Agent steps can also read or update tracker issues when granted access.

Status: in development. The design is in [docs/design.md](docs/design.md) and the UI in [docs/ui-design.md](docs/ui-design.md). Install and first-run instructions come with the first release.

## Run from source on Linux

Requirements: Linux, Node.js 24, pnpm, git.

```sh
pnpm install
pnpm dev
```

## Build and check

```sh
pnpm build
pnpm test
pnpm typecheck
pnpm lint
```

Tests run under Electron's Node, so `better-sqlite3` is built once, for Electron.

## Connect a Git host

In **Settings > Accounts > Git hosting**, add or select the account for your provider. Use **Log in** for GitHub and GitLab, or sign in with their CLI before opening PE/CORE. Install `jq` for GitHub, GitLab, Bitbucket and CodeCommit delivery, and `curl` for Bitbucket.

| Provider | Account setup | What the project can deliver |
|---|---|---|
| GitHub | Install `gh`. Use `gh auth login --hostname github.com --git-protocol https`. For Enterprise, use the same hostname in the CLI, account and repository URL. | Create a private repository or use an existing one. Push and open a PR. |
| GitLab | Install `glab`. Use `glab auth login --hostname gitlab.com --git-protocol https`. For self-managed GitLab, use your server hostname. | Create a private repository or use an existing one. Push and open an MR. |
| Bitbucket Cloud | Install `curl` and `jq`. Create a Bitbucket API token with `read:pullrequest:bitbucket` and `write:pullrequest:bitbucket`, and read/write access to the repository for Git. Store it for `bitbucket.org` with `printf 'protocol=https\nhost=bitbucket.org\nusername=you@example.com\npassword=<token>\n\n' | git credential approve`. A repository access token uses `x-token-auth` as the username. Open the project once to add the account. | Push and open or update a PR. |
| Private Git | Select Git, enter the server hostname and configure SSH or a Git credential helper. Confirm Git can access the repository with `git ls-remote <url>`. | Push a branch to an existing repository. |
| AWS CodeCommit | Install the AWS CLI and `jq`. Select CodeCommit and enter an AWS profile with the repository's region and read and push access. Use the repository's HTTPS clone URL. | Push and open or update a pull request in an existing repository. |

1. In **New project**, choose **Existing repository** or **New repository**. Select the **Forge account**, enter the repository URL and set the base branch, for example `main` or `dev`. A project can have several repositories: add them in the same screen or in the project's settings. Each job works in one repository.
2. In the project's **Workflows** tab, add **Feature to PR** or **Bug Fix to PR**. Run a job with that workflow.
3. The workflow commits and runs **Delivery** with the project account. Delivery opens or updates the PR on GitHub and Bitbucket, the MR on GitLab and the pull request on CodeCommit, then reads its state. On private Git it verifies the pushed branch.

Use the supplied Repository nodes as they are. They select the project's Git hosting account. For a custom Repository node, select **Project account** or a specific account and supply a shell script. The script runs in an empty directory with inputs as JSON on stdin. In Project Manager chat, actions that write to the host ask for confirmation.

If a job stops at a Repository node, open that node's attempt log in **Jobs**. Check the CLI is on the app's `PATH`, the account matches the repository host and can push, and the base branch exists. After updating PE/CORE, start a new job or use **Restart** on an existing job to use the latest scripts. Existing jobs otherwise keep the scripts saved at creation.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
