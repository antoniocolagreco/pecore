import { Link, useNavigate, useSearchParams } from "react-router";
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
import { Entry, Tabs } from "../ds/data";
import { SearchField } from "../ds/field";
import { SidebarItem, SidebarSection } from "../shell/sidebar";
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

function TemplateList({ type, icons }: { type: DefinitionType; icons: ReadonlyMap<string, string> | undefined }) {
  const connected: boolean = useConnected();
  const agents = useNodeAgents();
  const [filter, setFilter] = useViewState(`templates.${type}Filter`, "");
  const dir: string = `templates/${type}s`;
  const templates = useData(() => call("listDefinitions", { query: { dir } }), [dir],
    (event) => event.type === "definition.changed" && event.path.startsWith(dir + "/"));
  const query: string[] = filter.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const entries: DefinitionEntry[] = (templates.data ?? []).filter(({ path, value }) => {
    if (!path.endsWith(".json")) return false;
    if (!query.length) return true;
    const definition = object(value);
    const name: string = string(definition.name) || path.slice(dir.length + 1, -5);
    const tags: string[] = Array.isArray(definition.tags) ? definition.tags.map(string) : [];
    const kind: RecipeNodeKind | undefined = type === "node" ? recipeNodeKind(definition.kind) : undefined;
    const terms: string = [name, definitionTitle(name, definition.title), string(definition.description), type === "node" ? string(definition.kind) : "", kind && nodeKindLabels[kind], ...tags].join(" ").toLowerCase();
    return query.every((term) => terms.includes(term));
  });
  return (
    <Stack>
      <Text tone="muted" size="sm">{type === "node"
        ? "Nodes define reusable operations, such as running an agent or a command, asking for a review, or fetching tickets."
        : "Recipes connect nodes and use their outcomes to decide what a job runs next."}</Text>
      <Toolbar>
        <SearchField ariaLabel={type === "node" ? "Search nodes" : "Search recipes"}
          placeholder={type === "node" ? "Search by name, kind or tag" : "Search by name or description"}
          value={filter} onValueChange={setFilter} />
      </Toolbar>
      <ErrorText error={templates.error} />
      {templates.loading && !templates.data && <Spinner />}
      {!templates.loading && !templates.error && !entries.length &&
        <EmptyState title={query.length ? `No ${type}s match your search.` : `No ${type} templates.`} />}
      {entries.length > 0 && <CardGrid dense label={type === "node" ? "Node templates" : "Recipe templates"}>
        {entries.map(({ path, value, errors }) => {
          const definition = object(value);
          const name: string = string(definition.name) || path.slice(dir.length + 1, -5);
          const title: string = definitionTitle(name, definition.title);
          const description: string = string(definition.description);
          const kind: RecipeNodeKind | undefined = type === "node" ? recipeNodeKind(definition.kind) : undefined;
          const agentId: string = string(definition.agentId) || defaultAgentId;
          const agent = agents?.find(({ id }) => id === agentId);
          const icon = <DefinitionIcon icons={icons} type={type} name={name} selected={string(definition.icon)} size="lg" />;
          return <Entry key={path} link={connected ? <Link to={definitionUrl(type, path)} /> : null}
            media={<NodeCard icon={icon} title={title} kind={kind} agent={agent} accentStripe={type === "recipe"} wait={type === "node" ? nodeWait(definition.wait) : undefined} />}>
            {description}
            {errors.length > 0 && <> <Badge tone="danger">Definition errors</Badge></>}
          </Entry>;
        })}
      </CardGrid>}
    </Stack>
  );
}

export function Templates() {
  const connected: boolean = useConnected();
  const icons = useDefinitionIcons();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const type: DefinitionType = params.get("tab") === "recipes" ? "recipe" : "node";
  return <Page title="Templates" actions={
    <Button variant="primary" icon={<PlusIcon />} disabled={!connected} onClick={() => void navigate(`/templates/${type}s/new`)}>
      {type === "node" ? "New Node" : "New Recipe"}
    </Button>
  }>
    <SidebarSection title="Templates" label="Template types">
      <SidebarItem to="/templates" active={type === "node"}>Nodes</SidebarItem>
      <SidebarItem to="/templates?tab=recipes" active={type === "recipe"}>Recipes</SidebarItem>
    </SidebarSection>
    <Tabs value={type} onValueChange={(value) => setParams(value === "recipe" ? { tab: "recipes" } : {}, { replace: true })} tabs={[
      { value: "node", label: "Node templates", content: <TemplateList type="node" icons={icons.data} /> },
      { value: "recipe", label: "Recipe templates", content: <TemplateList type="recipe" icons={icons.data} /> },
    ]} />
  </Page>;
}
