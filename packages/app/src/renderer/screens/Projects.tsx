import { appName } from "@pecore/schemas";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ProjectManagerAvatar } from "../ds/project-manager";
import { needsYou } from "../ds/states";
import { ErrorText } from "../ds/feedback";
import { Page } from "../components/Page";
import { Button } from "../ds/button";
import { Badge, Card, EmptyState, LinkCard, Skeleton } from "../ds/feedback";
import { BranchIcon, FolderIcon, LinkIcon, PlusIcon } from "../ds/icons";
import { CardGrid, Inline, Stack } from "../ds/layout";
import { IconText, Text } from "../ds/text";
import { SidebarItem, SidebarSection } from "../shell/sidebar";
import { ProjectImportDialog } from "./ProjectShareDialogs";

type JobCounts = { attention: number; failed: number; running: number; auth: boolean };

export function ProjectsSidebar({ active }: { active?: string }) {
  const projects = useData(() => call("listProjects"), [], (m) => m.type === "project.updated" || m.type === "definition.changed");
  if (!projects.data?.length) return null;
  return <SidebarSection title="Projects" label="Projects list">
    {projects.data.map(({ id, project, creating }) => <SidebarItem key={id} to={creating ? `/projects/new?resume=${id}` : `/projects/${id}`} active={id === active}
      leading={project?.pm && <ProjectManagerAvatar pm={project.pm} compact />}>
      {project?.name ?? id}
    </SidebarItem>)}
  </SidebarSection>;
}

export function Projects() {
  const navigate = useNavigate();
  const connected: boolean = useConnected();
  const [importing, setImporting] = useState<boolean>(false);
  const projects = useData(() => call("listProjects"), [], (m) => m.type === "project.updated" || m.type === "definition.changed");
  const jobs = useData(() => call("listJobs", { query: { archived: "false" } }), [], (m) => m.type === "job.updated" || m.type === "project.updated");
  const counts: Map<string, JobCounts> = new Map();
  for (const job of jobs.data ?? []) {
    const stats: JobCounts = counts.get(job.projectId) ?? { attention: 0, failed: 0, running: 0, auth: false };
    if (needsYou(job)) stats.attention++;
    if (job.state === "failed") stats.failed++;
    if (job.state === "running") stats.running++;
    if (job.state === "waiting" && job.waitingReason === "auth") stats.auth = true;
    counts.set(job.projectId, stats);
  }
  const actions = <Inline>
    <Button variant="primary" icon={<PlusIcon />} disabled={!connected} onClick={() => void navigate("/projects/new")}>New project</Button>
    <Button disabled={!connected} onClick={() => setImporting(true)}>Import</Button>
  </Inline>;
  return (
    <Page title="Projects" actions={projects.data?.length === 0 ? undefined : actions}>
      <ProjectsSidebar />
      {importing && <ProjectImportDialog onClose={() => setImporting(false)} onImported={(id) => {
        setImporting(false);
        void navigate(`/projects/${encodeURIComponent(id)}`);
      }} />}
      <ErrorText error={projects.error ?? jobs.error} />
      {projects.data?.length === 0 && (
        <Card padded>
          <EmptyState icon={<FolderIcon size="md" />} title="No projects yet" action={actions}>
            A project groups the repositories {appName} works on.
          </EmptyState>
        </Card>
      )}
      <CardGrid label="Projects">
        {projects.loading && !projects.data && [0, 1, 2].map((i) => <Card key={i} padded><Skeleton width="40%" /><Skeleton width="70%" height={10} /></Card>)}
        {projects.data?.map(({ id, project, creating, errors }) => {
          const stats: JobCounts | undefined = counts.get(id);
          const to: string = creating ? `/projects/new?resume=${id}` : `/projects/${id}`;
          return <LinkCard key={id} link={connected ? <Link to={to} /> : null}>
            <Inline justify="between">
              <Text size="md" weight="strong">{project?.name ?? id}</Text>
              {project?.pm && <Inline><ProjectManagerAvatar pm={project.pm} /><Text tone="muted" size="sm">{project.pm.name}</Text></Inline>}
            </Inline>
            <Stack gap="item">
              {project?.repositories.map(({ id: repository, remote, baseBranch }) => <Inline key={repository}>
                <IconText icon={<LinkIcon size="xs" />} tone="muted" size="sm" mono>{remote ? remote.url.replace(/^https?:\/\//, "").replace(/\.git$/, "") : repository}</IconText>
                <IconText icon={<BranchIcon size="xs" />} tone="muted" size="sm" mono>{baseBranch}</IconText>
              </Inline>)}
            </Stack>
            <Inline>
              {creating && <Badge tone="warning">Unfinished creation</Badge>}
              {errors.length > 0 && <Badge tone="danger">Definition errors</Badge>}
              {stats?.auth && <Badge tone="warning" dot>Login needed</Badge>}
              {!!stats?.attention && <Badge tone="warning" dot>{stats.attention} need you</Badge>}
              {!!stats?.running && <Badge tone="accent" dot pulse>{stats.running} running</Badge>}
              {!!stats?.failed && <Badge tone="danger" dot>{stats.failed} failed</Badge>}
              {!creating && !errors.length && !stats?.attention && !stats?.running && !stats?.failed && !stats?.auth && <Badge tone="success" dot>Idle</Badge>}
            </Inline>
          </LinkCard>;
        })}
      </CardGrid>
    </Page>
  );
}
