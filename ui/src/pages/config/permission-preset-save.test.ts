import { describe, expect, it, vi } from "vitest";
import {
  PermissionPresetSaver,
  savePermissionPreset,
  type ConfigRequest,
} from "./permission-preset-save.ts";
import { matchingPreset } from "./user-settings-rules.ts";

const WORK_CONFIG = {
  tools: { profile: "coding", exec: { security: "allowlist" } },
  browser: { enabled: false },
  gateway: { port: 18789 },
};

function gateway(apply: (params: Record<string, unknown>) => unknown = () => ({ ok: true })) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const request = vi.fn<ConfigRequest>(async (method, params) => {
    calls.push([method, params]);
    if (method === "config.get") {
      return { hash: "h1", sourceConfig: structuredClone(WORK_CONFIG) };
    }
    return apply(params);
  });
  return { calls, request };
}

describe("savePermissionPreset", () => {
  it("reads a fresh snapshot and applies the merged preset against its hash", async () => {
    const { calls, request } = gateway();

    await expect(savePermissionPreset(request, "open", { sessionKey: "s1" })).resolves.toEqual({
      restartRequired: false,
    });

    expect(calls.map(([method]) => method)).toEqual(["config.get", "config.apply"]);
    const params = calls[1][1];
    expect(params.baseHash).toBe("h1");
    expect(params.sessionKey).toBe("s1");
    const applied = JSON.parse(String(params.raw));
    expect(matchingPreset(applied)).toBe("open");
    expect(applied.gateway).toEqual({ port: 18789 });
  });

  it("rejects when the gateway refuses the change", async () => {
    const { request } = gateway(() => ({ ok: false, error: "stale hash" }));
    await expect(savePermissionPreset(request, "chat")).rejects.toThrow("stale hash");
  });

  it("reports a gateway restart", async () => {
    const { request } = gateway(() => ({ ok: true, restart: { required: true } }));
    await expect(savePermissionPreset(request, "chat")).resolves.toEqual({
      restartRequired: true,
    });
  });
});

describe("PermissionPresetSaver", () => {
  it("sends the save request on click and highlights the choice while it is in flight", async () => {
    const { calls, request } = gateway();
    const onChange = vi.fn();
    const afterSave = vi.fn();
    const saver = new PermissionPresetSaver(onChange);

    const done = saver.select("open", request, { afterSave });
    expect(saver.active("work")).toBe("open");
    expect(onChange).toHaveBeenCalledTimes(1);

    await expect(done).resolves.toBe(true);
    expect(calls.map(([method]) => method)).toEqual(["config.get", "config.apply"]);
    expect(afterSave).toHaveBeenCalledTimes(1);
    expect(saver.error).toBeNull();
    expect(saver.active("open")).toBe("open");
  });

  it("rolls the highlight back and keeps the error when the save fails", async () => {
    const { request } = gateway(() => {
      throw new Error("gateway offline");
    });
    const afterSave = vi.fn();
    const saver = new PermissionPresetSaver(() => {});

    const done = saver.select("open", request, { afterSave });
    expect(saver.active("work")).toBe("open");
    await expect(done).resolves.toBe(false);

    expect(saver.active("work")).toBe("work");
    expect(saver.error).toBe("gateway offline");
    expect(afterSave).not.toHaveBeenCalled();
  });

  it("fails without a connected gateway and sends nothing", async () => {
    const saver = new PermissionPresetSaver(() => {});
    await expect(saver.select("chat", null)).resolves.toBe(false);
    expect(saver.active(null)).toBeNull();
    expect(saver.error).toMatch(/not connected/i);
  });

  it("queues quick successive clicks so each save reads the previous result", async () => {
    const { calls, request } = gateway();
    const saver = new PermissionPresetSaver(() => {});

    const first = saver.select("chat", request);
    const second = saver.select("open", request);
    expect(saver.active("work")).toBe("open");
    await Promise.all([first, second]);

    expect(calls.map(([method]) => method)).toEqual([
      "config.get",
      "config.apply",
      "config.get",
      "config.apply",
    ]);
    expect(matchingPreset(JSON.parse(String(calls[3][1].raw)))).toBe("open");
    expect(saver.pending).toBeNull();
  });
});
