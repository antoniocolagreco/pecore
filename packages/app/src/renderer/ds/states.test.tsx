import { describe, expect, it } from "vitest";
import { reasonLabel } from "./states";

describe("reasonLabel", () => {
  it("labels every engine failure reason for people", () => {
    expect(reasonLabel("HARNESS_ERROR")).toBe("Engine error");
    expect(reasonLabel("TIMEOUT")).toBe("Timed out");
    expect(reasonLabel("INVALID_OUTPUT")).toBe("Invalid output");
    expect(reasonLabel("READ_ONLY_VIOLATION")).toBe("Files changed unexpectedly");
    expect(reasonLabel("PROCESS_KILLED")).toBe("Process killed");
    expect(reasonLabel("COMMAND_NOT_FOUND")).toBe("Command not found");
    expect(reasonLabel("AGENT_UNAVAILABLE")).toBe("Agent unavailable");
    expect(reasonLabel("STALE_REVIEW")).toBe("Files changed during review");
  });

  it("keeps an unknown reason visible", () => {
    expect(reasonLabel("commit:failed")).toBe("commit:failed");
  });
});
