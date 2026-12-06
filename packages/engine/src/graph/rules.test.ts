import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Workflow } from "@pecore/schemas";
import { canTransition } from "./job-machine";
import { nextStep } from "./rules";
import type { RunRecord } from "./rules";

const outcomeNames = ["a", "b", "c"];

const arbGraph = fc
  .record({
    size: fc.integer({ min: 1, max: 6 }),
    edges: fc.array(fc.record({ from: fc.nat(5), on: fc.constantFrom(...outcomeNames), to: fc.nat(5), maxRounds: fc.integer({ min: 1, max: 4 }) }), { maxLength: 15 }),
  })
  .map(({ size, edges }) => {
    const ids = Array.from({ length: size }, (_, i) => `n${i}`);
    const seen = new Set<string>();
    const es = edges
      .map((e) => ({ from: ids[e.from % size]!, on: e.on, to: ids[e.to % size]!, maxRounds: e.maxRounds }))
      .filter((e) => (seen.has(`${e.from}:${e.on}`) ? false : (seen.add(`${e.from}:${e.on}`), true)));
    return Workflow.parse({
      name: "r",
      description: "r",
      start: "n0",
      ends: [{ from: "n0", on: "done", result: "succeeded" }],
      nodes: Object.fromEntries(ids.map((id) => [id, { use: id }])),
      edges: es,
    });
  });

function simulate(workflow: Workflow, choose: (i: number) => string) {
  const history: RunRecord[] = [];
  for (let step = 0; step < 1000; step++) {
    const d = nextStep(workflow, history);
    if (d.kind !== "run") return { history, last: d };
    history.push({ nodeId: d.nodeId, outcome: choose(step), viaEdge: d.viaEdge });
  }
  throw new Error("did not terminate");
}

describe("graph rules (4.2), property tests", () => {
  it("an edge never sends the job back more than maxRounds times", () => {
    fc.assert(
      fc.property(arbGraph, fc.array(fc.constantFrom(...outcomeNames), { minLength: 1, maxLength: 50 }), (workflow, picks) => {
        const { history } = simulate(workflow, (i) => picks[i % picks.length]!);
        workflow.edges.forEach((e, i) => {
          if (e.maxRounds !== undefined) expect(history.filter((h) => h.viaEdge === i).length).toBeLessThanOrEqual(e.maxRounds);
        });
      }),
    );
  });

  it("rounds count earlier runs of the same node", () => {
    fc.assert(
      fc.property(arbGraph, fc.array(fc.constantFrom(...outcomeNames), { minLength: 1, maxLength: 50 }), (workflow, picks) => {
        const history: RunRecord[] = [];
        for (let i = 0; i < 40; i++) {
          const d = nextStep(workflow, history);
          if (d.kind !== "run") break;
          expect(d.round).toBe(history.filter((h) => h.nodeId === d.nodeId).length);
          history.push({ nodeId: d.nodeId, outcome: picks[i % picks.length]!, viaEdge: d.viaEdge });
        }
      }),
    );
  });
});

describe("graph rules (4.2), examples", () => {
  const workflow = Workflow.parse({
    name: "r",
    description: "r",
    start: "lint",
    ends: [
      { from: "commit", on: "done", result: "succeeded" },
      { from: "lint", on: "broken", result: "failed" },
      { from: "commit", on: "stale", result: "failed" },
      { from: "commit", on: "rejected", result: "not_delivered" },
    ],
    nodes: { lint: { use: "lint" }, commit: { use: "commit" } },
    edges: [
      { from: "lint", on: "passed", to: "commit" },
      { from: "lint", on: "failed", to: "lint", maxRounds: 2 },
    ],
  });
  it("ends succeeded, failed or not_delivered on the connection to End", () => {
    expect(nextStep(workflow, [{ nodeId: "commit", outcome: "done", viaEdge: null }])).toEqual({ kind: "end", state: "succeeded", reason: "commit:done" });
    expect(nextStep(workflow, [{ nodeId: "lint", outcome: "broken", viaEdge: null }])).toEqual({ kind: "end", state: "failed", reason: "lint:broken" });
    expect(nextStep(workflow, [{ nodeId: "commit", outcome: "stale", viaEdge: null }])).toEqual({ kind: "end", state: "failed", reason: "commit:stale" });
    expect(nextStep(workflow, [{ nodeId: "commit", outcome: "rejected", viaEdge: null }])).toEqual({ kind: "end", state: "not_delivered", reason: "commit:rejected" });
  });

  it("uses the result configured on each connection to End", () => {
    const explicit: Workflow = Workflow.parse({
      name: "review",
      description: "Review before delivery",
      start: "review",
      nodes: { review: { use: "human-code-review" }, fix: { use: "write-code" } },
      edges: [{ from: "review", on: "changes", to: "fix" }, { from: "fix", on: "done", to: "review" }],
      ends: [{ from: "review", on: "approve", result: "succeeded" }, { from: "review", on: "reject", result: "failed" }],
    });
    expect(nextStep(explicit, [])).toEqual({ kind: "run", nodeId: "review", round: 0, viaEdge: null });
    expect(nextStep(explicit, [{ nodeId: "review", outcome: "approve", viaEdge: null }])).toEqual({
      kind: "end", state: "succeeded", reason: "review:approve",
    });
    expect(nextStep(explicit, [{ nodeId: "review", outcome: "reject", viaEdge: null }])).toEqual({
      kind: "end", state: "failed", reason: "review:reject",
    });
    expect(nextStep(explicit, [{ nodeId: "review", outcome: "changes", viaEdge: null }])).toEqual({
      kind: "run", nodeId: "fix", round: 0, viaEdge: 0,
    });
    expect(nextStep(explicit, [{ nodeId: "review", outcome: "unknown", viaEdge: null }])).toEqual({
      kind: "invalid_route", reason: "unrouted_outcome:review:unknown",
    });
  });

  it("asks at the round limit and continues with allowances", () => {
    const h: RunRecord[] = [
      { nodeId: "lint", outcome: "failed", viaEdge: null },
      { nodeId: "lint", outcome: "failed", viaEdge: 1 },
      { nodeId: "lint", outcome: "failed", viaEdge: 1 },
    ];
    expect(nextStep(workflow, h)).toEqual({ kind: "round_limit", edge: 1, cap: "maxRounds" });
    expect(nextStep(workflow, h, { extraRounds: { 1: 1 } })).toEqual({ kind: "run", nodeId: "lint", round: 3, viaEdge: 1 });
  });

  it("continues a loop whose edge has no round limit", () => {
    const unlimited: Workflow = Workflow.parse({
      name: "repeat",
      description: "Repeat until lint passes",
      start: "lint",
      ends: [{ from: "lint", on: "passed", result: "succeeded" }],
      nodes: { lint: { use: "lint" } },
      edges: [{ from: "lint", on: "failed", to: "lint" }],
    });
    const { history, last } = simulate(unlimited, (step) => step < 120 ? "failed" : "passed");
    expect(history).toHaveLength(121);
    expect(last).toEqual({ kind: "end", state: "succeeded", reason: "lint:passed" });
  });

  it("the empty workflow ends succeeded", () => {
    expect(nextStep(Workflow.parse({ name: "e", description: "e" }), [])).toEqual({ kind: "end", state: "succeeded", reason: null });
  });

});

describe("job states (4.1)", () => {
  it("allows resume or a reviewed restart from failed or stopped and not archived; restart from succeeded or not_delivered", () => {
    expect(canTransition("failed", "running", { archived: false, cause: "resume" })).toBe(true);
    expect(canTransition("failed", "running", { archived: true, cause: "resume" })).toBe(false);
    expect(canTransition("failed", "running", { archived: false, cause: "restart" })).toBe(true);
    expect(canTransition("stopped", "running", { archived: false, cause: "restart" })).toBe(true);
    expect(canTransition("failed", "running", { archived: true, cause: "restart" })).toBe(false);
    expect(canTransition("succeeded", "running", { archived: true, cause: "restart" })).toBe(true);
    expect(canTransition("succeeded", "running", { archived: false, cause: "resume" })).toBe(false);
    expect(canTransition("queued", "waiting", { archived: false })).toBe(false);
    expect(canTransition("paused", "waiting", { archived: false })).toBe(true);
  });
});
