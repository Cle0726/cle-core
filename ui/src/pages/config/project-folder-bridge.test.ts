import { describe, expect, it, vi } from "vitest";
import {
  absoluteProjectPath,
  installProjectFolderBridge,
  pickedFolderPath,
  PROJECT_FOLDER_RESULT_KEY,
  PROJECT_FOLDER_TIMEOUT_MS,
  type ProjectFolderTarget,
} from "./project-folder-bridge.ts";

function makeTarget(withShell = true) {
  const posted: unknown[] = [];
  const target = {
    setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id: unknown) => globalThis.clearTimeout(id as number),
    ...(withShell
      ? {
          webkit: {
            messageHandlers: {
              laolaoProjectFolder: { postMessage: (m: unknown) => posted.push(m) },
            },
          },
        }
      : {}),
  } as unknown as ProjectFolderTarget;
  return { target, posted };
}

describe("absoluteProjectPath / pickedFolderPath", () => {
  it("accepts posix, drive and UNC paths only", () => {
    expect(absoluteProjectPath("/Users/a")).toBe(true);
    expect(absoluteProjectPath("C:\\work")).toBe(true);
    expect(absoluteProjectPath("\\\\srv\\share")).toBe(true);
    expect(absoluteProjectPath("rel/dir")).toBe(false);
    expect(absoluteProjectPath("/a\nb")).toBe(false);
    expect(absoluteProjectPath(7)).toBe(false);
  });
  it("drops cancelled / timeout / error / relative payloads", () => {
    expect(pickedFolderPath({ path: "/x" })).toBe("/x");
    expect(pickedFolderPath({ path: "/x", cancelled: true })).toBeNull();
    expect(pickedFolderPath({ timeout: true })).toBeNull();
    expect(pickedFolderPath({ error: true })).toBeNull();
    expect(pickedFolderPath({ path: "rel" })).toBeNull();
    expect(pickedFolderPath(null)).toBeNull();
  });
});

describe("installProjectFolderBridge", () => {
  it("stays inert when a legacy callback already exists", () => {
    const { target } = makeTarget();
    const legacy = () => {};
    target[PROJECT_FOLDER_RESULT_KEY] = legacy;
    expect(installProjectFolderBridge(target)).toBeNull();
    expect(target[PROJECT_FOLDER_RESULT_KEY]).toBe(legacy);
  });

  it("publishes the callback and resolves a choose() by requestId", async () => {
    const { target, posted } = makeTarget();
    const bridge = installProjectFolderBridge(target)!;
    expect(bridge.available()).toBe(true);
    const pending = bridge.choose("/old");
    const msg = posted[0] as { action: string; context: string; requestId: string; path: string };
    expect(msg).toMatchObject({ action: "choose", context: "qq", path: "/old" });
    (target[PROJECT_FOLDER_RESULT_KEY] as (p: unknown) => void)({
      requestId: "other",
      path: "/no",
    });
    (target[PROJECT_FOLDER_RESULT_KEY] as (p: unknown) => void)({
      requestId: msg.requestId,
      path: "/new",
    });
    await expect(pending).resolves.toEqual({ requestId: msg.requestId, path: "/new" });
  });

  it("ignores non-object payloads and reports error without a shell", async () => {
    const { target } = makeTarget(false);
    const bridge = installProjectFolderBridge(target)!;
    expect(bridge.available()).toBe(false);
    expect(() => (target[PROJECT_FOLDER_RESULT_KEY] as (p: unknown) => void)(null)).not.toThrow();
    await expect(bridge.choose()).resolves.toEqual({ error: true });
  });

  it("times out when the shell never answers", async () => {
    vi.useFakeTimers();
    try {
      const { target } = makeTarget();
      target.setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms);
      const bridge = installProjectFolderBridge(target)!;
      const pending = bridge.choose();
      vi.advanceTimersByTime(PROJECT_FOLDER_TIMEOUT_MS + 1);
      await expect(pending).resolves.toEqual({ timeout: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
