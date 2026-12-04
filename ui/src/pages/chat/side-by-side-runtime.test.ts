import { expect, it, vi } from "vitest";
import {
  registerSideBySideRuntime,
  sideBySideRuntimeActive,
  startSideBySideRuntimeEntry,
} from "./side-by-side-runtime.ts";

it("routes cross-component calls to a registered session and unregisters cleanly", () => {
  const start = vi.fn();
  const unregister = registerSideBySideRuntime({
    matches: (key) => key === "one",
    active: () => true,
    start,
  });
  expect(sideBySideRuntimeActive("one")).toBe(true);
  expect(sideBySideRuntimeActive("two")).toBe(false);
  expect(startSideBySideRuntimeEntry("one", "u1", "a1")).toBe(true);
  expect(start).toHaveBeenCalledWith("u1", "a1");
  unregister();
  expect(sideBySideRuntimeActive("one")).toBe(false);
  expect(startSideBySideRuntimeEntry("one", "u1", "a1")).toBe(false);
});
