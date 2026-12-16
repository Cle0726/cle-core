// Covers the conversation binding record facade: each helper must delegate to
// the shared session binding service with the exact arguments it was given.
import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  bind: vi.fn(),
  getCapabilities: vi.fn(),
  listBySession: vi.fn(),
  resolveByConversation: vi.fn(),
  touch: vi.fn(),
  unbind: vi.fn(),
}));

vi.mock("../infra/outbound/session-binding-service.js", () => ({
  getSessionBindingService: () => service,
}));

import {
  createConversationBindingRecord,
  getConversationBindingCapabilities,
  listSessionBindingRecords,
  resolveConversationBindingRecord,
  touchConversationBindingRecord,
  unbindConversationBindingRecord,
} from "./records.js";

const record = { bindingId: "b1" } as never;

describe("conversation binding records facade", () => {
  beforeEach(() => {
    for (const fn of Object.values(service)) {
      fn.mockReset();
    }
  });

  it("create delegates to service.bind and returns its record", async () => {
    service.bind.mockResolvedValue(record);
    const input = { targetSessionKey: "s1" } as never;
    await expect(createConversationBindingRecord(input)).resolves.toBe(record);
    expect(service.bind).toHaveBeenCalledWith(input);
  });

  it("create propagates bind rejections", async () => {
    service.bind.mockRejectedValue(new Error("boom"));
    await expect(createConversationBindingRecord({} as never)).rejects.toThrow("boom");
  });

  it("capabilities delegates channel/accountId", () => {
    const caps = { adapterAvailable: true } as never;
    service.getCapabilities.mockReturnValue(caps);
    const params = { channel: "workspace", accountId: "a1" };
    expect(getConversationBindingCapabilities(params)).toBe(caps);
    expect(service.getCapabilities).toHaveBeenCalledWith(params);
  });

  it("list delegates to listBySession", () => {
    service.listBySession.mockReturnValue([record]);
    expect(listSessionBindingRecords("s1")).toEqual([record]);
    expect(service.listBySession).toHaveBeenCalledWith("s1");
  });

  it("resolve returns the record, or null when unbound", () => {
    const ref = { channel: "workspace" } as never;
    service.resolveByConversation.mockReturnValueOnce(record).mockReturnValueOnce(null);
    expect(resolveConversationBindingRecord(ref)).toBe(record);
    expect(resolveConversationBindingRecord(ref)).toBeNull();
    expect(service.resolveByConversation).toHaveBeenCalledWith(ref);
  });

  it("touch forwards the timestamp when provided (including 0)", () => {
    touchConversationBindingRecord("b1", 1234);
    expect(service.touch).toHaveBeenLastCalledWith("b1", 1234);
    touchConversationBindingRecord("b1", 0);
    expect(service.touch).toHaveBeenLastCalledWith("b1", 0);
  });

  it("touch omits the timestamp argument when not provided", () => {
    touchConversationBindingRecord("b1");
    expect(service.touch).toHaveBeenCalledTimes(1);
    expect(service.touch.mock.calls[0]).toEqual(["b1"]);
  });

  it("unbind delegates to service.unbind and returns removed records", async () => {
    service.unbind.mockResolvedValue([record]);
    const input = { targetSessionKey: "s1" } as never;
    await expect(unbindConversationBindingRecord(input)).resolves.toEqual([record]);
    expect(service.unbind).toHaveBeenCalledWith(input);
  });
});
