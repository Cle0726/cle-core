/* @vitest-environment jsdom */

// N3a native-rpc boot: publishes pinkieNative / __pinkieNativeReply and stays
// inert when a legacy injection already owns any of the bridge globals.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNativeRpc, resetNativeRpcForTests } from "./native-rpc-boot.ts";

const REPLY_KEY = "__pinkieNativeReply";
const SIDEBAR_KEY = "__laolaoSidebar";

function makeTarget(extra: Record<string, unknown> = {}) {
  const post = vi.fn();
  const events: CustomEvent[] = [];
  const target: Record<string, unknown> = {
    location: { href: "http://localhost:5173/?session=agent:main:x", assign: vi.fn() },
    webkit: { messageHandlers: { pinkieNative: { postMessage: post } } },
    dispatchEvent: (event: Event) => {
      events.push(event as CustomEvent);
      return true;
    },
    ...extra,
  };
  return { target, post, events };
}

afterEach(() => {
  resetNativeRpcForTests();
});

describe("installNativeRpc", () => {
  it("publishes pinkieNative and __pinkieNativeReply", async () => {
    const { target, post } = makeTarget();
    const controller = installNativeRpc(target);
    expect(controller).not.toBeNull();
    expect(typeof target.pinkieNative).toBe("function");
    expect(typeof target[REPLY_KEY]).toBe("function");
    const pending = (target.pinkieNative as (m: unknown) => Promise<unknown>)({ type: "ping" });
    const sent = post.mock.calls[0]?.[0] as { reqId: string };
    (target[REPLY_KEY] as (id: string, payload: unknown) => void)(sent.reqId, { ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("hands over to a late legacy injection without stranding native requests", async () => {
    const { target, post } = makeTarget();
    installNativeRpc(target);
    const before = (target.pinkieNative as (m: unknown) => Promise<unknown>)({ type: "ping" });
    const sent = post.mock.calls[0]?.[0] as { reqId: string };

    // laolao-native.js (defer) runs later and plain-assigns both globals.
    const legacyReply = vi.fn();
    const legacyRequest = vi.fn().mockResolvedValue({ legacy: true });
    target[REPLY_KEY] = legacyReply;
    target.pinkieNative = legacyRequest;

    (target[REPLY_KEY] as (id: string, payload: unknown) => void)(sent.reqId, { ok: true });
    await expect(before).resolves.toEqual({ ok: true });
    expect(legacyReply).toHaveBeenCalledWith(sent.reqId, { ok: true });

    expect(target.pinkieNative).toBe(legacyRequest);
    await expect(
      (target.pinkieNative as (m: unknown) => Promise<unknown>)({ type: "ping" }),
    ).resolves.toEqual({ legacy: true });
    expect(post).toHaveBeenCalledOnce();
  });

  it("reset removes the published accessors so a fresh install works", () => {
    const { target } = makeTarget();
    installNativeRpc(target);
    resetNativeRpcForTests();
    expect(Object.hasOwn(target, "pinkieNative")).toBe(false);
    expect(Object.hasOwn(target, REPLY_KEY)).toBe(false);
    expect(installNativeRpc(target)).not.toBeNull();
  });

  it("preserves late legacy globals when the old native controller disposes", () => {
    const { target } = makeTarget();
    const controller = installNativeRpc(target)!;
    const legacyReply = vi.fn();
    const legacyRequest = vi.fn();
    target[REPLY_KEY] = legacyReply;
    target.pinkieNative = legacyRequest;
    controller.dispose();
    expect(target[REPLY_KEY]).toBe(legacyReply);
    expect(target.pinkieNative).toBe(legacyRequest);
    resetNativeRpcForTests();
    expect(target[REPLY_KEY]).toBe(legacyReply);
    expect(target.pinkieNative).toBe(legacyRequest);
  });

  it("does not claim the legacy __pinkieNativeBridge name", () => {
    const { target } = makeTarget();
    installNativeRpc(target);
    expect(Object.hasOwn(target, "__pinkieNativeBridge")).toBe(false);
  });

  it.each(["__pinkieNativeBridge", "pinkieNative", "__pinkieNativeReply"])(
    "is inert when %s is already owned",
    (key) => {
      const owner = { legacy: true };
      const { target } = makeTarget({ [key]: owner });
      expect(installNativeRpc(target)).toBeNull();
      expect(target[key]).toBe(owner);
    },
  );

  it("is inert without a location", () => {
    expect(installNativeRpc({})).toBeNull();
  });

  it("rejects prefs requests when the gateway is not connected", async () => {
    const { target } = makeTarget();
    const controller = installNativeRpc(target)!;
    await expect(controller.request("pinkie.prefs.get")).rejects.toThrow("网关未连接");
  });

  it("routes prefs through __laolaoSidebar.gwRequest and fires pinkie:prefs-change", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ ok: true, menubar: false });
    const { target, events } = makeTarget({ [SIDEBAR_KEY]: { gwRequest } });
    const controller = installNativeRpc(target)!;
    await controller.savePrefs({ menubar: false });
    expect(gwRequest).toHaveBeenCalledWith("pinkie.prefs.set", { menubar: false }, 15000);
    expect(events.map((event) => event.type)).toEqual(["pinkie:prefs-change"]);
  });
});
