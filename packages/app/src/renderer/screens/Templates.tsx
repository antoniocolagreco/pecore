import { Link, useNavigate } from "react-router";
import { defaultAgentId } from "@pecore/schemas";
import type { DefinitionEntry } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { useDefinitionIcons } from "../components/useDefinitionIcons";
import { DefinitionIcon } from "../ds/definition-icon";
import type { DefinitionType } from "../ds/definition-icon";
import { ErrorText } from "../ds/feedback";
import { Page } from "../components/Page";
import { Button } from "../ds/button";
import { Entry } from "../ds/data";
import { SearchField } from "../ds/field";
import { Badge, EmptyState, Spinner } from "../ds/feedback";
import { PlusIcon } from "../ds/icons";
import { CardGrid, Stack, Toolbar } from "../ds/layout";
import { Text } from "../ds/text";
import { definitionUrl, object, string } from "./NodeEditor";
import { useNodeAgents } from "../components/useNodeAgents";
import { NodeCard, nodeKindLabels, nodeWait, recipeNodeKind } from "../ds/node-card";
import type { RecipeNodeKind } from "../ds/node-card";
import { definitionTitle } from "../components/templateTitle";
import { useViewState } from "../components/useViewState";

type CatalogKind = "node" | "workflow";

const catalogs: Record<CatalogKind, {
  title: string;
  type: DefinitionType;
  dir: string;
  newPath: string;
  newLabel: string;
  description: string;
  searchLabel: string;
  searchPlaceholder: string;
  gridLabel: string;
  empty: string;
  noMatch: string;
}> = {
  node: {
    title: "Nodes",
    type: "node",
    dir: "templates/nodes",
    newPath: "/nodes/new",
    newLabel: "New Node",
    description: "Nodes define reusable operations, such as running an agent or a command, asking for a review, or fetching tickets.",
    searchLabel: "Search nodes",
    searchPlaceholder: "Search by name, kind or tag",
    gridLabel: "Nodes",
    empty: "No nodes yet.",
    noMatch: "No nodes match your search.",
  },
  workflow: {
    title: "Workflows",
    type: "recipe",
    dir: "templates/recipes",
    newPath: "/workflows/new",
    newLabel: "New Workflow",
    description: "Workflows connect nodes and use their outcomes to decide what a job runs next.",
    searchLabel: "Search workflows",
    searchPlaceholder: "Search by name or description",
    gridLabel: "Workflows",
    empty: "No workflows yet.",
    noMatch: "No workflows match your search.",
  },
};

function CatalogList({ kind, icons }: { kind: CatalogKind; icons: ReadonlyMap<string, string> | undefined }) {
  const connected: boolean = useConnected();
  const agents = useNodeAgents();
  const config = catalogs[kind];
  const [filter, setFilter] = useViewState(`templates.${config.type}Filter`, "");
  const dir: string = config.dir;
  const templates = useData(() => call("listDefinitions", { query: { dir } }), [dir],
    (event) => event.type === "definition.changed" && event.path.startsWith(dir + "/"));
  const query: string[] = filter.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const entries: DefinitionEntry[] = (templates.data ?? []).filter(({ path, value }) => {
    if (!path.endsWith(".json")) return false;
    if (!query.length) return true;
    const definition = object(value);
    const name: string = string(definition.name) || path.slice(dir.length + 1, -5);
    const tags: string[] = Array.isArray(definition.tags) ? definition.tags.map(string) : [];
    const nodeKind: RecipeNodeKind | undefined = kind === "node" ? recipeNodeKind(definition.kind) : undefined;
    const terms: string = [name, definitionTitle(name, definition.title), string(definition.description), kind === "node" ? string(definition.kind) : "", nodeKind && nodeKindLabels[nodeKind], ...tags].join(" ").toLowerCase();
    return query.every((term) => terms.includes(term));
  });
  return (
    <Stack>
      <Text tone="muted" size="sm">{config.description}</Text>
      <Toolbar>
        <SearchField ariaLabel={config.searchLabel} placeholder={config.searchPlaceholder}
          value={filter} onValueChange={setFilter} />
      </Toolbar>
      <ErrorText error={templates.error} />
      {templates.loading && !templates.data && <Spinner />}
      {!templates.loading && !templates.error && !entries.length &&
        <EmptyState title={query.length ? config.noMatch : config.empty} />}
      {entries.length > 0 && <CardGrid dense label={config.gridLabel}>
        {entries.map(({ path, value, errors }) => {
          const definition = object(value);
          const name: string = string(definition.name) || path.slice(dir.length + 1, -5);
          const title: string = definitionTitle(name, definition.title);
          const description: string = string(definition.description);
          const nodeKind: RecipeNodeKind | undefined = kind === "node" ? recipeNodeKind(definition.kind) : undefined;
          const agentId: string = string(definition.agentId) || defaultAgentId;
          const agent = agents?.find(({ id }) => id === agentId);
          const icon = <DefinitionIcon icons={icons} type={config.type} name={name} selected={string(definition.icon)} size="lg" />;
          return <Entry key={path} link={connected ? <Link to={definitionUrl(config.type, path)} /> : null}
            media={<NodeCard icon={icon} title={title} kind={nodeKind} agent={agent} accentStripe={kind === "workflow"} wait={kind === "node" ? nodeWait(definition.wait) : undefined} />}>
            {description}
            {errors.length > 0 && <> <Badge tone="danger">Definition errors</Badge></>}
          </Entry>;
        })}
      </CardGrid>}
    </Stack>
  );
}

function Catalog({ kind }: { kind: CatalogKind }) {
  const connected: boolean = useConnected();
  const icons = useDefinitionIcons();
  const navigate = useNavigate();
  const config = catalogs[kind];
  return <Page title={config.title} actions={
    <Button variant="primary" icon={<PlusIcon />} disabled={!connected} onClick={() => void navigate(config.newPath)}>
      {config.newLabel}
    </Button>
  }>
    <CatalogList kind={kind} icons={icons.data} />
  </Page>;
}

export function Nodes() {
  return <Catalog kind="node" />;
}

export function Workflows() {
  return <Catalog kind="workflow" />;
}

export const Templates = Nodes;
