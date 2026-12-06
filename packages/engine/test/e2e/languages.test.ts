import { cp, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Engine } from "../../src/main";
import { gitApp } from "../../src/workdir/git-as";
import { createProjectWithWorkflows } from "../project";
import { shippedTemplates, tempDir } from "../tmp";

const tsFiles = (body: string) => `set -e
mkdir -p src
printf 'node_modules/\\n' > .gitignore
cat > package.json <<'EOF'
{ "name": "fixture", "private": true, "type": "module", "devDependencies": { "typescript": "6.0.3", "vitest": "5.1.0" } }
EOF
cat > tsconfig.json <<'EOF'
{ "compilerOptions": { "strict": true, "module": "nodenext", "target": "es2022", "noEmit": true, "types": [] }, "include": ["src"] }
EOF
cat > src/add.ts <<'EOF'
${body}
EOF
cat > src/add.test.ts <<'EOF'
import { expect, it } from "vitest";
import { add } from "./add.js";
it("adds", () => { expect(add(2, 3)).toBe(5); });
EOF
npm install --no-audit --no-fund --silent
`;

const rustFiles = (body: string) => `set -e
mkdir -p src
printf 'target/\\n' > .gitignore
cat > Cargo.toml <<'EOF'
[package]
name = "fixture"
version = "0.1.0"
edition = "2021"
EOF
cat > src/lib.rs <<'EOF'
${body}

#[cfg(test)]
mod tests {
    #[test]
    fn adds() {
        assert_eq!(super::add(2, 3), 5);
    }
}
EOF
cargo generate-lockfile --offline
`;

const writer = (name: string, script: string) => ({
  name,
  description: `writes the ${name} fixture`,
  kind: "command",
  script,
  outcomes: ["done"],
  filesAccess: "write",
  outcomeRules: [{ exitCode: 0, outcome: "done" }],
  timeoutSec: 600,
});

const nodes = [
  writer("write-ts", tsFiles("export const add = (a: number, b: number): number => a + b;")),
  writer("write-ts-broken", tsFiles('export const add = (a: number, b: number): number => a + b + "";')),
  writer("write-rust", rustFiles("pub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}")),
  writer("write-rust-broken", rustFiles("pub fn add(a: i32, b: i32) -> i32 {\n    a - b\n}")),
];

const shape = (name: string, write: string, check: string, test: string) => ({
  name,
  description: "write, type check, test, commit",
  start: "write",
  nodes: { write: { use: write }, check: { use: check }, test: { use: test }, commit: { use: "git-commit" } },
  edges: [
    { from: "write", on: "done", to: "check" },
    { from: "check", on: "success", to: "test" },
    { from: "test", on: "success", to: "commit" },
  ],
  ends: [
    { from: "check", on: "failure", result: "failed" },
    { from: "test", on: "failure", result: "failed" },
    { from: "commit", on: "success", result: "succeeded" },
    { from: "commit", on: "failure", result: "failed" },
  ],
});

const workflows = [
  shape("ts", "write-ts", "typecheck", "vitest"),
  shape("ts-broken", "write-ts-broken", "typecheck", "vitest"),
  shape("rust", "write-rust", "cargo-check", "cargo-test"),
  shape("rust-broken", "write-rust-broken", "cargo-check", "cargo-test"),
];

async function until<T>(fn: () => T | undefined | false, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function run(workflow: string) {
  const root = await tempDir();
  const templates = join(root, "templates");
  await cp(shippedTemplates, templates, { recursive: true });
  for (const n of nodes) await writeFile(join(templates, "nodes", `${n.name}.json`), JSON.stringify(n));
  for (const r of workflows) await writeFile(join(templates, "workflows", `${r.name}.json`), JSON.stringify(r));
  const engine = await Engine.start({ home: join(root, "home"), templates });
  await createProjectWithWorkflows(engine, { id: "demo", name: "Demo", repositories: [{ id: "repository", remote: null }] }, [workflow]);
  const project = engine.project("demo");
  const id = await engine.createJob("demo", { title: "Add add", request: "add two numbers" });
  await until(() => ["succeeded", "failed"].includes(project.executor.job(id).state), 600_000);
  const runs = project.ctx.db.db.prepare("SELECT node, outcome FROM node_runs WHERE job_id = ? ORDER BY rowid").all(id);
  return { engine, project, id, runs };
}

describe("G2: the same workflow shape on a TypeScript and a Rust project, with different check nodes", () => {
  for (const [lang, files] of [["ts", ["package-lock.json", "package.json", "src/add.test.ts", "src/add.ts", "tsconfig.json"]], ["rust", ["Cargo.lock", "Cargo.toml", "src/lib.rs"]]] as const) {
    it(`${lang}: write, check and test pass, and the commit holds the sources without build output`, async () => {
      const { engine, project, id, runs } = await run(lang);
      expect(project.executor.job(id).state).toBe("succeeded");
      expect(runs).toEqual([
        { node: "write", outcome: "done" },
        { node: "check", outcome: "success" },
        { node: "test", outcome: "success" },
        { node: "commit", outcome: "success" },
      ]);
      const tree = (await gitApp(join(project.ctx.dir, "repositories", "repository", "repo.git"), ["ls-tree", "-r", "--name-only", `factory/${id}`])).trim().split("\n").sort();
      expect(tree).toEqual([".gitignore", ...files]);
      expect(await readdir(join(project.ctx.dir, "work"))).toEqual([]);
      await engine.shutdown();
    }, 900_000);
  }

  it("ts: a type error fails the job at the type check", async () => {
    const { engine, project, id, runs } = await run("ts-broken");
    expect(project.executor.job(id).state).toBe("failed");
    expect(runs).toEqual([
      { node: "write", outcome: "done" },
      { node: "check", outcome: "failure" },
    ]);
    await engine.shutdown();
  }, 900_000);

  it("rust: a wrong result fails the job at the tests, after cargo check passes", async () => {
    const { engine, project, id, runs } = await run("rust-broken");
    expect(project.executor.job(id).state).toBe("failed");
    expect(runs).toEqual([
      { node: "write", outcome: "done" },
      { node: "check", outcome: "success" },
      { node: "test", outcome: "failure" },
    ]);
    await engine.shutdown();
  }, 900_000);
});
