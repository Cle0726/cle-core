/* @vitest-environment jsdom */

// N10 study-desk boot: host wiring. syncNightMode must reach the controller as
// onApplyNightTheme (#805 7504139955); legacy injection => inert; no new globals.
import { afterEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
let chatOpen = false;
const controller = {
  reconcile: vi.fn(),
  destroy: vi.fn(),
  hasChat: vi.fn(() => chatOpen),
  toggleChat: vi.fn((force?: boolean) => {
    chatOpen = typeof force === "boolean" ? force : !chatOpen;
  }),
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
    ...extra,
  } as never;
}

const boots: Array<{ dispose: () => void } | null> = [];
function mount(target: never = makeTarget()) {
  const b = installStudyDesk(target);
  boots.push(b);
  return b;
}

afterEach(() => {
  for (const b of boots.splice(0)) {
    b?.dispose();
  }
  chatOpen = false;
  controller.hasChat.mockClear();
  controller.toggleChat.mockClear();
  document.body.innerHTML = "";
  created.length = 0;
  controller.reconcile.mockClear();
  controller.destroy.mockClear();
});

describe("installStudyDesk", () => {
  it("passes syncNightMode as onApplyNightTheme", () => {
    const desk = mount(makeTarget());
    expect(desk).not.toBeNull();
    expect(created[0]?.onApplyNightTheme).toBe(syncNightMode);
    expect(controller.reconcile).toHaveBeenCalledTimes(1);
  });

  it("is inert when the legacy injection owns __pinkieStudyDesk", () => {
    expect(mount(makeTarget({ __pinkieStudyDesk: {} }))).toBeNull();
    expect(created).toHaveLength(0);
  });

  it("routes gwRequest through the legacy sidebar and rejects when absent", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: true });
    mount(makeTarget({ __laolaoSidebar: { gwRequest: rpc } }));
    const gw = created[0]?.gwRequest as (m: string, p?: object, t?: number) => Promise<unknown>;
    await expect(gw("pinkie.learning.x", { a: 1 }, 5)).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("pinkie.learning.x", { a: 1 }, 5);

    mount(makeTarget());
    const bare = created[1]?.gwRequest as (m: string) => Promise<unknown>;
    await expect(bare("m")).rejects.toThrow("网关未连接");
  });

  it("wires a native desk kit into the controller without globals", () => {
    const target = makeTarget() as Record<string, unknown>;
    mount(target as never);
    const getKit = created[0]?.deskKit as () => Record<string, unknown>;
    const kit = getKit();
    expect(typeof kit.star).toBe("function");
    expect(typeof kit.receipt).toBe("function");
    expect(getKit()).toBe(kit);
    expect(Object.hasOwn(target, "__pinkieDeskKit")).toBe(false);
    expect(Object.hasOwn(target, "__laolaoDeskKit")).toBe(false);
  });

  it("publishes no window globals", () => {
    const target = makeTarget() as Record<string, unknown>;
    const before = Object.keys(target).toSorted();
    mount(target as never);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });
  it("wires the split toggle: rail button and Cmd+J drive toggleChat", () => {
    document.body.innerHTML = '<div id="pinkie-study-desk"><div class="rail-foot"></div></div>';
    const desk = mount(makeTarget());
    expect(desk?.split).toBeDefined();
    const btn = document.querySelector<HTMLButtonElement>("[data-desk-split]");
    expect(btn).not.toBeNull();
    btn?.click();
    expect(controller.toggleChat).toHaveBeenLastCalledWith(true);
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, bubbles: true }),
    );
    expect(controller.toggleChat).toHaveBeenLastCalledWith(false);
    desk?.dispose();
  });

  it("dispose destroys the split listeners with the controller", () => {
    document.body.innerHTML = '<div id="pinkie-study-desk"><div class="rail-foot"></div></div>';
    const desk = mount(makeTarget());
    desk?.dispose();
    expect(controller.destroy).toHaveBeenCalledTimes(1);
    controller.toggleChat.mockClear();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, bubbles: true }),
    );
    expect(controller.toggleChat).not.toHaveBeenCalled();
  });
});
