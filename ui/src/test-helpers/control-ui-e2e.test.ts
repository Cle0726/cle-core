// Control UI tests cover control ui e2e behavior.
import { afterEach, describe, expect, it } from "vitest";
import {
  createControlUiMockGatewayInitScript,
  resolvePlaywrightChromiumExecutablePath,
  systemChromiumExecutableCandidates,
} from "./control-ui-e2e.ts";

describe("resolvePlaywrightChromiumExecutablePath", () => {
  it("uses a runnable system Chromium when the cached Playwright executable cannot start", () => {
    const systemExecutable = systemChromiumExecutableCandidates[1];

    expect(
      resolvePlaywrightChromiumExecutablePath(
        "/cache/chromium/chrome",
        {},
        (candidate) => candidate === systemExecutable,
      ),
    ).toBe(systemExecutable);
  });

  it("keeps explicit Chromium overrides authoritative", () => {
    expect(
      resolvePlaywrightChromiumExecutablePath(
        "/cache/chromium/chrome",
        { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: " /custom/chromium " },
        () => false,
      ),
    ).toBe("/custom/chromium");
  });
});

type SessionRow = Record<string, unknown> & { key: string };
type InPageGateway = {
  patchSession: (key: string, patch: Record<string, unknown>) => void;
};

describe("mock Gateway patchSession", () => {
  const originalWebSocket = window.WebSocket;

  afterEach(() => {
    window.WebSocket = originalWebSocket;
    delete (window as Window & { openclawControlUiE2eGateway?: unknown })
      .openclawControlUiE2eGateway;
  });

  function install(sessionKey: string): InPageGateway {
    new Function(createControlUiMockGatewayInitScript({ sessionKey }))();
    const gateway = (window as Window & { openclawControlUiE2eGateway?: InPageGateway })
      .openclawControlUiE2eGateway;
    if (!gateway) {
      throw new Error("mock Gateway was not installed");
    }
    return gateway;
  }

  async function listSessions(): Promise<SessionRow[]> {
    const socket = new window.WebSocket("ws://control-ui-e2e.test/gateway");
    await new Promise((resolve) => {
      socket.addEventListener("open", resolve, { once: true });
    });
    const response = new Promise<SessionRow[]>((resolve) => {
      socket.addEventListener("message", (event) => {
        const frame = JSON.parse(String((event as MessageEvent).data));
        if (frame.type === "res" && frame.id === "list-1") {
          resolve(frame.payload.sessions);
        }
      });
    });
    socket.send(JSON.stringify({ id: "list-1", method: "sessions.list", params: {}, type: "req" }));
    const sessions = await response;
    socket.close();
    return sessions;
  }

  it("reports no active run until a scripted run patches the session row", async () => {
    const gateway = install("agent:main:main");

    const before = await listSessions();
    expect(before.find((row) => row.key === "agent:main:main")?.hasActiveRun).toBe(false);

    gateway.patchSession("agent:main:main", { hasActiveRun: true, activeRunId: "run-1" });
    const during = await listSessions();
    const row = during.find((candidate) => candidate.key === "agent:main:main");
    expect(row).toMatchObject({
      activeRunId: "run-1",
      displayName: "Main",
      hasActiveRun: true,
    });

    // Later patches merge into earlier ones rather than replacing them.
    gateway.patchSession("agent:main:main", { hasActiveRun: false });
    const after = await listSessions();
    expect(after.find((candidate) => candidate.key === "agent:main:main")).toMatchObject({
      activeRunId: "run-1",
      hasActiveRun: false,
    });
  });
});
