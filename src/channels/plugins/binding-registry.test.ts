// Binding-registry tests cover the facade that registers builtins before delegating.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(),
  prime: vi.fn(),
  record: vi.fn(),
  forConversation: vi.fn(),
  binding: vi.fn(),
  bySessionKey: vi.fn(),
}));

vi.mock("./configured-binding-builtins.js", () => ({
  ensureConfiguredBindingBuiltinsRegistered: mocks.ensure,
}));

vi.mock("./configured-binding-registry.js", () => ({
  primeConfiguredBindingRegistry: mocks.prime,
  resolveConfiguredBindingRecord: mocks.record,
  resolveConfiguredBindingRecordForConversation: mocks.forConversation,
  resolveConfiguredBinding: mocks.binding,
  resolveConfiguredBindingRecordBySessionKey: mocks.bySessionKey,
}));

import {
  primeConfiguredBindingRegistry,
  resolveConfiguredBinding,
  resolveConfiguredBindingRecord,
  resolveConfiguredBindingRecordBySessionKey,
  resolveConfiguredBindingRecordForConversation,
} from "./binding-registry.js";

const cases = [
  ["primeConfiguredBindingRegistry", primeConfiguredBindingRegistry, mocks.prime],
  ["resolveConfiguredBindingRecord", resolveConfiguredBindingRecord, mocks.record],
  [
    "resolveConfiguredBindingRecordForConversation",
    resolveConfiguredBindingRecordForConversation,
    mocks.forConversation,
  ],
  ["resolveConfiguredBinding", resolveConfiguredBinding, mocks.binding],
  [
    "resolveConfiguredBindingRecordBySessionKey",
    resolveConfiguredBindingRecordBySessionKey,
    mocks.bySessionKey,
  ],
] as const;

describe("binding-registry facade", () => {
  beforeEach(() => {
    calls.length = 0;
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
    mocks.ensure.mockImplementation(() => {
      calls.push("ensure");
    });
  });

  it.each(cases)("%s registers builtins first, then delegates", (_name, facade, raw) => {
    const result = { sentinel: _name };
    (raw as ReturnType<typeof vi.fn>).mockImplementation(() => {
      calls.push("raw");
      return result;
    });
    const args = { cfg: {} } as never;

    const out = (facade as (a: never) => unknown)(args);

    expect(calls).toEqual(["ensure", "raw"]);
    expect(raw).toHaveBeenCalledTimes(1);
    expect(raw).toHaveBeenCalledWith(args);
    expect(out).toBe(result);
  });

  it("registers builtins on every call", () => {
    mocks.record.mockReturnValue(null);
    resolveConfiguredBindingRecord({} as never);
    resolveConfiguredBindingRecord({} as never);
    expect(mocks.ensure).toHaveBeenCalledTimes(2);
  });

  it("does not call the raw registry when builtin registration throws", () => {
    mocks.ensure.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => resolveConfiguredBinding({} as never)).toThrow("boom");
    expect(mocks.binding).not.toHaveBeenCalled();
  });
});
