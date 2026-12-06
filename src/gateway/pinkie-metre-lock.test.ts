/** C.le. coverage for Super Pinkie patch apply-metre-lock (K3 #33): module unit tests. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PINKIE_METRE_LOCK_MESSAGE, pinkieMetreLockBlock } from "./pinkie-metre-lock.js";

const METRE_GATE_KEY = Symbol.for("pinkie.metreLock.v1");
const RELEASE_RUNTIME_KEY = Symbol.for("pinkie.metreLock.releaseRuntime.v1");
const globals = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => {
  delete globals[METRE_GATE_KEY];
  delete globals[RELEASE_RUNTIME_KEY];
  vi.unstubAllEnvs();
});

describe("C.le. Metre lock gate (apply-metre-lock)", () => {
  it("uses the live gate's refusal when the plugin publishes one", () => {
    const checkGatewayRequest = vi.fn(() => "locked by plugin");
    globals[METRE_GATE_KEY] = { checkGatewayRequest };

    expect(pinkieMetreLockBlock("chat.send", { sessionKey: "agent:metre:main" })).toBe(
      "locked by plugin",
    );
    expect(checkGatewayRequest).toHaveBeenCalledWith("chat.send", {
      sessionKey: "agent:metre:main",
    });
  });

  it("trusts an unlocked live gate even on a release runtime", () => {
    globals[METRE_GATE_KEY] = { checkGatewayRequest: () => "" };
    globals[RELEASE_RUNTIME_KEY] = true;

    expect(pinkieMetreLockBlock("chat.send", { sessionKey: "agent:metre:main" })).toBeUndefined();
    expect(pinkieMetreLockBlock("pinkie.metre.board", {})).toBeUndefined();
  });

  it("lets everything through on a non-release runtime without the plugin", () => {
    globals[RELEASE_RUNTIME_KEY] = false;

    expect(pinkieMetreLockBlock("chat.send", { sessionKey: "agent:metre:main" })).toBeUndefined();
    expect(pinkieMetreLockBlock("pinkie.metre.board", {})).toBeUndefined();
  });

  it("fails closed from guard-build.json when the plugin is missing", () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-metre-lock-"));
    try {
      const guardFile = path.join(
        stateDir,
        "extensions",
        "pinkie-mode-architecture",
        "guard-build.json",
      );
      fs.mkdirSync(path.dirname(guardFile), { recursive: true });
      fs.writeFileSync(guardFile, JSON.stringify({ guard: true }));
      vi.stubEnv("OPENCLAW_STATE_DIR", stateDir);

      expect(pinkieMetreLockBlock("chat.send", { sessionKey: "agent:metre:main" })).toBe(
        PINKIE_METRE_LOCK_MESSAGE,
      );
      expect(globals[RELEASE_RUNTIME_KEY]).toBe(true);
    } finally {
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  describe("release runtime without the plugin", () => {
    it.each([
      ["chat.send", { sessionKey: "agent:metre:main", message: "hi" }],
      ["chat.send", { sessionKey: "AGENT:METRE" }],
      ["sessions.create", { agentId: "metre", key: "agent:metre:new" }],
      ["sessions.send", { key: "agent:metre:main", message: "hi" }],
      ["agent", { agent: "Metre", prompt: "hi" }],
      ["chat.inject", { mode: "metre" }],
      ["cron.add", { job: { agentId: "metre", payload: { message: "hi" } } }],
      ["sessions.list", { keys: ["agent:main:main", "agent:metre:x"] }],
      ["pinkie.metre.board", {}],
      ["metre.board.snapshot", {}],
      ["metre.board.pendingCount", {}],
      ["metre.board.externalVoices", {}],
      ["pinkie.metre.today", { sessionKey: "agent:metre:main" }],
      ["pinkie.metre.today", { folder: "/tmp/x" }],
      ["pinkie.metre.today", { scope: "all" }],
      ["agents.update", { id: "metre", name: "x" }],
      ["pinkie.quiet.set", { quiet: true }],
    ] as const)("blocks %s %j", (method, params) => {
      globals[RELEASE_RUNTIME_KEY] = true;
      expect(pinkieMetreLockBlock(method, params)).toBe(PINKIE_METRE_LOCK_MESSAGE);
    });

    it.each([
      ["pinkie.metre.today", { date: "2026-11-18" }],
      ["pinkie.metre.today", undefined],
      ["pinkie.guard.status", {}],
      ["pinkie.guard.metreStatus", {}],
      ["pinkie.guard.metreUnlock", { sessionKey: "agent:metre:main" }],
      ["pinkie.guard.metreLock", {}],
      ["chat.send", { sessionKey: "agent:main:main", message: "talk to agent:metre:main" }],
      ["chat.send", { sessionKey: "agent:metrex:main" }],
      ["chat.send", { sessionKey: "agent:main:main", content: { sessionKey: "agent:metre:x" } }],
      ["agents.update", { id: "main" }],
      ["pinkie.quiet.set", { quiet: false }],
    ] as const)("allows %s %j", (method, params) => {
      globals[RELEASE_RUNTIME_KEY] = true;
      expect(pinkieMetreLockBlock(method, params)).toBeUndefined();
    });

    it("stops looking past nesting depth 4", () => {
      globals[RELEASE_RUNTIME_KEY] = true;
      const nested = (depth: number): Record<string, unknown> =>
        depth === 0 ? { sessionKey: "agent:metre:x" } : { inner: nested(depth - 1) };

      expect(pinkieMetreLockBlock("x.y", nested(4))).toBe(PINKIE_METRE_LOCK_MESSAGE);
      expect(pinkieMetreLockBlock("x.y", nested(5))).toBeUndefined();
    });
  });

  describe("live gate with metre.* prefix defense in depth", () => {
    for (const method of [
      "metre.board.snapshot",
      "metre.board.pendingCount",
      "metre.board.externalVoices",
    ]) {
      it(`blocks ${method} when the live gate reports locked`, () => {
        // Older live plugins do not include metre.* in checkGatewayRequest.
        globals[METRE_GATE_KEY] = { checkGatewayRequest: () => "", isLocked: () => true };

        expect(pinkieMetreLockBlock(method, {})).toBe(PINKIE_METRE_LOCK_MESSAGE);
      });
    }

    it("allows non-metre methods when the live gate reports locked", () => {
      globals[METRE_GATE_KEY] = { checkGatewayRequest: () => "", isLocked: () => true };

      expect(pinkieMetreLockBlock("agents.bridge.availability", {})).toBeUndefined();
      expect(pinkieMetreLockBlock("chat.send", { sessionKey: "agent:main:main" })).toBeUndefined();
    });

    it("allows metre board methods when the live gate reports unlocked", () => {
      globals[METRE_GATE_KEY] = { checkGatewayRequest: () => "", isLocked: () => false };

      expect(pinkieMetreLockBlock("metre.board.snapshot", {})).toBeUndefined();
    });
  });

  it("allows metre.board.snapshot on a non-release runtime without the plugin", () => {
    globals[RELEASE_RUNTIME_KEY] = false;

    expect(pinkieMetreLockBlock("metre.board.snapshot", {})).toBeUndefined();
  });
});
