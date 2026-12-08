/** Tests exec-ref policy selection and static validation for audit/apply preflight. */
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { getSkippedExecRefStaticError, selectRefsForExecPolicy } from "./exec-resolution-policy.js";

const envRef = { source: "env", provider: "default", id: "OPENAI_KEY" } as const;
const execRef = { source: "exec", provider: "vault", id: "openai/api-key" } as const;

function configWith(providers: Record<string, unknown>): OpenClawConfig {
  return { secrets: { providers } } as unknown as OpenClawConfig;
}

describe("selectRefsForExecPolicy", () => {
  it("skips exec refs when exec is not allowed", () => {
    const result = selectRefsForExecPolicy({ refs: [envRef, execRef], allowExec: false });

    expect(result.refsToResolve).toEqual([envRef]);
    expect(result.skippedExecRefs).toEqual([execRef]);
  });

  it("resolves every ref when exec is allowed", () => {
    const result = selectRefsForExecPolicy({ refs: [envRef, execRef], allowExec: true });

    expect(result.refsToResolve).toEqual([envRef, execRef]);
    expect(result.skippedExecRefs).toEqual([]);
  });

  it("handles an empty ref list", () => {
    expect(selectRefsForExecPolicy({ refs: [], allowExec: false })).toEqual({
      refsToResolve: [],
      skippedExecRefs: [],
    });
  });
});

describe("getSkippedExecRefStaticError", () => {
  it("reports an empty ref id", () => {
    const error = getSkippedExecRefStaticError({
      ref: { ...execRef, id: "   " },
      config: configWith({}),
    });

    expect(error).toMatch(/reference id is empty/);
  });

  it("reports ids with traversal segments and names the ref", () => {
    const error = getSkippedExecRefStaticError({
      ref: { ...execRef, id: "../escape" },
      config: configWith({ vault: { source: "exec", command: "/bin/true" } }),
    });

    expect(error).toContain("(ref: exec:vault:../escape)");
  });

  it("reports an unconfigured provider", () => {
    const error = getSkippedExecRefStaticError({ ref: execRef, config: configWith({}) });

    expect(error).toContain('provider "vault" is not configured');
    expect(error).toContain("exec:vault:openai/api-key");
  });

  it("reports a provider whose source differs from the ref", () => {
    const error = getSkippedExecRefStaticError({
      ref: execRef,
      config: configWith({ vault: { source: "file", path: "/tmp/x.json" } }),
    });

    expect(error).toContain('has source "file" but ref requests "exec"');
  });

  it("returns null for a valid ref with a matching provider", () => {
    const error = getSkippedExecRefStaticError({
      ref: execRef,
      config: configWith({ vault: { source: "exec", command: "/bin/true" } }),
    });

    expect(error).toBeNull();
  });

  it("tolerates a config without a secrets section", () => {
    const error = getSkippedExecRefStaticError({
      ref: execRef,
      config: {} as OpenClawConfig,
    });

    expect(error).toContain("is not configured");
  });
});
