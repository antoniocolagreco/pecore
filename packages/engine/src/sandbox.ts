export const sandboxUnavailableNote: string = "Protected mode is on, but no sandbox backend is available. No harness session was started. Turn Protected mode off to run without isolation.";

export class SandboxUnavailableError extends Error {
  constructor() {
    super(sandboxUnavailableNote);
    this.name = "SandboxUnavailableError";
  }
}

export function assertSandboxAvailable(protectedMode: boolean): void {
  if (protectedMode) throw new SandboxUnavailableError();
}
