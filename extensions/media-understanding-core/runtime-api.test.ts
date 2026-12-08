// Media Understanding Core tests cover the runtime re-export contract.
import * as sdkRuntime from "openclaw/plugin-sdk/media-understanding-runtime";
import { describe, expect, it } from "vitest";
import * as runtimeApi from "./runtime-api.js";
import * as localRuntime from "./src/runtime.js";

const EXPORTED_FUNCTIONS = [
  "describeImageFile",
  "describeImageFileWithModel",
  "describeVideoFile",
  "runMediaUnderstandingFile",
  "transcribeAudioFile",
] as const;

describe("media-understanding-core runtime exports", () => {
  it.each(EXPORTED_FUNCTIONS)("re-exports %s from the SDK runtime", (name) => {
    expect(typeof sdkRuntime[name]).toBe("function");
    expect(localRuntime[name]).toBe(sdkRuntime[name]);
  });

  it("runtime-api surfaces the same functions as src/runtime", () => {
    for (const name of EXPORTED_FUNCTIONS) {
      expect(runtimeApi[name]).toBe(localRuntime[name]);
    }
  });

  it("exposes only the documented runtime functions", () => {
    expect(Object.keys(runtimeApi).toSorted()).toEqual([...EXPORTED_FUNCTIONS].toSorted());
  });
});
