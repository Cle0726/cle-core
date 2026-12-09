/** Tests node-host config load/save/ensure behavior against an isolated state dir. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureNodeHostConfig, loadNodeHostConfig, saveNodeHostConfig } from "./config.js";

describe("node-host config", () => {
  let stateDir: string;
  let prevStateDir: string | undefined;

  beforeEach(async () => {
    prevStateDir = process.env.OPENCLAW_STATE_DIR;
    stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "node-host-config-"));
    process.env.OPENCLAW_STATE_DIR = stateDir;
  });

  afterEach(async () => {
    if (prevStateDir === undefined) {
      delete process.env.OPENCLAW_STATE_DIR;
    } else {
      process.env.OPENCLAW_STATE_DIR = prevStateDir;
    }
    await fs.rm(stateDir, { recursive: true, force: true });
  });

  it("returns null when no config file exists", async () => {
    await expect(loadNodeHostConfig()).resolves.toBeNull();
  });

  it("returns null when the config file is not valid JSON", async () => {
    await fs.writeFile(path.join(stateDir, "node.json"), "{not json", "utf8");
    await expect(loadNodeHostConfig()).resolves.toBeNull();
  });

  it("trims the stored node id and keeps display name and gateway", async () => {
    await fs.writeFile(
      path.join(stateDir, "node.json"),
      JSON.stringify({
        version: 1,
        nodeId: "  node-abc  ",
        displayName: "Box",
        gateway: { host: "gw.local", port: 8443, tls: true },
      }),
      "utf8",
    );
    const loaded = await loadNodeHostConfig();
    expect(loaded?.version).toBe(1);
    expect(loaded?.nodeId).toBe("node-abc");
    expect(loaded?.displayName).toBe("Box");
    expect(loaded?.gateway).toEqual({ host: "gw.local", port: 8443, tls: true });
  });

  it("generates a node id when the stored one is blank or the version is unknown", async () => {
    await fs.writeFile(
      path.join(stateDir, "node.json"),
      JSON.stringify({ version: 1, nodeId: "   " }),
      "utf8",
    );
    const blank = await loadNodeHostConfig();
    expect(blank?.nodeId).toMatch(/^[0-9a-f-]{36}$/);

    await fs.writeFile(
      path.join(stateDir, "node.json"),
      JSON.stringify({ version: 2, nodeId: "keep-me" }),
      "utf8",
    );
    const unknownVersion = await loadNodeHostConfig();
    expect(unknownVersion?.nodeId).not.toBe("keep-me");
    expect(unknownVersion?.nodeId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("saves config as JSON in the state dir with private permissions", async () => {
    await saveNodeHostConfig({ version: 1, nodeId: "saved-id", displayName: "Saved" });
    const filePath = path.join(stateDir, "node.json");
    const parsed = JSON.parse(await fs.readFile(filePath, "utf8"));
    expect(parsed.nodeId).toBe("saved-id");
    expect(parsed.displayName).toBe("Saved");
    if (process.platform !== "win32") {
      const stat = await fs.stat(filePath);
      expect(stat.mode & 0o777).toBe(0o600);
    }
  });

  it("ensureNodeHostConfig creates a config once and reuses its node id", async () => {
    const first = await ensureNodeHostConfig();
    expect(first.nodeId).toMatch(/^[0-9a-f-]{36}$/);
    const second = await ensureNodeHostConfig();
    expect(second.nodeId).toBe(first.nodeId);
    const onDisk = JSON.parse(await fs.readFile(path.join(stateDir, "node.json"), "utf8"));
    expect(onDisk.nodeId).toBe(first.nodeId);
  });
});
