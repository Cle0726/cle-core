// Real-gateway proof for the metre-web sidebar's archive-then-delete contract:
// an operator holding exactly operator.read + operator.write (the scopes
// apps/metre-web/src/main.ts requests) pins / archives / deletes sessions
// through the real sessions.create / sessions.patch / sessions.list /
// sessions.delete handlers and the real method-scope checks. Nothing in the
// gateway is mocked. Carried over from the closed #574.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearConfigCache, clearRuntimeConfigSnapshot } from "../config/config.js";
import { clearSessionStoreCacheForTest } from "../config/sessions/store.js";
import { captureEnv, deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import type { GatewayClient } from "./client.js";
import { startGatewayServer } from "./server.js";
import {
  connectGatewayClient,
  disconnectGatewayClient,
  getFreeGatewayPort,
} from "./test-helpers.e2e.js";

type ListedSession = { key: string; pinned?: boolean; archived?: boolean };

const TOKEN = "sidebar-mgmt-e2e-token";
const TEST_ENV_KEYS = [
  "HOME",
  "OPENCLAW_STATE_DIR",
  "OPENCLAW_CONFIG_PATH",
  "OPENCLAW_GATEWAY_URL",
  "OPENCLAW_GATEWAY_TOKEN",
  "OPENCLAW_GATEWAY_PASSWORD",
  "OPENCLAW_GATEWAY_PORT",
];
// The first sessions.delete cold-loads the plugin runtime for session cleanup
// (about 65s on a cold in-process gateway), so deletes get a generous timeout.
const DELETE_TIMEOUT_MS = 200_000;

describe("sidebar management against a real gateway", () => {
  let tmp: string;
  let server: Awaited<ReturnType<typeof startGatewayServer>> | undefined;
  let writer: GatewayClient | undefined;
  let reader: GatewayClient | undefined;
  let envSnapshot: ReturnType<typeof captureEnv> | undefined;

  const w = (): GatewayClient => {
    if (!writer) {
      throw new Error("writer not connected");
    }
    return writer;
  };
  const r = (): GatewayClient => {
    if (!reader) {
      throw new Error("reader not connected");
    }
    return reader;
  };
  // sessions.list returns active rows by default; archived rows need archived: true.
  const listRow = async (key: string, archived = false): Promise<ListedSession | undefined> => {
    const listed = await w().request<{ sessions: ListedSession[] }>(
      "sessions.list",
      archived ? { archived: true } : {},
    );
    return listed.sessions.find((row) => row.key === key);
  };
  const create = async (label: string): Promise<string> => {
    const created = await w().request<{ key?: string }>("sessions.create", { label });
    expect(typeof created.key).toBe("string");
    return String(created.key);
  };

  beforeAll(async () => {
    envSnapshot = captureEnv(TEST_ENV_KEYS);
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sidebar-mgmt-e2e-"));
    const stateDir = path.join(tmp, ".openclaw");
    await fs.mkdir(stateDir, { recursive: true });
    setTestEnvValue("HOME", tmp);
    setTestEnvValue("OPENCLAW_STATE_DIR", stateDir);
    deleteTestEnvValue("OPENCLAW_CONFIG_PATH");
    deleteTestEnvValue("OPENCLAW_GATEWAY_URL");
    deleteTestEnvValue("OPENCLAW_GATEWAY_TOKEN");
    deleteTestEnvValue("OPENCLAW_GATEWAY_PASSWORD");

    const port = await getFreeGatewayPort();
    const url = `ws://127.0.0.1:${port}`;
    setTestEnvValue("OPENCLAW_GATEWAY_PORT", String(port));
    server = await startGatewayServer(port, {
      bind: "loopback",
      auth: { mode: "token", token: TOKEN },
      controlUiEnabled: false,
      sidecarStartup: "defer",
    });
    writer = await connectGatewayClient({
      url,
      token: TOKEN,
      clientDisplayName: "sidebar writer",
      scopes: ["operator.read", "operator.write"],
      timeoutMs: 60_000,
    });
    reader = await connectGatewayClient({
      url,
      token: TOKEN,
      clientDisplayName: "sidebar reader",
      scopes: ["operator.read"],
      timeoutMs: 60_000,
    });
  }, 120_000);

  afterAll(async () => {
    await Promise.allSettled([
      writer ? disconnectGatewayClient(writer) : undefined,
      reader ? disconnectGatewayClient(reader) : undefined,
    ]);
    await server?.close();
    envSnapshot?.restore();
    clearRuntimeConfigSnapshot();
    clearConfigCache();
    clearSessionStoreCacheForTest();
    if (tmp) {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it("pin survives a fresh sessions.list, and unpin clears it", async () => {
    const key = await create("pin-me");
    await w().request("sessions.patch", { key, pinned: true });
    expect((await listRow(key))?.pinned).toBe(true);
    await w().request("sessions.patch", { key, pinned: false });
    expect((await listRow(key))?.pinned).not.toBe(true);
  });

  it("archive survives a fresh sessions.list and clears the pin", async () => {
    const key = await create("archive-me");
    await w().request("sessions.patch", { key, pinned: true });
    await w().request("sessions.patch", { key, archived: true });
    expect(await listRow(key)).toBeUndefined();
    const row = await listRow(key, true);
    expect(row).toBeDefined();
    expect(row?.pinned).not.toBe(true);
  });

  it("an archived session cannot be pinned until it is restored", async () => {
    const key = await create("pin-archived");
    await w().request("sessions.patch", { key, archived: true });
    await expect(w().request("sessions.patch", { key, pinned: true })).rejects.toThrow(
      /cannot pin an archived session/i,
    );
    await w().request("sessions.patch", { key, archived: false });
    await w().request("sessions.patch", { key, pinned: true });
    expect((await listRow(key))?.pinned).toBe(true);
  });

  it("a read-only operator cannot pin, archive or delete", async () => {
    const key = await create("read-only-target");
    await expect(r().request("sessions.patch", { key, pinned: true })).rejects.toThrow(
      /operator\.write|scope|missing/i,
    );
    await expect(r().request("sessions.patch", { key, archived: true })).rejects.toThrow(
      /operator\.write|scope|missing/i,
    );
    await w().request("sessions.patch", { key, archived: true });
    await expect(
      r().request("sessions.delete", { key, deleteTranscript: true, archivedOnly: true }),
    ).rejects.toThrow(/operator\.write|scope|missing/i);
    expect(await listRow(key, true)).toBeDefined();
  });

  it("archivedOnly delete is refused for an active row and works after archiving", async () => {
    const key = await create("delete-me");
    await expect(
      w().request("sessions.delete", { key, deleteTranscript: true, archivedOnly: true }),
    ).rejects.toThrow(/not archived/i);
    expect(await listRow(key)).toBeDefined();
    await w().request("sessions.patch", { key, archived: true });
    await w().request(
      "sessions.delete",
      { key, deleteTranscript: true, archivedOnly: true },
      { timeoutMs: DELETE_TIMEOUT_MS },
    );
    expect(await listRow(key, true)).toBeUndefined();
    expect(await listRow(key)).toBeUndefined();
  }, 280_000);

  it("a write-scoped delete without archivedOnly is refused", async () => {
    const key = await create("no-flag-delete");
    await w().request("sessions.patch", { key, archived: true });
    await expect(w().request("sessions.delete", { key, deleteTranscript: true })).rejects.toThrow(
      /operator\.admin|scope|missing/i,
    );
    expect(await listRow(key, true)).toBeDefined();
  });
});
