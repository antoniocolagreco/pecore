import { useState } from "react";
import { Button, IconButton } from "../ds/button";
import { Switch } from "../ds/choice";
import { Avatar, CodeBlock, Entry, Item, ItemList, ListLabel, NavItem, NavList, NavMarker } from "../ds/data";
import { Badge, Card, DropOverlay, LinkCard, StatusDot, StatusIcon } from "../ds/feedback";
import { FieldGroup, TextField } from "../ds/field";
import { BellIcon, BranchIcon, FactoryIcon, FolderIcon, LinkIcon, ListIcon, PlusIcon, RefreshIcon, SparkIcon, TrashIcon } from "../ds/icons";
import { CardGrid, Columns, Disclosure, FieldRow, Inline, RowList, Split, Stack, Toolbar } from "../ds/layout";
import { SearchField } from "../ds/field";
import { Select } from "../ds/select";
import { Sidebar, SidebarBrand, SidebarGroup, SidebarLink, PanelResizer } from "../ds/nav";
import { BulletList, IconText, Text } from "../ds/text";
import { NodeCard } from "../ds/node-card";
import { Example, Section } from "./foundations";
import g from "./gallery.module.css";

export function Layouts() {
  const [open, setOpen] = useState(false);
  return (
    <Section title="Layout" note="Pages place content only with these components. Spacing comes from the role tokens --space-panel, --space-field, --space-card, --space-gap, --space-inline and --space-label; no page writes its own gap, padding or grid.">
      <Example caption="Stack: fields one under another">
        <Card padded>
          <Stack>
            <TextField label="Name" defaultValue="space-game" />
            <TextField label="Base branch" defaultValue="main" mono />
          </Stack>
        </Card>
      </Example>
      <Example caption="Columns: fields side by side">
        <Card padded>
          <Columns>
            <TextField label="Commit author name" defaultValue="Ada" />
            <TextField label="Commit author email" defaultValue="ada@example.com" />
          </Columns>
        </Card>
      </Example>
      <Example caption="FieldRow: fields with an action, errors included" double>
        <Card padded>
          <FieldRow fields={1} action={<IconButton label="Read the models again" icon={<RefreshIcon />} />}>
            <Select label="Model" value="sonnet" options={[{ value: "sonnet", label: "Sonnet" }]} />
          </FieldRow>
          <FieldRow fields={1} action={<Button>Import workflow</Button>}>
            <Select label="Workflow template" value={null} placeholder="Choose a workflow" options={[]} />
          </FieldRow>
          <FieldRow fields={2} action={<IconButton label="Remove result" icon={<TrashIcon />} />}>
            <TextField label="Result" value="Bad Result!" error="Use lowercase letters, digits and underscores, starting with a letter." />
            <Select label="Output" value="" options={[]} placeholder="Choose…" />
          </FieldRow>
        </Card>
      </Example>
      <Example caption="FieldGroup: a labelled group">
        <Card padded>
          <FieldGroup label="On disk" error="The file changed on disk.">
            <CodeBlock>{"{\n  \"name\": \"check-ci\"\n}"}</CodeBlock>
          </FieldGroup>
        </Card>
      </Example>
      <Example caption="Workflow inspector: inputs and results" double>
        <Card padded>
          <Stack>
            <FieldGroup label="Inputs">
              <RowList>
                <FieldGroup label="Spec" action={<Badge>Required</Badge>}>
                  <Text tone="muted" size="sm">From Review Spec</Text>
                </FieldGroup>
                <FieldGroup label="Log" action={<Badge>Optional</Badge>}>
                  <Text tone="muted" size="sm">No source selected in Reads from.</Text>
                </FieldGroup>
              </RowList>
            </FieldGroup>
            <FieldGroup label="Results">
              <RowList>
                <FieldGroup label="Success" action={<Badge>Code analysis, Diff</Badge>}>
                  <Inline justify="between">
                    <Text tone="muted" size="sm">To Human</Text>
                    <IconButton label="Remove connection from Success" icon={<TrashIcon />} />
                  </Inline>
                </FieldGroup>
                <FieldGroup label="Rejected" action={<Badge>No data</Badge>}>
                  <Text tone="muted" size="sm">No outgoing connection.</Text>
                </FieldGroup>
              </RowList>
            </FieldGroup>
          </Stack>
        </Card>
      </Example>
      <Example caption="Inline and Toolbar">
        <Stack>
          <Inline justify="end"><Button>Cancel</Button><Button variant="primary">Create project</Button></Inline>
          <Toolbar>
            <SearchField placeholder="Search job titles" />
            <Select ariaLabel="State" value="all" options={[{ value: "all", label: "All states" }]} />
          </Toolbar>
        </Stack>
      </Example>
      <Example caption="Panel resizer">
        <div className={g.resizerPreview}>
          <span>Page</span>
          <PanelResizer style={{ gridArea: "auto", height: "100%" }} aria-label="Resize preview" />
          <span>Assistant</span>
        </div>
      </Example>
      <Example caption="Sidebar, expanded and collapsed">
        <div className={g.row}>
          <div className={g.sidebarFrame}>
            <Sidebar label="Menu preview">
              <SidebarBrand>PE/CORE</SidebarBrand>
              <SidebarGroup>
                <SidebarLink to="/" end icon={<FactoryIcon size="md" />} label="Factory" />
                <SidebarLink to="/projects" icon={<FolderIcon size="md" />} label="Projects" />
                <SidebarLink to="/jobs" icon={<ListIcon size="md" />} label="Jobs" />
                <SidebarLink to="/notifications" icon={<BellIcon size="md" />} label="Notifications" count={{ value: 3, label: "3 new" }} />
              </SidebarGroup>
            </Sidebar>
          </div>
          <div className={g.sidebarFrameCollapsed}>
            <Sidebar label="Menu preview" collapsed>
              <SidebarBrand>PE/CORE</SidebarBrand>
              <SidebarGroup>
                <SidebarLink to="/" end collapsed icon={<FactoryIcon size="md" />} label="Factory" />
                <SidebarLink to="/projects" collapsed icon={<FolderIcon size="md" />} label="Projects" />
                <SidebarLink to="/jobs" collapsed icon={<ListIcon size="md" />} label="Jobs" />
                <SidebarLink to="/notifications" collapsed icon={<BellIcon size="md" />} label="Notifications" count={{ value: 3, label: "3 new" }} />
              </SidebarGroup>
            </Sidebar>
          </div>
        </div>
      </Example>
      <Example caption="Disclosure">
        <Card padded>
          <Disclosure summary="3 keys" open={open} onOpenChange={setOpen}>
            <TextField label="Key" defaultValue="build-dir" mono />
          </Disclosure>
        </Card>
      </Example>
      <div className={g.wide}>
        <Example caption="Split: list and detail">
          <Split list aside={<Card padded><Text>Detail of the selected item.</Text></Card>}>
            <Card padded={false}>
              <NavList label="Notifications">
                <NavItem link={<a href="#nav" />} current marker={<NavMarker label="Needs you" />} title="Decision" aside="2m" detail="shop · Add dark mode" />
                <NavItem link={<a href="#nav" />} title="Job finished" aside="1h" detail="blog · Fix login"
                  action={<IconButton size="sm" label="Delete notification" icon={<TrashIcon />} />} />
              </NavList>
            </Card>
          </Split>
        </Example>
      </div>
      <Example caption="CardGrid and LinkCard">
        <CardGrid label="Projects">
          <LinkCard link={<a href="#project" />}>
            <Text size="md" weight="strong">space-game</Text>
            <Inline>
              <IconText icon={<LinkIcon size="xs" />} tone="muted" size="sm" mono>github.com/ada/space-game</IconText>
              <IconText icon={<BranchIcon size="xs" />} tone="muted" size="sm" mono>main</IconText>
            </Inline>
            <Inline><Badge tone="accent" dot pulse>1 running</Badge><Badge tone="success" dot>Idle</Badge></Inline>
          </LinkCard>
        </CardGrid>
      </Example>
      <Example caption="Entry in a dense CardGrid: tiles with a description">
        <CardGrid dense label="Nodes">
          <Entry link={<a href="#entry" />} media={<NodeCard icon={<SparkIcon size="md" />} title="Write the fix" kind="agent" />}>
            Writes the change the request asks for.
          </Entry>
          <Entry link={<a href="#entry-check" />} media={<NodeCard icon={<SparkIcon size="md" />} title="Cargo Check" kind="command" />}>
            Type-checks a Rust project with cargo check.
          </Entry>
        </CardGrid>
      </Example>
    </Section>
  );
}

export function Lists() {
  return (
    <Section title="Lists and text" note="Rows with an avatar or icon, a title, a detail and actions. Text sizes and tones come from Text, never from page CSS.">
      <Example caption="ItemList with Avatar, StatusDot and actions">
        <Card padded>
          <ItemList label="Accounts">
            <Item leading={<Avatar>GH</Avatar>} title="GitHub" badges={<StatusDot label="Logged in" />} detail="ada · github.com"
              actions={<Switch ariaLabel="Enable GitHub" defaultChecked />} />
            <Item muted leading={<Avatar>GL</Avatar>} title="GitLab" badges={<Badge>Disabled</Badge>} detail="Not logged in"
              actions={<Button size="sm">Log in</Button>} />
          </ItemList>
        </Card>
      </Example>
      <Example caption="ItemList with StatusIcon">
        <Card padded>
          <ItemList label="Checks">
            <Item leading={<StatusIcon ok />} title="git 2.47" detail="Ready" />
            <Item leading={<StatusIcon ok={false} />} title="docker" detail="Check failed" actions={<a href="#setting">Open setting</a>} />
          </ItemList>
        </Card>
      </Example>
      <Example caption="Text, IconText and BulletList">
        <Stack>
          <Text size="md" weight="strong">space-game</Text>
          <Text tone="muted" size="sm">Secondary text</Text>
          <Text mono>feat/dark-mode</Text>
          <IconText icon={<BranchIcon size="xs" />} tone="muted" size="sm" mono>main</IconText>
          <BulletList><li>naming.md: [old link]</li><li>setup.md: [api]</li></BulletList>
        </Stack>
      </Example>
      <Example caption="ListLabel with a leading avatar">
        <Stack>
          <ListLabel>Files</ListLabel>
          <ListLabel leading={<Avatar>MD</Avatar>}>architecture.md</ListLabel>
        </Stack>
      </Example>
      <Example caption="CodeBlock">
        <CodeBlock label="Login progress">{"Opening the browser…\nWaiting for the code"}</CodeBlock>
      </Example>
      <Example caption="DropOverlay">
        <div style={{ position: "relative", height: 80 }}><DropOverlay>Drop Markdown files here</DropOverlay></div>
      </Example>
      <Example caption="Card footer actions">
        <Card padded={false} footer={<><Button>Previous</Button><Button>Show more</Button></>}>
          <Inline><Button size="sm" icon={<PlusIcon />}>Add variable</Button></Inline>
        </Card>
      </Example>
    </Section>
  );
}
