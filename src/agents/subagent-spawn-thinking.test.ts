/** Tests subagent thinking override resolution and session patch output. */
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { resolveSubagentThinkingOverride } from "./subagent-spawn-thinking.js";

const emptyCfg = {} as OpenClawConfig;
const cfgWithDefault = (thinking: string) =>
  ({ agents: { defaults: { subagents: { thinking } } } }) as unknown as OpenClawConfig;

describe("resolveSubagentThinkingOverride", () => {
  it("returns an empty patch when nothing is configured", () => {
    expect(resolveSubagentThinkingOverride({ cfg: emptyCfg })).toEqual({
      status: "ok",
      thinkingOverride: undefined,
      initialSessionPatch: {},
    });
  });

  it("normalizes an explicit override and patches the session", () => {
    expect(
      resolveSubagentThinkingOverride({ cfg: emptyCfg, thinkingOverrideRaw: "Extra-High" }),
    ).toEqual({
      status: "ok",
      thinkingOverride: "xhigh",
      initialSessionPatch: { thinkingLevel: "xhigh" },
    });
  });

  it("reports an error with the raw candidate for an invalid override", () => {
    expect(
      resolveSubagentThinkingOverride({ cfg: emptyCfg, thinkingOverrideRaw: "bogus" }),
    ).toEqual({ status: "error", thinkingCandidateRaw: "bogus" });
  });

  it("prefers explicit override over configured defaults", () => {
    const out = resolveSubagentThinkingOverride({
      cfg: cfgWithDefault("low"),
      thinkingOverrideRaw: "off",
    });
    expect(out).toMatchObject({ status: "ok", thinkingOverride: "off" });
  });

  it("resolves defaults in requester > target > global order", () => {
    const cfg = cfgWithDefault("low");
    const requester = { subagents: { thinking: "high" } };
    const target = { subagents: { thinking: "minimal" } };
    expect(
      resolveSubagentThinkingOverride({
        cfg,
        requesterAgentConfig: requester,
        targetAgentConfig: target,
      }),
    ).toMatchObject({ thinkingOverride: "high" });
    expect(resolveSubagentThinkingOverride({ cfg, targetAgentConfig: target })).toMatchObject({
      thinkingOverride: "minimal",
    });
    expect(resolveSubagentThinkingOverride({ cfg })).toMatchObject({ thinkingOverride: "low" });
  });

  it("skips blank configured values and falls through to the next level", () => {
    const out = resolveSubagentThinkingOverride({
      cfg: cfgWithDefault("low"),
      requesterAgentConfig: { subagents: { thinking: "   " } },
    });
    expect(out).toMatchObject({ status: "ok", thinkingOverride: "low" });
  });

  it("errors when the configured default is invalid", () => {
    expect(resolveSubagentThinkingOverride({ cfg: cfgWithDefault("nope") })).toEqual({
      status: "error",
      thinkingCandidateRaw: "nope",
    });
  });

  it("ignores non-object agent configs", () => {
    expect(
      resolveSubagentThinkingOverride({
        cfg: emptyCfg,
        requesterAgentConfig: "x",
        targetAgentConfig: 5,
      }),
    ).toMatchObject({ status: "ok", thinkingOverride: undefined });
  });

  it("inherits the caller thinking level only as a session patch", () => {
    expect(resolveSubagentThinkingOverride({ cfg: emptyCfg, callerThinkingRaw: "medium" })).toEqual(
      {
        status: "ok",
        thinkingOverride: undefined,
        initialSessionPatch: { thinkingLevel: "medium" },
      },
    );
  });

  it("ignores an invalid caller thinking level", () => {
    expect(resolveSubagentThinkingOverride({ cfg: emptyCfg, callerThinkingRaw: "bogus" })).toEqual({
      status: "ok",
      thinkingOverride: undefined,
      initialSessionPatch: {},
    });
  });

  it("lets a configured default win over the caller level", () => {
    const out = resolveSubagentThinkingOverride({
      cfg: cfgWithDefault("low"),
      callerThinkingRaw: "high",
    });
    expect(out).toMatchObject({ thinkingOverride: "low" });
  });
});
