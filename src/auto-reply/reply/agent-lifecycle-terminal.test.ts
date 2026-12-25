import { describe, expect, it } from "vitest";
import { createAgentLifecycleTerminalBackstop } from "./agent-lifecycle-terminal.js";

describe("lifecycle terminal across retried attempts", () => {
  const backstop = () =>
    createAgentLifecycleTerminalBackstop({
      runId: "r",
      getLifecycleGeneration: () => "g",
      resolveTerminationFields: () => ({}),
    });
  const finishing = (error?: string) => ({
    stream: "lifecycle",
    data: { phase: "finishing", ...(error ? { error } : {}) },
  });

  it("drops the error of an attempt that was compacted and then succeeded", () => {
    const terminal = backstop();
    terminal.note(finishing("Context overflow"));
    terminal.note(finishing());

    expect(terminal.getDeferredError()).toBeUndefined();
  });

  it("keeps the error of the last attempt", () => {
    const terminal = backstop();
    terminal.note(finishing());
    terminal.note(finishing("Context overflow"));

    expect(terminal.getDeferredError()).toBe("Context overflow");
  });
});
