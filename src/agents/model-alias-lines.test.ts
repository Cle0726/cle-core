/** Tests prompt alias line formatting for configured models. */
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { buildModelAliasLines } from "./model-alias-lines.js";

function cfgWith(models: Record<string, { alias?: string } | undefined>): OpenClawConfig {
  return { agents: { defaults: { models } } } as unknown as OpenClawConfig;
}

describe("buildModelAliasLines", () => {
  it("returns no lines without config or models", () => {
    expect(buildModelAliasLines(undefined)).toEqual([]);
    expect(buildModelAliasLines({} as OpenClawConfig)).toEqual([]);
  });

  it("skips entries without a usable alias or model key", () => {
    const lines = buildModelAliasLines(
      cfgWith({
        "openai/gpt-5": {},
        "anthropic/claude": { alias: "   " },
        "  ": { alias: "ghost" },
        "google/gemini": undefined,
      }),
    );
    expect(lines).toEqual([]);
  });

  it("formats alias lines sorted by alias", () => {
    const lines = buildModelAliasLines(
      cfgWith({
        "openai/gpt-5": { alias: "zeta" },
        "anthropic/claude": { alias: " alpha " },
      }),
    );
    expect(lines).toEqual(["- alpha: anthropic/claude", "- zeta: openai/gpt-5"]);
  });
});
