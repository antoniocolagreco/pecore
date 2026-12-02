# Protected mode sandbox feasibility

Status: investigation only. No sandbox backend is implemented. The coordinator chooses a backend after live verification on Linux and macOS.

This report separates **proven** facts (read from the current checkout or observed on this Linux machine) from **hypotheses** that still need a live test. Paths are relative to the repository.

## 1. What the current code proves

### Launch path

- **Proven:** every connector is started by `AgentServices.resolve` and `startSession` with `argv`, `env` and `cwd` (`packages/agents/src/session.ts`, `packages/agents/src/connectors.ts`).
- **Proven:** the engine starts a connector through `spawnFor` (`packages/engine/src/accounts/agents.ts`) and `spawnAs` (`packages/engine/src/runners/process.ts`). Every child is detached and its pid is used as the process-group id.
- **Proven:** `spawnAs` starts the program directly as the app user. After removing the second-user code there is no `sudo`, no `setsid` wrapper and no pid line.
- **Proven:** stop sends `SIGTERM` to the group, waits up to 5 seconds, then sends `SIGKILL`. Linux additionally kills processes carrying `PECORE_JOB_ID` from `/proc/<pid>/environ`.
- **Proven:** before killing a harness, `waitForHarnessIdle` watches `.oauth_refresh.lock*`, `.claude.json.tmp*` and `.credentials.json.tmp*` in `PECORE_HARNESS_WATCH_DIR` for up to about 4 seconds. Default Claude Code logins also watch for `.claude.json.tmp*` in the user's home. `PECORE_HARNESS_CONFIG_DIR` remains the fallback for login commands started outside an ACP session.
- **Proven:** an ACP session sets `PECORE_HARNESS_WATCH_DIR` for both login kinds: the managed config directory, or the effective default directory (`~/.claude`, `~/.codex`, `~/.pi/agent`, or the OpenCode data directory under the home). It never sets the harness's own config variable for a default login, so the user's login is not redirected.

### Connector commands and environment

| Harness | Connector | Config directory variable | Default login location | Managed login location | Session mode override |
|---|---|---|---|---|---|
| Claude Code | `claude-agent-acp` | `CLAUDE_CONFIG_DIR` | user's Claude Code default | `PECORE_HOME/harness/<app user>/<account>/` | `mode=bypassPermissions` |
| Codex | `codex-acp` | `CODEX_HOME` | user's `~/.codex` | `PECORE_HOME/harness/<app user>/<account>/` | `mode=agent-full-access` |
| OpenCode | native `opencode acp` | none in the connector | user's XDG config/data/state | not selected by an environment variable | `mode=build` |
| Pi | `pi-acp` | `PI_CODING_AGENT_DIR` | user's `~/.pi/agent` | `PECORE_HOME/harness/<app user>/<account>/` | model and `thought_level` |

- **Proven:** for a managed login, `connectorProcess` sets the connector's `configDirEnv`; for the first account it deliberately leaves the variable unset so the existing login is reused.
- **Proven:** Codex writes `cli_auth_credentials_store = "file"` into a managed config directory.
- **Proven:** Pi provider discovery reads `auth.json` from the default path for a default login and from the managed config directory otherwise.
- **Proven:** OpenCode has no `configDirEnv`, so PE/CORE cannot point a second OpenCode account at another login through the connector file.
- **Proven:** login checks and model probes can start connector processes (`session/new` with no prompt). In Protected mode every ACP probe now uses the fail-closed spawn and starts no session while no backend exists. Read-only metadata commands that do not start an ACP session, such as `--version`, `opencode models` and `opencode auth list`, may still run. Explicit login also stays outside the ACP guard because it runs the harness's own login command.
- **Proven:** Claude Code and Codex sessions get full permission inside the harness. The sandbox, not ACP permissions, is the only boundary in protected mode.
- **Proven:** `ENABLE_CLAUDEAI_MCP_SERVERS=false`, `strictMcpConfig`, `OPENCODE_DISABLE_CLAUDE_CODE=1` and `DISABLE_AUTOUPDATER=1` are already set by connector files or environment.

### Files and worktrees

- **Proven:** a job worktree is `PECORE_HOME/projects/<id>/work/<job>/`; the shared bare repository is `PECORE_HOME/projects/<id>/repo.git/`.
- **Proven:** Git worktree metadata and objects live under `repo.git/`, not inside `work/<job>/`. The worktree's `.git` is a pointer to `repo.git/worktrees/<job>/`.
- **Proven:** harnesses run with `cwd` set to the job worktree for job nodes and to `PECORE_HOME/chats/<chat>/` for chats.
- **Proven:** Git and file operations run as the app user and reject symlinked parents.
- **Proven:** account Commands run as the app user outside any connector sandbox. In protected mode a Command with an account is already limited to Files Access `none`.

### Packaging

- **Proven:** the app ships adapters and a Node runtime under `PECORE_HOME/adapters/`; the harness itself is installed by the user.
- **Proven:** there is no sandbox helper in the app today and no build step that produces one.
- **Proven on this Linux machine:** `bwrap` 0.13.1 is installed at `/usr/bin/bwrap`; `claude`, `codex`, `opencode`, `pi` and Node are on `PATH`.
- **Proven:** this checkout is on Linux. macOS behaviour below is not observed here.
- **Proven:** the schema no longer stores an OS user per attempt and no migration is included, so project databases must be recreated (`projects/*/pecore.db`). Existing default and app-user managed logins under `harness/<app user>/` stay intact. Old `harness/pecore-agent/` logins and the old OS user, sudoers rule and ACLs are outside this change: they are not adopted, moved, removed or accessed.

## 2. Candidate backends

No backend is selected or implemented.

| Backend | Platform | Packaging without manual install | Main advantage | Main obstacle |
|---|---|---|---|---|
| bubblewrap (`bwrap`) | Linux | Must ship a binary or rely on the package. A setuid copy inside the app is a security and packaging problem. | Mature mount, pid, IPC and network namespaces; bind-mount allowlist. | Needs unprivileged user namespaces or a privileged helper. AppImage and older distributions may disable user namespaces. |
| Landlock helper | Linux | Can ship a normal executable built per architecture; no root, no setuid. | Path allowlist enforced by the kernel. | Kernel version and ABI vary. Network control is recent; filesystem rules need careful parent-directory handling. |
| `sandbox-exec` (Seatbelt) | macOS | Built into macOS; nothing to install. | File read/write allowlist and process restrictions without admin. | Deprecated API, profile syntax is undocumented and can change. Keychain, Mach services and loopback need explicit rules. |
| App Sandbox / hardened runtime | macOS | Built into the app. | Strong OS support. | It sandboxes the whole app, not one child tree with different paths per job. |
| Container per agent | Linux and macOS | Requires a runtime; excluded by the product non-goal for agents. | Strong boundary. | Login, ownership and packaging change the product. |

**Hypothesis:** a shipped Landlock helper is the only Linux option that can satisfy “no manual install” without depending on a setuid `bwrap`. It must be verified on the oldest supported kernel and must fail closed when Landlock is unavailable.

**Hypothesis:** macOS `sandbox-exec` can allow the Keychain, the harness config directory, the worktree and outbound network while denying the rest of the home. It is the smallest no-install option, but its deprecation is a release risk.

## 3. Per-harness feasibility

### Claude Code

- **Proven:** the adapter is run by the shipped Node; the harness binary is the user's `claude`. The connector loads the user's Claude Code settings, plugins and hooks.
- **Proven:** a managed login writes its own config directory. On macOS the connector creates and unlocks `~/Library/Keychains/pecore.keychain-db` for that managed login before login and every start.
- **Proven:** the default login may use `CLAUDE_CONFIG_DIR` from the user's environment, or Claude Code's default paths and the login Keychain.
- **Hypothesis:** a sandbox that read-write mounts only the config directory is not enough on macOS; Claude Code needs the login Keychain or the managed keychain, `securityd` Mach lookups and possibly `~/.claude.json`.
- **Hypothesis:** hooks and plugins may execute binaries outside the worktree. They must either be readable inside the sandbox or disabled by the connector; otherwise a real session fails.
- **Verification:** start a real session with Protected mode on, resume it, let its token refresh, write a file in the worktree, and prove a read of a path outside the allowed list fails.

### Codex

- **Proven:** `CODEX_HOME` points at the managed login. The default login uses `~/.codex` and `auth.json`.
- **Proven:** a managed login writes `config.toml` with file credential storage.
- **Hypothesis:** Codex may read settings from parent folders or the user's home despite `CODEX_HOME`. The old protected design added `project_root_markers = []` for this reason. This needs a live test before deciding whether the sandbox must deny the parent folders or the connector must set the marker again.
- **Hypothesis:** Codex writes temporary files outside `CODEX_HOME`; the allowed temporary directory must be writable.
- **Verification:** same four checks as Claude Code, plus a login refresh without a second login.

### OpenCode

- **Proven:** the connector has no config directory variable. A first account uses the user's existing OpenCode service and XDG paths.
- **Proven:** login and model listing use `--standalone` to avoid sharing a port; ACP mode is `opencode acp`.
- **Hypothesis:** `opencode acp` starts or contacts a local server and writes session data to XDG data/state directories. The sandbox must allow loopback and read-write access to the same XDG directories, or set `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` to bound paths.
- **Hypothesis:** binding only the worktree breaks login reuse because OpenCode stores auth outside the worktree.
- **Verification:** run a real ACP session, confirm it reuses the existing login without a new device flow, refresh credentials, write a file and test a denied path outside the worktree.

### Pi

- **Proven:** `PI_CODING_AGENT_DIR` points at a managed login; a default login uses `~/.pi/agent/auth.json`.
- **Proven:** Pi login uses a pseudo-terminal (`script`) and may need `/dev/pts`; the ACP session itself runs through `pi-acp`.
- **Proven:** Pi reports no identity and its provider names come from `auth.json`.
- **Hypothesis:** `pi-acp` may execute `pi` through a shell and may need `/bin/sh`, `/dev`, `/proc` and temporary files inside the sandbox. Login can stay outside the sandbox because it only changes credentials.
- **Verification:** run a real session with a provider login, refresh it, write in the worktree and prove a denied read.

## 4. Required sandbox contract

A chosen backend must give every protected connector process tree:

- **Read-write:** the job worktree, the chat directory for the Assistant or Project Manager, the current account's harness config and login directory, and a private temporary directory.
- **Read-only:** the shipped adapters and Node runtime, the harness binary and its shared libraries, `/usr`, `/bin`, `/lib`, `/etc` where required, and `/dev` entries needed by the harness.
- **Denied:** the rest of `PECORE_HOME` (including `chats.db`, project databases, other projects and the tracker MCP tokens), the user's home and dotfiles, other harness logins, forge credentials, SSH sockets and unrelated system paths.
- **Network:** outbound network and loopback stay available, because all four harnesses need them and job services publish on loopback.
- **Signals:** the sandbox must not prevent `SIGTERM` or `SIGKILL` to the process group. If the wrapper forks before executing the harness, the engine must capture the real group id.
- **Fail closed:** a missing sandbox binary, an unavailable kernel feature, a profile parse error or a mount error must end the node or chat with `SANDBOX_UNAVAILABLE` before a prompt is sent. Auto-start checks and probes that would start an ACP session fail the same way. There is no fallback to a direct app-user session. Explicit login and read-only version and provider metadata commands are exempt because they do not start an ACP session.

## 5. Credentials and refresh

- The same login directory must be mounted read-write in both modes. Copying tokens is not acceptable: a second copy invalidates the refresh token.
- For a first account the mount list must include the harness default paths, not only `PECORE_HOME/harness/...`.
- The engine passes `PECORE_HARNESS_WATCH_DIR` for a default login so `waitForHarnessIdle` can protect its refresh before a stop. This is a watch path only: the connector's own config variable stays unset, so the user's login is not overridden. The wait covers only the lock and temporary-file names above; it is not a general credential protection mechanism.
- On macOS, Claude Code needs Keychain access. The sandbox must allow the keychain file and the `securityd` Mach service, or the managed keychain flow. This is unverified.
- Stale temp files from a failed refresh must remain writable only inside the mounted config directory.

## 6. Worktrees and Git

- The worktree alone is not enough for Git. The harness may run `git` commands, which need the linked `repo.git/worktrees/<job>/` metadata and object/ref writes under `repo.git/`.
- Two possible contracts need live testing:
  1. Mount the job worktree and the whole project `repo.git` read-write. This matches the old second-user access but lets a prompt-injected agent touch other worktrees and refs in the same project.
  2. Mount the job worktree, `repo.git/worktrees/<job>/`, `repo.git/objects/`, `repo.git/refs/` and the packed refs read-write, while leaving `config`, `hooks/` and `info/` read-only. This is narrower but needs a real Git and harness test.
- Ignored files and `.pecore/` keep their current rules. The files hash is computed by the engine after the process ends, not by the sandbox.
- The sandbox must not expose the project folder or another job's worktree.

## 7. Packaging and no manual install

- **Linux:** depending on `bwrap` being installed breaks “no manual install”. Shipping a setuid helper inside an AppImage is not acceptable. A Landlock helper built for the shipped architectures is the most promising no-install route, but it must be verified against the minimum kernel and must report `SANDBOX_UNAVAILABLE` when the kernel lacks the feature.
- **macOS:** `sandbox-exec` is present on current macOS and needs no installation. The coordinator must accept its deprecation risk or choose another signed helper.
- No backend should require the user to install an administrator helper, change sudoers, or log in again.

## 8. Live verification checklist for the coordinator

Run each check on Linux and macOS, for every harness, with a real login:

1. Turn Protected mode on. Confirm no password prompt, no second login and the same account appears in the session.
2. Start a job agent session and a chat session. Confirm both use the sandbox and the same config directory as normal mode.
3. Write a file in the worktree and confirm the change is visible to the engine and the files hash.
4. Try to read a file outside the allowed paths (for example the user's home, `PECORE_HOME/chats.db`, another project, another harness login) and confirm the read is denied. Record the exact error and exit path.
5. Force or wait for a credential refresh, then stop and restart. Confirm the same login still works and no second login appears.
6. Kill the app during a session. Confirm the sandbox process tree is gone after restart and no unrelated process was killed.
7. Run a session with the sandbox binary or kernel feature unavailable. Confirm the node fails with `SANDBOX_UNAVAILABLE` and no direct session starts.
8. Repeat with Protected mode off and confirm the existing app-user path is unchanged.

## 9. Open questions

- Which Linux sandbox can ship with the app without a setuid helper and still work on the supported distributions and kernels?
- Does unprivileged user namespace creation work in the AppImage and on the supported distributions?
- Can macOS `sandbox-exec` allow the Claude Code Keychain, `securityd`, loopback and the harness config without allowing the rest of the home?
- Can the sandbox mount only the selected account's login directory, or does a harness read sibling logins in `PECORE_HOME/harness/<app user>/`?
- Does OpenCode write outside its XDG paths or require a shared local service socket?
- Does Codex read parent-folder settings unless `project_root_markers = []` is set, and should the connector keep that setting for every managed login?
- Does Pi's adapter need `/dev/pts` or a shell inside the session sandbox?
- Does the OpenCode XDG data directory always contain the refresh wait files, or does OpenCode use another path?
- Which narrower `repo.git` mount still lets the harness run Git without exposing every worktree?
