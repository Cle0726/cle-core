/* @vitest-environment jsdom */

// K6-15 progress controller: TDD contract for the native settings-migration
// and assistant-name alias runtime (coexistence-safe, no DOM observer).
import { describe, expect, it, vi } from "vitest";
import {
  createPublicProgressController,
  type PublicProgressControllerOptions,
} from "./public-progress-controller.ts";
import { PUBLIC_PROGRESS_STORAGE_KEY, type ProgressSettings } from "./public-progress.ts";

function settings(overrides: Partial<ProgressSettings> = {}): ProgressSettings {
  return {
    chatShowThinking: true,
    chatShowToolCalls: true,
    chatPersistCommentary: false,
    ...overrides,
  };
}

function makeHarness(overrides: Partial<PublicProgressControllerOptions> = {}) {
  const memory = new Map<string, string>();
  const pane = { name: "Assistant" };
  const options: PublicProgressControllerOptions = {
    getSessionKey: () => "agent:main:main",
    getAssistantName: () => pane.name,
    getSettings: () => settings(),
    applySettings: vi.fn(),
    renameAssistant: vi.fn((name: string) => {
      pane.name = name;
    }),
    requestUpdate: vi.fn(),
    storage: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
    },
    ...overrides,
  };
  return {
    options,
    memory,
    pane,
    controller: createPublicProgressController(options),
  };
}

describe("createPublicProgressController", () => {
  it("migrates settings once and persists the flag", () => {
    const { controller, options, memory } = makeHarness();
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledWith(
      settings({ chatShowThinking: true, chatPersistCommentary: true }),
    );
    expect(memory.get(PUBLIC_PROGRESS_STORAGE_KEY)).toBe("1");
  });

  it("does not re-migrate when the flag is already set", () => {
    const { controller, options, memory } = makeHarness();
    memory.set(PUBLIC_PROGRESS_STORAGE_KEY, "1");
    controller.prepare();
    expect(options.applySettings).not.toHaveBeenCalled();
  });

  it("aliases default assistant names on Pinkie sessions only", () => {
    const { controller, options } = makeHarness();
    controller.prepare();
    expect(options.renameAssistant).toHaveBeenCalledWith("碧琪");
    expect(options.requestUpdate).toHaveBeenCalled();
  });

  it("leaves a custom assistant name alone", () => {
    const { controller, options } = makeHarness({ getAssistantName: () => "Custom" });
    controller.prepare();
    expect(options.renameAssistant).not.toHaveBeenCalled();
  });

  it("leaves non-Pinkie sessions alone", () => {
    const { controller, options } = makeHarness({ getSessionKey: () => "agent:other:main" });
    controller.prepare();
    expect(options.renameAssistant).not.toHaveBeenCalled();
  });

  it("is idempotent: a second prepare with the same settings does not re-apply", () => {
    const { controller, options } = makeHarness();
    controller.prepare();
    vi.mocked(options.applySettings).mockClear();
    vi.mocked(options.renameAssistant).mockClear();
    controller.prepare();
    expect(options.applySettings).not.toHaveBeenCalled();
    expect(options.renameAssistant).not.toHaveBeenCalled();
  });

  it("re-applies the alias when the native identity load writes a default name back", () => {
    const { controller, options, pane } = makeHarness();
    controller.prepare();
    expect(pane.name).toBe("碧琪");
    pane.name = "main";
    controller.prepare();
    expect(pane.name).toBe("碧琪");
    expect(options.renameAssistant).toHaveBeenCalledTimes(2);
    expect(options.requestUpdate).toHaveBeenCalledTimes(2);
  });

  it("never overrides a custom name that arrives later", () => {
    const { controller, options, pane } = makeHarness();
    controller.prepare();
    pane.name = "小助手";
    controller.prepare();
    expect(pane.name).toBe("小助手");
    expect(options.renameAssistant).toHaveBeenCalledTimes(1);
  });

  it("migrates a v3 user to v4 and records an already-matching v4 preference", () => {
    const { controller, options, memory } = makeHarness({
      getSettings: () => settings({ chatPersistCommentary: true }),
    });
    memory.set("laolao:public-progress:v3", "1");
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledWith(settings({ chatPersistCommentary: true }));
    expect(memory.get(PUBLIC_PROGRESS_STORAGE_KEY)).toBe("1");
  });

  it("does not mark a not-yet-ready chat pane as migrated", () => {
    let key = "";
    const { controller, options, memory } = makeHarness({ getSessionKey: () => key });
    controller.prepare();
    expect(options.applySettings).not.toHaveBeenCalled();
    expect(memory.has(PUBLIC_PROGRESS_STORAGE_KEY)).toBe(false);
    key = "agent:main:main";
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledTimes(1);
    expect(memory.get(PUBLIC_PROGRESS_STORAGE_KEY)).toBe("1");
  });

  it("waits for actual readiness even with a key, and migrates a ready empty-key state", () => {
    let ready = false;
    let key = "agent:main:fallback";
    const { controller, options, memory } = makeHarness({
      isReady: () => ready,
      getSessionKey: () => key,
    });
    controller.prepare();
    expect(options.applySettings).not.toHaveBeenCalled();
    expect(memory.has(PUBLIC_PROGRESS_STORAGE_KEY)).toBe(false);
    key = "";
    ready = true;
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledTimes(1);
    expect(memory.get(PUBLIC_PROGRESS_STORAGE_KEY)).toBe("1");
    expect(options.renameAssistant).not.toHaveBeenCalled();
  });

  it("survives storage read/write failures and never keeps reapplying settings", () => {
    const storage = {
      getItem: vi.fn(() => {
        throw new Error("storage unavailable");
      }),
      setItem: vi.fn(() => {
        throw new Error("storage unavailable");
      }),
    };
    const { controller, options } = makeHarness({ storage });
    expect(() => controller.prepare()).not.toThrow();
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledTimes(1);
    expect(options.renameAssistant).toHaveBeenCalledWith("碧琪");
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    const later = makeHarness({ storage });
    later.controller.prepare();
    expect(later.options.applySettings).not.toHaveBeenCalled();
  });

  it("migrates all already-registered split panes in one v4 pass but never later panes", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: vi.fn((key: string, value: string) => {
        memory.set(key, value);
      }),
    };
    const first = makeHarness({ storage });
    const second = makeHarness({ storage, getSessionKey: () => "agent:project:split" });
    const removed = makeHarness({ storage });
    removed.controller.dispose();
    first.controller.prepare();
    expect(first.options.applySettings).toHaveBeenCalledTimes(1);
    expect(second.options.applySettings).toHaveBeenCalledTimes(1);
    expect(removed.options.applySettings).not.toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    second.controller.prepare();
    expect(second.options.applySettings).toHaveBeenCalledTimes(1);
    const later = makeHarness({
      storage,
      getSettings: () => settings({ chatShowThinking: false }),
    });
    later.controller.prepare();
    expect(later.options.applySettings).not.toHaveBeenCalled();
  });

  it("does not recurse into the migration when a split pane update re-enters prepare", () => {
    const storage = {
      getItem: () => null,
      setItem: vi.fn(() => {
        throw new Error("storage unavailable");
      }),
    };
    const first = makeHarness({ storage });
    const second = makeHarness({ storage });
    vi.mocked(first.options.applySettings).mockImplementation(() => second.controller.prepare());
    first.controller.prepare();
    expect(first.options.applySettings).toHaveBeenCalledTimes(1);
    expect(second.options.applySettings).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    first.controller.prepare();
    second.controller.prepare();
    expect(first.options.applySettings).toHaveBeenCalledTimes(1);
    expect(second.options.applySettings).toHaveBeenCalledTimes(1);
  });

  it("yields to the actual executable v4 script, but not an inert legacy entry", () => {
    const tag = document.createElement("script");
    tag.src = "/laolao-progress.js?v=fixture";
    tag.type = "application/x-pinkie-legacy";
    document.head.append(tag);
    try {
      const { controller, options } = makeHarness({ legacyActive: undefined });
      expect(controller.isLegacyActive()).toBe(false);
      tag.type = "text/javascript";
      expect(controller.isLegacyActive()).toBe(true);
      controller.prepare();
      expect(options.applySettings).not.toHaveBeenCalled();
      tag.remove();
      controller.prepare();
      expect(options.applySettings).toHaveBeenCalledTimes(1);
    } finally {
      tag.remove();
    }
  });

  it("dispose is safe to call repeatedly", () => {
    const { controller } = makeHarness();
    controller.prepare();
    expect(() => {
      controller.dispose();
      controller.dispose();
    }).not.toThrow();
  });
});
