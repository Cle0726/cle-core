// Legacy hook config tests cover backward-compatible internal handler detection.
import { describe, expect, it } from "vitest";
import { getLegacyInternalHookHandlers } from "./legacy-config.js";

describe("getLegacyInternalHookHandlers", () => {
  it("returns handlers from hooks.internal.handlers", () => {
    const handlers = [{ event: "command:new", module: "./h.js", export: "run" }];
    expect(getLegacyInternalHookHandlers({ hooks: { internal: { handlers } } })).toEqual(handlers);
  });

  it("returns an empty array when handlers are missing", () => {
    expect(getLegacyInternalHookHandlers({})).toEqual([]);
    expect(getLegacyInternalHookHandlers({ hooks: {} })).toEqual([]);
    expect(getLegacyInternalHookHandlers({ hooks: { internal: {} } })).toEqual([]);
  });

  it("returns an empty array when handlers is not an array", () => {
    expect(getLegacyInternalHookHandlers({ hooks: { internal: { handlers: "nope" } } })).toEqual(
      [],
    );
    expect(getLegacyInternalHookHandlers({ hooks: { internal: { handlers: {} } } })).toEqual([]);
  });

  it("tolerates null and undefined config", () => {
    expect(getLegacyInternalHookHandlers(undefined)).toEqual([]);
    expect(getLegacyInternalHookHandlers(null)).toEqual([]);
  });
});
