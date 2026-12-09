import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STATE_ENV = "OPENCLAW_STATE_DIR";

describe("community-plugins service singletons", () => {
  let savedState: string | undefined;

  beforeEach(() => {
    savedState = process.env[STATE_ENV];
    vi.resetModules();
  });

  afterEach(() => {
    if (savedState === undefined) {
      delete process.env[STATE_ENV];
    } else {
      process.env[STATE_ENV] = savedState;
    }
    vi.resetModules();
  });

  it("roots the manager at <stateDir>/community-plugins", async () => {
    const stateDir = path.resolve("/tmp/cle-g12-state-a");
    process.env[STATE_ENV] = stateDir;
    const { communityPluginManager } = await import("./service.js");
    expect(communityPluginManager.rootDir).toBe(path.join(stateDir, "community-plugins"));
  });

  it("exports a host and manager that are stable across imports", async () => {
    process.env[STATE_ENV] = path.resolve("/tmp/cle-g12-state-c");
    const first = await import("./service.js");
    const second = await import("./service.js");
    expect(second.communityPluginManager).toBe(first.communityPluginManager);
    expect(second.communityPluginHost).toBe(first.communityPluginHost);
  });

  it("exports the manager and host as distinct objects", async () => {
    process.env[STATE_ENV] = path.resolve("/tmp/cle-g12-state-d");
    const { communityPluginManager, communityPluginHost } = await import("./service.js");
    expect(communityPluginHost).not.toBe(communityPluginManager);
    expect(typeof communityPluginHost.ensureLoaded).toBe("function");
    expect(typeof communityPluginHost.reload).toBe("function");
  });

  it("re-resolves the root when the module is re-imported under a new state dir", async () => {
    process.env[STATE_ENV] = path.resolve("/tmp/cle-g12-state-e1");
    const a = await import("./service.js");
    const rootA = a.communityPluginManager.rootDir;
    vi.resetModules();
    process.env[STATE_ENV] = path.resolve("/tmp/cle-g12-state-e2");
    const b = await import("./service.js");
    expect(b.communityPluginManager.rootDir).not.toBe(rootA);
    expect(b.communityPluginManager).not.toBe(a.communityPluginManager);
  });
});
