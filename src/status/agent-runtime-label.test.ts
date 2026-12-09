import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { resolveAgentRuntimeLabel } from "./agent-runtime-label.js";

const cliConfig = {
  agents: { defaults: { cliBackends: { "my-cli": {} } } },
} as unknown as OpenClawConfig;

describe("resolveAgentRuntimeLabel", () => {
  it("defaults to OpenClaw Default when nothing is provided", () => {
    expect(resolveAgentRuntimeLabel({})).toBe("OpenClaw Default");
  });

  it("labels ACP sessions with and without a backend", () => {
    expect(
      resolveAgentRuntimeLabel({
        sessionEntry: { acp: { agent: "zed", backend: "acpx" } } as never,
      }),
    ).toBe("zed (acp/acpx)");
    expect(resolveAgentRuntimeLabel({ sessionEntry: { acp: { agent: "zed" } } as never })).toBe(
      "zed (acp)",
    );
  });

  it("prefers the ACP label over the resolved harness", () => {
    expect(
      resolveAgentRuntimeLabel({
        sessionEntry: { acp: { agent: "zed" } } as never,
        resolvedHarness: "codex",
      }),
    ).toBe("zed (acp)");
  });

  it("maps known harness ids case-insensitively", () => {
    expect(resolveAgentRuntimeLabel({ resolvedHarness: "Codex" })).toBe("OpenAI Codex");
    expect(resolveAgentRuntimeLabel({ resolvedHarness: "claude-cli" })).toBe("Claude CLI");
  });

  it("passes unknown harness ids through", () => {
    expect(resolveAgentRuntimeLabel({ resolvedHarness: "custom-harness" })).toBe("custom-harness");
  });

  it("ignores auto and default harness values", () => {
    expect(resolveAgentRuntimeLabel({ resolvedHarness: "auto" })).toBe("OpenClaw Default");
    expect(resolveAgentRuntimeLabel({ resolvedHarness: "DEFAULT" })).toBe("OpenClaw Default");
  });

  it("labels configured CLI providers", () => {
    expect(resolveAgentRuntimeLabel({ config: cliConfig, fallbackProvider: "my-cli" })).toBe(
      "my-cli (cli)",
    );
    expect(
      resolveAgentRuntimeLabel({
        config: cliConfig,
        sessionEntry: { modelProvider: "my-cli" } as never,
        fallbackProvider: "other",
      }),
    ).toBe("my-cli (cli)");
  });

  it("falls back to the default label for non-CLI providers", () => {
    expect(resolveAgentRuntimeLabel({ config: cliConfig, fallbackProvider: "not-a-cli-xyz" })).toBe(
      "OpenClaw Default",
    );
  });
});
