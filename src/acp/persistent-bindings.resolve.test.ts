/** Tests configured ACP binding resolution over the channel binding registry. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const registryMocks = vi.hoisted(() => ({
  resolveConfiguredBindingRecord: vi.fn(),
  resolveConfiguredBindingRecordBySessionKey: vi.fn(),
}));

vi.mock("../channels/plugins/binding-registry.js", () => registryMocks);

import type { OpenClawConfig } from "../config/types.openclaw.js";
import {
  resolveConfiguredAcpBindingRecord,
  resolveConfiguredAcpBindingSpecBySessionKey,
} from "./persistent-bindings.resolve.js";

const cfg = {} as OpenClawConfig;

function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    targetKind: "session",
    targetSessionKey: "agent:main:acp:abc",
    conversation: {
      channel: "discord",
      accountId: "default",
      conversationId: " chan-1 ",
    },
    metadata: { agentId: "main", mode: "persistent", cwd: "/tmp/x" },
    ...overrides,
  };
}

describe("resolveConfiguredAcpBindingRecord", () => {
  beforeEach(() => {
    registryMocks.resolveConfiguredBindingRecord.mockReset();
    registryMocks.resolveConfiguredBindingRecordBySessionKey.mockReset();
  });

  it("returns null when no binding record is configured", () => {
    registryMocks.resolveConfiguredBindingRecord.mockReturnValue(null);
    expect(
      resolveConfiguredAcpBindingRecord({
        cfg,
        channel: "discord",
        accountId: "default",
        conversationId: "chan-1",
      }),
    ).toBeNull();
  });

  it("forwards params to the registry and wraps the record with a spec", () => {
    const record = makeRecord();
    registryMocks.resolveConfiguredBindingRecord.mockReturnValue({ record });
    const params = {
      cfg,
      channel: "discord",
      accountId: "default",
      conversationId: "chan-1",
      parentConversationId: "parent-1",
    };
    const resolved = resolveConfiguredAcpBindingRecord(params);
    expect(registryMocks.resolveConfiguredBindingRecord).toHaveBeenCalledWith(params);
    expect(resolved?.record).toBe(record);
    expect(resolved?.spec.conversationId).toBe("chan-1");
    expect(resolved?.spec.agentId).toBe("main");
    expect(resolved?.spec.cwd).toBe("/tmp/x");
  });

  it("returns null when the record is not a session target", () => {
    registryMocks.resolveConfiguredBindingRecord.mockReturnValue({
      record: makeRecord({ targetKind: "subagent" }),
    });
    expect(
      resolveConfiguredAcpBindingRecord({
        cfg,
        channel: "discord",
        accountId: "default",
        conversationId: "chan-1",
      }),
    ).toBeNull();
  });
});

describe("resolveConfiguredAcpBindingSpecBySessionKey", () => {
  beforeEach(() => {
    registryMocks.resolveConfiguredBindingRecordBySessionKey.mockReset();
  });

  it("returns null when no record owns the session key", () => {
    registryMocks.resolveConfiguredBindingRecordBySessionKey.mockReturnValue(null);
    expect(
      resolveConfiguredAcpBindingSpecBySessionKey({ cfg, sessionKey: "agent:main:acp:none" }),
    ).toBeNull();
  });

  it("returns the spec derived from the matched record", () => {
    registryMocks.resolveConfiguredBindingRecordBySessionKey.mockReturnValue({
      record: makeRecord(),
    });
    const params = { cfg, sessionKey: "agent:main:acp:abc" };
    const spec = resolveConfiguredAcpBindingSpecBySessionKey(params);
    expect(registryMocks.resolveConfiguredBindingRecordBySessionKey).toHaveBeenCalledWith(params);
    expect(spec?.channel).toBe("discord");
    expect(spec?.conversationId).toBe("chan-1");
    expect(spec?.agentId).toBe("main");
  });
});
