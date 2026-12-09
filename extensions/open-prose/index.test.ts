import { createTestPluginApi } from "openclaw/plugin-sdk/plugin-test-api";
// Open Prose tests cover plugin entry metadata and the no-op registration contract.
import { describe, expect, it, vi } from "vitest";
import openProsePlugin from "./index.js";

describe("open-prose plugin", () => {
  it("exposes the expected plugin identity", () => {
    expect(openProsePlugin.id).toBe("open-prose");
    expect(openProsePlugin.name).toBe("OpenProse");
    expect(openProsePlugin.description).toBe("Plugin-shipped prose skills bundle");
  });

  it("registers without adding tools, hooks, routes or providers", () => {
    const registerTool = vi.fn();
    const registerHook = vi.fn();
    const registerHttpRoute = vi.fn();
    const registerProvider = vi.fn();
    const api = createTestPluginApi({
      id: "open-prose",
      name: "OpenProse",
      registerTool,
      registerHook,
      registerHttpRoute,
      registerProvider,
    });

    expect(() => openProsePlugin.register(api)).not.toThrow();
    expect(registerTool).not.toHaveBeenCalled();
    expect(registerHook).not.toHaveBeenCalled();
    expect(registerHttpRoute).not.toHaveBeenCalled();
    expect(registerProvider).not.toHaveBeenCalled();
  });
});
