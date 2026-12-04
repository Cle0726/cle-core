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
  const options: PublicProgressControllerOptions = {
    getSessionKey: () => "agent:main:main",
    getAssistantName: () => "Assistant",
    getSettings: () => settings(),
    applySettings: vi.fn(),
    renameAssistant: vi.fn(),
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
    controller: createPublicProgressController(options),
  };
}

describe("createPublicProgressController", () => {
  it("migrates settings once and persists the flag", () => {
    const { controller, options, memory } = makeHarness();
    controller.prepare();
    expect(options.applySettings).toHaveBeenCalledWith(
      settings({ chatShowThinking: false, chatPersistCommentary: true }),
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

  it("dispose is safe to call repeatedly", () => {
    const { controller } = makeHarness();
    controller.prepare();
    expect(() => {
      controller.dispose();
      controller.dispose();
    }).not.toThrow();
  });
});
