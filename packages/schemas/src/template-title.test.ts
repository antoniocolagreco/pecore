import { describe, expect, it } from "vitest";
import { definitionTitle, templateTitle } from "./template-title";
import { Node } from "./node";
import { Workflow } from "./workflow";
import { uniqueName } from "./common";

describe("templateTitle", () => {
  it("capitalises each word except the short words", () => {
    expect(templateTitle("link-pr-on-ticket")).toBe("Link PR on Ticket");
    expect(templateTitle("to")).toBe("to");
  });

  it("formats the shipped node names", () => {
    expect(templateTitle("review-spec")).toBe("Review Spec");
    expect(templateTitle("cargo-fmt-check")).toBe("Cargo Fmt Check");
  });
});

describe("definitionTitle", () => {
  it("shows the typed name, or the title made from the file name", () => {
    expect(definitionTitle("jack-v2", "Jack !!! (v2)")).toBe("Jack !!! (v2)");
    expect(definitionTitle("check-ci", undefined)).toBe("Check CI");
    expect(definitionTitle("check-ci", " ")).toBe("Check CI");
  });
});

describe("uniqueName", () => {
  it("makes a file name from any typed name", () => {
    expect(uniqueName("Jack !!! (v2)", [], "node")).toBe("jack-v2");
    expect(uniqueName("🚀 !!!", [], "node")).toBe("node");
    expect(uniqueName("42 Deploy", [], "workflow")).toBe("deploy");
    expect(uniqueName("A very long name that does not fit on a card", [], "node")).toBe("a-very-long-name-that-do");
  });

  it("skips the names already taken", () => {
    expect(uniqueName("Jack", ["jack"], "node")).toBe("jack-2");
    expect(uniqueName("Jack", ["jack", "jack-2"], "node")).toBe("jack-3");
    expect(uniqueName("A very long name that does not fit on a card", ["a-very-long-name-that-do"], "node")).toBe("a-very-long-name-that-2");
  });

  it("accepts any non-empty title on nodes and workflows", () => {
    const node = { name: "jack-v2", title: "Jack !!! (v2)", description: "Ask", kind: "human", interface: "decision", outcomes: ["yes"] };
    expect(Node.parse(node).title).toBe("Jack !!! (v2)");
    expect(Node.safeParse({ ...node, title: " " }).error?.issues[0]?.message).toBe("Enter a name.");
    expect(Workflow.parse({ name: "ship-it", title: "Ship it! 🚀", description: "Deliver" }).title).toBe("Ship it! 🚀");
  });
});
