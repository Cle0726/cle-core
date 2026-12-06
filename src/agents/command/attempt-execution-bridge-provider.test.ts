// Verifies the pure CLI/harness-runtime -> agents-bridge adapter mapping for K8-1 P210,
// independent of attempt-execution.ts's wider runtime wiring.
import { describe, expect, it } from "vitest";
import { resolveBridgeProviderName } from "./attempt-execution-bridge-provider.js";

describe("resolveBridgeProviderName", () => {
  it("maps claude-cli to the claude bridge adapter", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "claude-cli",
        harnessRuntime: "openclaw",
      }),
    ).toBe("claude");
  });

  it("maps codex-cli to the codex bridge adapter", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "codex-cli",
        harnessRuntime: "openclaw",
      }),
    ).toBe("codex");
  });

  it("is case-insensitive and trims whitespace on the CLI provider id", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "  Claude-CLI  ",
        harnessRuntime: "openclaw",
      }),
    ).toBe("claude");
  });

  it("returns undefined for a CLI execution provider with no bridge adapter (google-gemini-cli)", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "google-gemini-cli",
        harnessRuntime: "openclaw",
      }),
    ).toBeUndefined();
  });

  it("returns undefined for qwen-cli", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "qwen-cli",
        harnessRuntime: "openclaw",
      }),
    ).toBeUndefined();
  });

  it("maps the native Codex app-server harness runtime to the codex bridge adapter", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: false,
        cliExecutionProvider: "openai",
        harnessRuntime: "codex",
      }),
    ).toBe("codex");
  });

  it("returns undefined for the default openclaw harness runtime", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: false,
        cliExecutionProvider: "openai",
        harnessRuntime: "openclaw",
      }),
    ).toBeUndefined();
  });

  it("returns undefined for the auto harness runtime", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: false,
        cliExecutionProvider: "openai",
        harnessRuntime: "auto",
      }),
    ).toBeUndefined();
  });

  it("returns undefined for an unrecognized plugin harness runtime id", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: false,
        cliExecutionProvider: "openai",
        harnessRuntime: "some-plugin-harness",
      }),
    ).toBeUndefined();
  });

  it("never returns the antigravity adapter: no CLI/harness runtime id resolves to it at this call site", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: false,
        cliExecutionProvider: "openai",
        harnessRuntime: "antigravity",
      }),
    ).toBeUndefined();
  });

  it("an active CLI execution provider decides the mapping even if harnessRuntime happens to be codex", () => {
    expect(
      resolveBridgeProviderName({
        isCliExecutionProvider: true,
        cliExecutionProvider: "claude-cli",
        harnessRuntime: "codex",
      }),
    ).toBe("claude");
  });
});
