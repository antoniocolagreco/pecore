import { describe, expect, it } from "vitest";
import { NodeAgent } from "./agent";
import { agentColors, Hue } from "./colors";
import { freeProjectManager, Project, projectManagerClash, ProjectManagerIdentity, projectManagers } from "./project";

describe("Project Manager names and colours", () => {
  it("offers the eighteen hues with their display names and Project Manager names, in the picker's order", () => {
    expect(agentColors).toEqual([
      { hue: "red", name: "Red", agent: "Chris" }, { hue: "orange", name: "Orange", agent: "Amber" },
      { hue: "amber", name: "Amber", agent: "Aura" }, { hue: "yellow", name: "Yellow", agent: "Lena" },
      { hue: "lime", name: "Lime", agent: "Liam" }, { hue: "green", name: "Green", agent: "Greta" },
      { hue: "emerald", name: "Emerald", agent: "Emmett" }, { hue: "teal", name: "Teal", agent: "Talia" },
      { hue: "cyan", name: "Cyan", agent: "Aki" }, { hue: "sky", name: "Sky", agent: "Azra" },
      { hue: "blue", name: "Blue", agent: "Cole" }, { hue: "indigo", name: "Indigo", agent: "Indra" },
      { hue: "violet", name: "Violet", agent: "Violet" }, { hue: "purple", name: "Purple", agent: "Perla" },
      { hue: "fuchsia", name: "Fuchsia", agent: "Magda" }, { hue: "pink", name: "Pink", agent: "Rosie" },
      { hue: "rose", name: "Rose", agent: "Rosa" }, { hue: "gray", name: "Gray", agent: "Sloane" },
    ]);
    expect(projectManagers).toEqual(agentColors.map(({ hue, agent }) => ({ name: agent, color: hue })));
    expect(new Set(projectManagers.map(({ name }) => name.toLowerCase())).size).toBe(18);
    expect(new Set(projectManagers.map(({ color }) => color)).size).toBe(18);
    for (const { color } of projectManagers) expect(ProjectManagerIdentity.shape.color.safeParse(color).success).toBe(true);
  });

  it("gives the first name and colour not used by another project, and none when all are used", () => {
    expect(freeProjectManager([])).toEqual({ name: "Chris", color: "red" });
    expect(freeProjectManager([{ name: "chris", color: "gray" }, { name: "Custom", color: "orange" }])).toEqual({ name: "Aura", color: "amber" });
    expect(freeProjectManager([...projectManagers])).toBeNull();
  });

  it("refuses a name used by another project in any case, or the same hue", () => {
    const used: ProjectManagerIdentity[] = [{ name: "Eva", color: "amber" }];
    expect(projectManagerClash({ name: "EVA", color: "red" }, used)).toBe("name");
    expect(projectManagerClash({ name: "Kim", color: "amber" }, used)).toBe("color");
    expect(projectManagerClash({ name: "Kim", color: "red" }, used)).toBeNull();
  });

  it("reads a project without a Project Manager, and accepts only a name with a hue and an agent ID", () => {
    const base: unknown = { id: "shop", name: "Shop", repositories: [{ id: "frontend", remote: null }] };
    expect(Project.parse(base).pm).toBeNull();
    const project: Project = Project.parse(base);
    expect(Project.parse({ ...project, pm: { name: "Kim", color: "blue", agentId: "pm-kim" } }).pm).toEqual({ name: "Kim", color: "blue", agentId: "pm-kim" });
    for (const pm of [{ name: " ", color: "blue", agentId: "pm-kim" }, { name: "Kim", color: "#12AB34", agentId: "pm-kim" }, { name: "Kim", color: "Blue", agentId: "pm-kim" }, { name: "Kim", color: "sky-blue", agentId: "pm-kim" }, { name: "Kim", color: "blue" }]) {
      expect(Project.safeParse({ ...project, pm }).success).toBe(false);
    }
  });

  it("limits a repository ID to 24 characters", () => {
    const project = (id: string): unknown => ({ id: "shop", name: "Shop", repositories: [{ id, remote: null }] });
    expect(Project.safeParse(project("a".repeat(24))).success).toBe(true);
    expect(Project.safeParse(project("a".repeat(25))).success).toBe(false);
  });

  it("accepts local and remote repositories with separate Git settings", () => {
    const project: Project = Project.parse({
      id: "shop", name: "Shop", repositories: [
        { id: "frontend", remote: null, folder: "/projects/shop/frontend", baseBranch: "main" },
        { id: "backend", remote: { url: "https://github.com/shop/backend.git", account: "github" }, baseBranch: "dev", updateBranches: "merge" },
      ],
    });
    expect(project.repositories).toEqual([
      { id: "frontend", remote: null, folder: "/projects/shop/frontend", baseBranch: "main", updateBranches: "rebase", createRepo: null, services: null },
      { id: "backend", remote: { url: "https://github.com/shop/backend.git", account: "github" }, folder: null, baseBranch: "dev", updateBranches: "merge", createRepo: null, services: null },
    ]);
  });

  it("rejects a project with no repositories or duplicate repository IDs", () => {
    expect(Project.safeParse({ id: "shop", name: "Shop", repositories: [] }).success).toBe(false);
    expect(Project.safeParse({
      id: "shop", name: "Shop", repositories: [
        { id: "frontend", remote: null },
        { id: "frontend", remote: { url: "https://github.com/shop/frontend.git", account: "github" } },
      ],
    }).success).toBe(false);
  });

  it("rejects a hex colour for an agent and accepts a hue", () => {
    const agent = { id: "reviewer", kind: "agent", name: "Reviewer", model: null, compaction: { auto: 131_072, max: 262_144 } };
    expect(NodeAgent.safeParse({ ...agent, color: "sky" }).success).toBe(true);
    expect(NodeAgent.safeParse({ ...agent, color: "#0EA5E9" }).success).toBe(false);
    expect(Hue.safeParse("#DC2626").success).toBe(false);
  });
});
