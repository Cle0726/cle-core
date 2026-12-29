import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installLiteMode,
  LITE_ATTRIBUTE,
  LITE_CHANGE_EVENT,
  LITE_STORAGE_KEY,
  type LiteHandle,
  type LiteTarget,
} from "./lite-mode.ts";
import { installPlatformSurface } from "./platform-surface-boot.ts";

const handles: LiteHandle[] = [];

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  } as unknown as Storage;
}

function make(initial: Record<string, string> = {}, reduce = false) {
  const events = new EventTarget();
  const motion = {
    reduce,
    set: vi.fn((value: boolean) => {
      motion.reduce = value;
    }),
  };
  const target: LiteTarget = Object.assign(events as unknown as LiteTarget, {
    document,
    localStorage: memoryStorage(initial),
    __pinkieMotion: motion,
  });
  const handle = installLiteMode(target);
  if (handle) {
    handles.push(handle);
  }
  return { target, motion, handle: handle! };
}

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
});

describe("installLiteMode", () => {
  it("is off and leaves the page and motion alone by default", () => {
    const { handle, motion } = make();
    expect(handle.bridge.on).toBe(false);
    expect(document.documentElement.hasAttribute(LITE_ATTRIBUTE)).toBe(false);
    expect(motion.set).not.toHaveBeenCalled();
  });

  it("stays on when the platform surface boot retires the old lite switch", () => {
    make({ [LITE_STORAGE_KEY]: "full" });
    installPlatformSurface({ document }, () => "ANGLE (test)");
    expect(document.documentElement.hasAttribute(LITE_ATTRIBUTE)).toBe(true);
  });

  it("turns motion off with the layers and restores it afterwards", () => {
    const { handle, motion, target } = make();
    const seen: unknown[] = [];
    target.addEventListener?.(LITE_CHANGE_EVENT, (event) => {
      seen.push((event as CustomEvent).detail);
    });
    handle.bridge.set(true);
    expect(document.documentElement.hasAttribute(LITE_ATTRIBUTE)).toBe(true);
    expect(motion.reduce).toBe(true);
    expect(target.localStorage?.getItem(LITE_STORAGE_KEY)).toBe("full");

    handle.bridge.set(false);
    expect(document.documentElement.hasAttribute(LITE_ATTRIBUTE)).toBe(false);
    expect(motion.reduce).toBe(false);
    expect(target.localStorage?.getItem(LITE_STORAGE_KEY)).toBeNull();
    expect(seen).toEqual([{ on: true }, { on: false }]);
  });

  it("keeps a motion preference that was already reduced", () => {
    const { handle, motion } = make({}, true);
    handle.bridge.set(true);
    handle.bridge.set(false);
    expect(motion.reduce).toBe(true);
    expect(motion.set).not.toHaveBeenCalled();
  });

  it("comes back on after a restart without touching motion again", () => {
    const { handle, motion } = make({ [LITE_STORAGE_KEY]: "full" }, true);
    expect(handle.bridge.on).toBe(true);
    expect(document.documentElement.hasAttribute(LITE_ATTRIBUTE)).toBe(true);
    expect(motion.set).not.toHaveBeenCalled();
    handle.bridge.set(false);
    expect(motion.reduce).toBe(false);
  });

  it("installs once", () => {
    const { target } = make();
    expect(installLiteMode(target)).toBeNull();
  });
});

describe("999-lite-mode.css", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(path.resolve(here, "../styles/boot/999-lite-mode.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

  it("changes nothing while the switch is off: every selector needs data-pinkie-lite-mode", () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const selectors: string[] = [];
    for (const rule of Array.from(sheet.cssRules)) {
      selectors.push((rule as CSSStyleRule).selectorText);
    }
    expect(selectors.length).toBeGreaterThan(5);
    for (const list of selectors) {
      // Split on top-level commas only, so :is(a, b) stays one selector.
      let depth = 0;
      let part = "";
      const parts: string[] = [];
      for (const char of list) {
        depth += char === "(" ? 1 : char === ")" ? -1 : 0;
        if (char === "," && depth === 0) {
          parts.push(part);
          part = "";
        } else {
          part += char;
        }
      }
      parts.push(part);
      for (const selector of parts) {
        expect(selector.trim().startsWith("html[data-pinkie-lite-mode]"), selector).toBe(true);
      }
    }
  });

  it("never hides the thinking animation", () => {
    expect(css).not.toContain("cle-glyph");
    expect(css).not.toContain("cle-stage");
  });
});
