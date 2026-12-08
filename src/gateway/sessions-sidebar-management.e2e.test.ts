// Real-gateway proof for the metre-web sidebar (#574): an operator holding
// exactly operator.read + operator.write (the scopes apps/metre-web/src/main.ts
// requests) pins / archives / deletes sessions through the real sessions.patch /
// sessions.list / sessions.delete handlers and the real method-scope checks.
// Nothing in the gateway is mocked.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GatewayClient } from "./client.js";
import { startGatewayServer } from "./server.js";
import {
  connectGatewayClient,
  disconnectGatewayClient,
  getFreeGatewayPort,
} from "./test-helpers.e2e.js";

type ListedSession = { key: string; pinned?: boolean; archived?: boolean };

const TOKEN = "sidebar-mgmt-e2e-token";
// The first sessions.delete cold-loads the plugin runtime for session cleanup
// (about 65s on a cold in-process gateway), so deletes get a generous timeout.
const DELETE_TIMEOUT_MS = 200_000;

describe("sidebar management against a real gateway", () => {
  let tmp: string;
  let url: string;
  let server: Awaited<ReturnType<typeof startGatewayServer>>;
  let writer: GatewayClient;
  let reader: GatewayClient;
  const saved: Record<string, string | undefined> = {};

  // sessions.list returns active rows by default; archived rows need archived: true.
  const listRow = async (key: string, archived = false): Promise<ListedSession | undefined> => {
    const listed = await writer.request<{ sessions: ListedSession[] }>(
      "sessions.list",
      archived ? { archived: true } : {},
    );
    return listed.sessions.find((row) => row.key === key);
  };
  const create = async (label: string): Promise<string> => {
    const created = await writer.request<{ key?: string }>("sessions.create", { label });
    expect(typeof created.key).toBe("string");
    return String(created.key);
  };

  beforeAll(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sidebar-mgmt-e2e-"));
    for (const name of ["OPENCLAW_STATE_DIR", "OPENCLAW_HOME", "OPENCLAW_CONFIG_PATH"]) {
      saved[name] = process.env[name];
    }
    process.env.OPENCLAW_STATE_DIR = path.join(tmp, "state");
    process.env.OPENCLAW_HOME = tmp;
    const configPath = path.join(tmp, "openclaw.json");
    await fs.writeFile(
      configPath,
      `${JSON.stringify({ gateway: { auth: { mode: "token", token: TOKEN } } })}\n`,
    );
    process.env.OPENCLAW_CONFIG_PATH = configPath;
    const port = await getFreeGatewayPort();
    server = await startGatewayServer(port, {
      bind: "loopback",
      auth: { mode: "token", token: TOKEN },
      controlUiEnabled: false,
    });
    url = `ws://127.0.0.1:${port}`;
    writer = await connectGatewayClient({
      url,
      token: TOKEN,
      scopes: ["operator.read", "operator.write"],
    });
    reader = await connectGatewayClient({ url, token: TOKEN, scopes: ["operator.read"] });
  }, 90_000);

  afterAll(async () => {
    await Promise.allSettled([
      writer ? disconnectGatewayClient(writer) : undefined,
      reader ? disconnectGatewayClient(reader) : undefined,
    ]);
    await server?.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("pin survives a fresh sessions.list, and unpin clears it", async () => {
    const key = await create("pin-me");
    await writer.request("sessions.patch", { key, pinned: true });
    expect((await listRow(key))?.pinned).toBe(true);
    await writer.request("sessions.patch", { key, pinned: false });
    expect((await listRow(key))?.pinned).not.toBe(true);
  });

  it("archive survives a fresh sessions.list and clears the pin", async () => {
    const key = await create("archive-me");
    await writer.request("sessions.patch", { key, pinned: true });
    await writer.request("sessions.patch", { key, archived: true });
    expect(await listRow(key)).toBeUndefined();
    const row = await listRow(key, true);
    expect(row).toBeDefined();
    expect(row?.pinned).not.toBe(true);
  });

  it("a read-only operator cannot pin or archive", async () => {
    const key = await create("read-only-target");
    await expect(reader.request("sessions.patch", { key, pinned: true })).rejects.toThrow(
      /operator\.write|scope|missing/i,
    );
    await expect(reader.request("sessions.patch", { key, archived: true })).rejects.toThrow(
      /operator\.write|scope|missing/i,
    );
    expect((await listRow(key))?.pinned).not.toBe(true);
  });

  it("archivedOnly delete is refused for an active row and works after archiving", async () => {
    const key = await create("delete-me");
    await expect(
      writer.request("sessions.delete", { key, deleteTranscript: true, archivedOnly: true }),
    ).rejects.toThrow(/not archived/i);
    expect(await listRow(key)).toBeDefined();
    await writer.request("sessions.patch", { key, archived: true });
    await writer.request(
      "sessions.delete",
      { key, deleteTranscript: true, archivedOnly: true },
      { timeoutMs: DELETE_TIMEOUT_MS },
    );
    expect(await listRow(key, true)).toBeUndefined();
    expect(await listRow(key)).toBeUndefined();
  }, 280_000);

  it("a write-scoped delete without archivedOnly is refused", async () => {
    const key = await create("no-flag-delete");
    await writer.request("sessions.patch", { key, archived: true });
    await expect(
      writer.request("sessions.delete", { key, deleteTranscript: true }),
    ).rejects.toThrow(/operator\.admin|scope|missing/i);
    expect(await listRow(key, true)).toBeDefined();
  });
});
