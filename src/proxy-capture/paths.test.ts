// Proxy capture path tests cover debug proxy artifact locations under the state dir.
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveDebugProxyBlobDir,
  resolveDebugProxyCertDir,
  resolveDebugProxyDbPath,
} from "./paths.js";

describe("debug proxy paths", () => {
  const env = { OPENCLAW_STATE_DIR: "/tmp/g26-state" } satisfies NodeJS.ProcessEnv;
  const root = path.join(path.resolve("/tmp/g26-state"), "debug-proxy");

  it("places the cert dir under debug-proxy/certs", () => {
    expect(resolveDebugProxyCertDir(env)).toBe(path.join(root, "certs"));
  });

  it("places the deprecated db path under debug-proxy", () => {
    expect(resolveDebugProxyDbPath(env)).toBe(path.join(root, "capture.sqlite"));
  });

  it("places the deprecated blob dir under debug-proxy", () => {
    expect(resolveDebugProxyBlobDir(env)).toBe(path.join(root, "blobs"));
  });

  it("follows OPENCLAW_STATE_DIR changes", () => {
    const other = resolveDebugProxyCertDir({ OPENCLAW_STATE_DIR: "/tmp/g26-other" });
    expect(other).not.toBe(resolveDebugProxyCertDir(env));
    expect(other).toContain("g26-other");
  });
});
