import { useEffect } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { accountEnabled, accountLabel, appName, forgeForHost, forgeHost, projectIdCandidate } from "@pecore/schemas";
import type { CreationView, CreateProjectBody, ForgeAccount, ProjectManagerIdentity } from "@pecore/schemas";
import { errorText, useAction, useData } from "../api/hooks";
import { call } from "../api/client";
import { useConnected } from "../api/live";
import { AccountLoginOutput, useForgeLogin } from "../components/HarnessLogin";
import { reasonLabel } from "../components/states";
import { ErrorText, Page, ui } from "../components/ui";
import { useViewState } from "../components/useViewState";
import { Button } from "../ds/button";
import { RadioGroup } from "../ds/choice";
import { Alert, Badge, Card, Spinner } from "../ds/feedback";
import type { Tone } from "../ds/feedback";
import { TextField } from "../ds/field";
import { AlertIcon, CheckIcon } from "../ds/icons";
import { Select } from "../ds/select";
import w from "./NewProjectWizard.module.css";

type RepoMode = "existing" | "new" | "local";
type Inputs = { name: string; mode: RepoMode; url: string | null; account: string; folder: string | null; baseBranch: string; pm: ProjectManagerIdentity | null };

const initialInputs: Inputs = { name: "", mode: "local", url: null, account: "", folder: null, baseBranch: "main", pm: null };
const formWidth: number = 680;
const folderIn = (root: string, id: string): string => `${root.replace(/\/+$/, "")}/${id}`;
const tasks: string[] = [
  "Validate project inputs",
  "Check project user",
  "Create project directory, settings, and database",
  "Set up repository",
  "Configure repo.git, check home permissions, and commit definitions",
  "Grant project access in protected mode",
];

function CreationTasks({ creation, pending }: { creation: CreationView | undefined; pending: boolean }) {
  const finished: number = creation?.step ?? 0;
  const report: string | null | undefined = creation?.error;
  const failedStep: number = Number(/^step (\d):/.exec(report ?? "")?.[1]) || finished + 1;
  return (
    <ol className={w.steps}>
      {tasks.map((name, index) => {
        const step: number = index + 1;
        const state: string = report && step === failedStep ? "Failed" :
          step <= finished ? "Done" : !report && step === finished + 1 && (pending || creation) ? "In progress" : "Pending";
        const setup: CreationView["setupJob"] | undefined = step === 4 ? creation?.setupJob : null;
        const tone: Tone = state === "Done" ? "success" : state === "Failed" ? "danger" : state === "In progress" ? "accent" : "neutral";
        return (
          <li key={name} className={w.step} data-state={state}>
            <Badge tone={tone} iconOnly>
              {state === "Done" ? <CheckIcon bold /> : state === "Failed" ? <AlertIcon /> : state === "In progress" ? <Spinner /> : step}
            </Badge>
            <span className={w.stepBody}>
              <span className={w.stepName}>{name}</span>
              <span className={w.stepState}>{state}</span>
              {setup?.waitingReason && <span className={ui.muted}>{reasonLabel(setup.waitingReason)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function NewProjectWizard() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const resume: string | null = params.get("resume");
  const connected: boolean = useConnected();
  const [inputs, setInputs] = useViewState<Inputs>("project.setup.inputs", initialInputs);
  const [creationId, setCreationId] = useViewState("project.setup.creation", resume);
  const restoring: boolean = resume !== null && creationId === resume;
  const accounts = useData(() => call("getAccounts"), [], (m) => (m.type === "login.progress" && m.done) || (m.type === "configuration.changed" && m.kind === "accounts"));
  const forgeLogin = useForgeLogin(() => accounts.reload());
  const settings = useData(() => call("getSettings"), [], (m) => m.type === "configuration.changed" && m.kind === "settings");
  const projectsFolder: string = settings.data?.value.projectsFolder ?? "";
  const creation = useData(
    () => creationId ? call("getCreation", { params: { id: creationId } }) : Promise.resolve(undefined),
    [creationId],
    (m) => !!creationId && (m.type === "project.updated" || m.type === "queue.updated" || m.type === "job.updated") && m.projectId === creationId,
  );
  const forgeAccounts: ForgeAccount[] = (accounts.data?.value.accounts ?? []).filter((account): account is ForgeAccount => account.kind === "forge" && accountEnabled(account));
  const available: ForgeAccount[] = forgeAccounts.filter((account) => inputs.mode !== "new" || account.forge === "github" || account.forge === "gitlab");
  const enteredHost: string = inputs.url?.trim() ? forgeHost(inputs.url) : "";
  const selectedAccount: ForgeAccount | undefined = available.find((entry) => entry.id === inputs.account);
  const account: ForgeAccount | undefined = selectedAccount && (!enteredHost || selectedAccount.host === enteredHost)
    ? selectedAccount
    : available.find((entry) => enteredHost !== "" && entry.host === enteredHost) ?? selectedAccount;
  const branchDelivery: boolean = account?.forge === "git" || account?.forge === "codecommit";
  const newRepoUnavailable: boolean = forgeAccounts.length > 0 && !forgeAccounts.some((entry) => entry.forge === "github" || entry.forge === "gitlab");
  const createRepo: string | null = inputs.mode === "new" && account ? "create-repo" : null;
  const suggestedUrl: string = createRepo && account && inputs.name.trim()
    ? `https://${account.host}/${account.user}/${projectIdCandidate(inputs.name.trim(), 1)}.git`
    : "";
  const repoUrl: string = inputs.url ?? suggestedUrl;
  const host: string = repoUrl.trim() ? forgeHost(repoUrl) : "";
  const hostForge = host ? forgeForHost(host) : null;
  const folder: string = inputs.folder ?? (projectsFolder && folderIn(projectsFolder, projectIdCandidate(inputs.name.trim(), 1)));
  const valid: boolean = !!inputs.name.trim() && !!inputs.baseBranch.trim() && !!folder.trim() &&
    (inputs.mode === "local" || (!!account && !!repoUrl.trim() && (!host || account.host === host)));
  const update = (changes: Partial<Inputs>) => setInputs((current) => ({ ...current, ...changes }));
  useEffect(() => {
    if (inputs.mode === "local") return;
    if (inputs.account && available.some((entry) => entry.id === inputs.account && (!host || entry.host === host))) return;
    const match: ForgeAccount | undefined = available.find((entry) => host && entry.host === host) ?? (inputs.mode === "new" ? available[0] : undefined);
    if (match) update({ account: match.id });
  }, [accounts.data, host, inputs.account, inputs.mode]);
  const loginHosts: string[] = inputs.mode === "new" && !available.length
    ? ["github.com", "gitlab.com"]
    : host && !account && (hostForge === "github" || hostForge === "gitlab") ? [host] : [];
  const loginProgress = forgeLogin.progress;
  const loginRunning: boolean = !!forgeLogin.loginId && !loginProgress?.done;
  const useGit = useAction(async () => {
    await call("ensureForgeAccount", { body: { host } });
    accounts.reload();
  });
  const create = useAction(async () => {
    if (!valid) return;
    const name: string = inputs.name.trim();
    const taken: Set<string> = new Set((await call("listProjects")).map(({ id }) => id));
    const body: CreateProjectBody = {
      project: {
        id: projectIdCandidate(name, 1),
        name,
        repo: inputs.mode === "local" ? null : { url: repoUrl.trim(), account: inputs.account },
        folder: null,
        baseBranch: inputs.baseBranch.trim(),
        createRepo,
        services: null,
        pm: inputs.pm,
        tracker: null,
      },
    };
    for (let index: number = 1; ; index++) {
      const candidate: string = projectIdCandidate(name, index);
      if (taken.has(candidate)) continue;
      body.project.id = candidate;
      body.project.folder = inputs.folder?.trim() ?? folderIn(projectsFolder, candidate);
      try {
        const { id } = await call("createProject", { body });
        setCreationId(id);
        return;
      } catch (error) {
        const message: string = errorText(error);
        if (message === `step 1: project ${candidate} already exists`) continue;
        if (/^step [456]:/.test(message)) setCreationId(candidate);
        throw error;
      }
    }
  });
  const retry = useAction(async (id: string) => {
    try {
      await call("retryCreation", { params: { id } });
      create.clear();
    } finally {
      creation.reload();
    }
  });
  const cancel = useAction(async (id: string) => {
    if (restoring) {
      const view = await call("getProject", { params: { id } });
      const project: typeof view.project = view.project;
      if (!project) throw new Error("Project inputs are unavailable.");
      await call("cancelCreation", { params: { id } });
      setInputs({
        name: project.name,
        mode: project.repo === null ? "local" : project.createRepo ? "new" : "existing",
        url: project.repo?.url ?? null,
        account: project.repo?.account ?? "",
        folder: project.folder,
        baseBranch: project.baseBranch,
        pm: project.pm,
      });
      void navigate("/projects/new", { replace: true });
    } else {
      await call("cancelCreation", { params: { id } });
    }
    setCreationId(null);
    create.clear();
    retry.clear();
  });

  if (creationId && creation.data?.step === 6 && !creation.data.error && !cancel.busy && !retry.busy) {
    return <Navigate to={`/projects/${creationId}`} replace />;
  }
  if (creationId || create.busy) {
    const busy: boolean = create.busy || retry.busy || cancel.busy;
    return (
      <Page title="New project" width={formWidth}>
        <Card padded>
          <h2 className={w.creating}>Creating {creationId ?? inputs.name.trim()}</h2>
          <CreationTasks creation={creationId ? creation.data : undefined} pending={create.busy} />
          <ErrorText error={creation.data?.error ?? creation.error ?? create.error} />
          <ErrorText error={retry.error ?? cancel.error} />
          <Alert tone="accent">A repository created on the forge is left there when you cancel.</Alert>
          <div className={ui.row}>
            <Button disabled={!connected || busy || !creationId || !creation.data} onClick={() => creationId && void cancel.run(creationId)}>Cancel</Button>
            {creation.data?.error && <Button variant="primary" disabled={!connected || busy || !creationId} onClick={() => creationId && void retry.run(creationId)}>Retry</Button>}
            {creation.error && <Button disabled={!connected || busy} onClick={() => void navigate("/projects")}>Back to projects</Button>}
          </div>
        </Card>
      </Page>
    );
  }

  return (
    <Page title="New project" width={formWidth}>
      <Card padded>
        <form className={w.form} onSubmit={(e) => { e.preventDefault(); if (connected && valid) void create.run(); }}>
          <TextField label="Name" required disabled={!connected} value={inputs.name} placeholder="e.g. Space game" autoFocus
            onValueChange={(name) => update({ name })} />
          <RadioGroup
            label="Repository"
            value={inputs.mode}
            disabled={!connected}
            onValueChange={(mode) => update({ mode: mode as RepoMode, url: null })}
            options={[
              { value: "local", label: "Local only", detail: `${appName} keeps the repository on this computer.` },
              { value: "existing", label: "Existing repository", detail: branchDelivery ? "Jobs push branches to this repository." : "Jobs push branches and open pull requests there." },
              { value: "new", label: "New repository", disabled: newRepoUnavailable, detail: `${appName} creates a private repository on GitHub or GitLab.` },
            ]}
          />
          {inputs.mode !== "local" && (
            <div className={w.indent}>
              <Select
                label="Forge account"
                disabled={!connected || available.length === 0}
                value={account?.id ?? null}
                onValueChange={(id) => update({ account: id ?? "", url: null })}
                options={available.map((entry) => ({ value: entry.id, label: accountLabel(entry) }))}
                placeholder="Select an account"
              />
              <TextField label={inputs.mode === "new" ? "New repository URL" : "Repository URL"} required mono disabled={!connected} value={repoUrl}
                placeholder={account ? `https://${account.host}/owner/name.git` : "https://github.com/owner/name.git"} onValueChange={(url) => update({ url })} />
              <ErrorText error={accounts.error} />
              {!!loginHosts.length && <Alert tone="warning" title={loginHosts.length === 1 ? `Log in to ${loginHosts[0]}` : "Log in to a Git host"} actions={<>
                {loginHosts.map((loginHost) => <Button key={loginHost} size="sm" variant="primary" loading={forgeLogin.busy}
                  disabled={!connected || (!!forgeLogin.loginId && loginRunning)} onClick={() => forgeLogin.start(loginHost)}>{loginHost}</Button>)}
              </>}>
                <div className={ui.stack}>
                  <span>The login adds the account; then choose it here.</span>
                  {forgeLogin.loginId && <AccountLoginOutput id={forgeLogin.loginId} progress={loginProgress} running={loginRunning} openUrl />}
                  <ErrorText error={forgeLogin.error} />
                </div>
              </Alert>}
              {inputs.mode === "new" && available.length === 0 && !loginHosts.length && <Alert tone="warning">
                Add a GitHub or GitLab login in <Link to="/settings">Settings</Link>.
              </Alert>}
              {inputs.mode === "existing" && !!host && hostForge === "git" && !account && <Alert tone="warning"
                actions={<Button size="sm" loading={useGit.busy} disabled={!connected || useGit.busy} onClick={() => void useGit.run()}>Use Git credentials</Button>}>
                <div className={ui.stack}>
                  <span>This host uses your Git credentials. No login is needed.</span>
                  <ErrorText error={useGit.error} />
                </div>
              </Alert>}
            </div>
          )}
          <TextField label="Folder" required mono disabled={!connected} value={folder} description="Your copy of the code. Each job's branch is copied here."
            onValueChange={(value) => update({ folder: value })}
            action={<Button disabled={!connected} onClick={() => void window.pecore.pickFolder().then((picked) => picked && update({ folder: picked }))}>Choose…</Button>} />
          <TextField label="Base branch" required mono disabled={!connected} value={inputs.baseBranch} onValueChange={(baseBranch) => update({ baseBranch })} />
          <ErrorText error={create.error} />
          <div className={w.actions}>
            <Button disabled={!connected} onClick={() => void navigate("/projects")}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={!connected || !valid}>Create project</Button>
          </div>
        </form>
      </Card>
    </Page>
  );
}
