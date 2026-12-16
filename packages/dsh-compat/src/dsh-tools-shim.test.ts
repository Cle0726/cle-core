// Tests the constants and re-exports of the @deepseek-ai/dsh-tools shim surface.
import { describe, expect, it } from "vitest";
import * as shim from "./dsh-tools-shim.js";

describe("dsh-tools shim", () => {
  it("exposes the reserved constants", () => {
    expect(shim.RUN_CODE_NAME).toBe("run_code");
    expect(shim.TOOL_ABORTED).toBe("ABORTED");
    expect(shim.TOOL_ABORTED_BEFORE_DISPATCH).toBe("ABORTED_BEFORE_DISPATCH");
  });

  it("re-exports HarnessError as a constructor", () => {
    expect(typeof shim.HarnessError).toBe("function");
  });
});
