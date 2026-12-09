/* @vitest-environment jsdom */

// N10 study-desk boot: host wiring. syncNightMode must reach the controller as
// onApplyNightTheme (#805 7504139955); legacy script entry in DOM => inert; no new globals.
import { afterEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
const controller = {
  reconcile: vi.fn(),
  destroy: vi.fn(),
  hasChat: vi.fn(() => false),
  toggleChat: vi.fn(),
};

vi.mock("./study-desk.ts", () => ({
  createStudyDeskController: (options: Record<string, unknown>) => {
    created.push(options);
    return controller;
  },
}));

import { syncNightMode } from "../night-mode-boot.ts";
import { installStudyDesk } from "./study-desk-boot.ts";

function makeTarget(extra: Record<string, unknown> = {}) {
  return {
    document,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    ...extra,
  } as never;
}

afterEach(() => {
  created.length = 0;
  controller.reconcile.mockClear();
  controller.destroy.mockClear();
  controller.hasChat.mockClear();
  controller.toggleChat.mockClear();
});

describe("installStudyDesk", () => {
  it("passes syncNightMode as onApplyNightTheme", () => {
    const boot = installStudyDesk(makeTarget());
    expect(boot).not.toBeNull();
    expect(created[0]?.onApplyNightTheme).toBe(syncNightMode);
    expect(controller.reconcile).toHaveBeenCalledTimes(1);
  });

  it("is inert when the DOM has the legacy study-desk script entry", () => {
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = "/laolao-study-desk.js";
    document.head.append(script);
    try {
      const target = makeTarget();
      expect(Object.hasOwn(target as object, "__pinkieStudyDesk")).toBe(false);
      expect(installStudyDesk(target)).toBeNull();
      expect(created).toHaveLength(0);
    } finally {
      script.remove();
    }
  });

  it("routes gwRequest through the legacy sidebar and rejects when absent", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: true });
    installStudyDesk(makeTarget({ __laolaoSidebar: { gwRequest: rpc } }));
    const gw = created[0]?.gwRequest as (m: string, p?: object, t?: number) => Promise<unknown>;
    await expect(gw("pinkie.learning.x", { a: 1 }, 5)).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("pinkie.learning.x", { a: 1 }, 5);

    installStudyDesk(makeTarget());
    const bare = created[1]?.gwRequest as (m: string) => Promise<unknown>;
    await expect(bare("m")).rejects.toThrow("网关未连接");
  });

  it("publishes no window globals", () => {
    const target = makeTarget() as Record<string, unknown>;
    const before = Object.keys(target).toSorted();
    installStudyDesk(target as never);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });

  it("wires desk-chat: send, split and reveal callbacks reach the chat controller", () => {
    const boot = installStudyDesk(makeTarget());
    expect(boot).not.toBeNull();
    expect(typeof created[0]?.onSendDeskChat).toBe("function");
    expect(typeof created[0]?.onOpenSplit).toBe("function");
    expect(typeof created[0]?.onRevealOrigin).toBe("function");
    expect(typeof created[0]?.deskKit).toBe("function");
    expect(boot!.chat.active()).toBe(false);
    const reveal = created[0]?.onRevealOrigin as ((o: unknown) => void) | undefined;
    reveal?.(undefined);
  });

  it("dispose tears down chat, conversation, split and the desk", () => {
    const boot = installStudyDesk(makeTarget());
    expect(boot).not.toBeNull();
    boot!.dispose();
    expect(controller.destroy).toHaveBeenCalledTimes(1);
    expect(boot!.chat.stats()).toEqual({ receipts: 0, strip: false, cards: 0 });
  });
});
