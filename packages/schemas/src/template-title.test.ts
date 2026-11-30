import { describe, expect, it } from "vitest";
import { templateTitle } from "./template-title";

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
