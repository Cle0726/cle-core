/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSidebarConnection, type SidebarConnectionHandle } from "./controller.ts";
const host = window as unknown as Record<string, unknown>;
let controller: SidebarConnectionHandle | null = null;
afterEach(() => {
  controller?.dispose();
  controller = null;
  document.body.replaceChildren();
  document.head
    .querySelectorAll('script[src*="laolao-sidebar.js"]')
    .forEach((node) => node.remove());
  document.documentElement.removeAttribute("data-laolao-mode");
  for (const key of ["__laolaoUsage", "__laolaoSidebar", "__pinkieUpdateDialog", "Pinkie"]) {
    delete host[key];
  }
});
function setup() {
  let connected = true;
  let version: string | null = "2027.1.4";
  const footer = document.createElement("div");
  document.body.append(footer);
  const toast = vi.fn();
  const stop = vi.fn();
  let tick: (() => void) | undefined;
  const watch = vi.fn((sync: () => void) => {
    tick = sync;
    return { stop };
  });
  controller = createSidebarConnection({
    doc: document,
    getFooter: () => footer,
    connected: () => connected,
    serverVersion: () => version,
    toast,
    watch,
  });
  return {
    footer,
    toast,
    stop,
    watch,
    tick: () => tick?.(),
    setConnected: (on: boolean) => {
      connected = on;
    },
    setVersion: (v: string | null) => {
      version = v;
    },
    button: () => footer.querySelector<HTMLButtonElement>(".pinkie-connection-status")!,
  };
}
describe("native sidebar connection status", () => {
  it("tracks latency and mode without a duplicate button", () => {
    const f = setup();
    host["__laolaoUsage"] = { link: { latency: 800 } };
    controller!.sync();
    expect(f.button().dataset.state).toBe("online");
    expect(f.button().getAttribute("aria-label")).toBe("碧琪在线，查看连接详情");
    host["__laolaoUsage"] = { link: { latency: 801 } };
    f.tick();
    expect(f.button().dataset.state).toBe("slow");
    f.setConnected(false);
    f.tick();
    expect(f.button().dataset.state).toBe("offline");
    f.setConnected(true);
    document.documentElement.dataset.laolaoMode = "metre";
    host["__laolaoUsage"] = {};
    f.tick();
    expect(f.button().getAttribute("aria-label")).toBe("在线，查看连接详情");
    controller!.sync();
    expect(f.footer.querySelectorAll(".pinkie-connection-status")).toHaveLength(1);
    expect(f.watch).toHaveBeenCalledTimes(1);
  });
  it("hands the bar to the account bar when super-pinkie provides one", () => {
    const paintBar = vi.fn();
    const barClick = vi.fn();
    host["Pinkie"] = { membership: { paintBar, barClick } };
    const f = setup();
    controller!.sync();
    expect(paintBar).toHaveBeenLastCalledWith(f.button(), "碧琪在线", "online");
    window.dispatchEvent(new CustomEvent("pinkie:account"));
    expect(paintBar).toHaveBeenCalledTimes(2);
    f.button().click();
    expect(barClick).toHaveBeenCalledWith(f.button(), true);
    expect(document.querySelector("[data-k6-sidebar-native][role='dialog']")).toBeNull();
  });
  it("shows current details and checks update only on explicit action", () => {
    const f = setup();
    host["__laolaoUsage"] = { link: { latency: 912 } };
    const chip = document.createElement("div");
    chip.className = "laolao-usage__chip--cost";
    const value = document.createElement("span");
    value.className = "laolao-usage__value";
    value.textContent = "$1.23";
    chip.append(value);
    document.body.append(chip);
    const open = vi.fn(() => true);
    host["__pinkieUpdateDialog"] = { open };
    controller!.sync();
    f.button().click();
    expect(
      [...document.querySelectorAll(".pinkie-connection-detail")].map((row) => row.textContent),
    ).toEqual(["链路延迟：912 ms", "版本：2027.1.4", "累计估算：$1.23"]);
    expect(open).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>(".laolao-menu__item")!.click();
    expect(open).toHaveBeenCalledOnce();
    expect(f.toast).not.toHaveBeenCalled();
    expect(document.querySelector(".laolao-menu")).toBeNull();
  });
  it("handles Escape, absent bridge, and external ownership without a duplicate", () => {
    const f = setup();
    f.setVersion(null);
    controller!.sync();
    f.button().click();
    expect(
      [...document.querySelectorAll(".pinkie-connection-detail")].map((row) => row.textContent),
    ).toEqual(["链路延迟：暂不可用", "版本：暂不可用", "累计估算：—"]);
    const action = document.querySelector<HTMLButtonElement>(".laolao-menu__item")!;
    action.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(f.button());
    f.button().click();
    document.querySelector<HTMLButtonElement>(".laolao-menu__item")!.click();
    expect(f.toast).toHaveBeenCalledOnce();
    const foreign = document.createElement("button");
    foreign.className = "pinkie-connection-status";
    f.footer.append(foreign);
    f.tick();
    expect(f.footer.querySelectorAll(".pinkie-connection-status")).toHaveLength(1);
    expect(f.button()).toBe(foreign);
    controller!.dispose();
    expect(foreign.isConnected).toBe(true);
  });
  it("yields to executable legacy but not a retired script marker", () => {
    const f = setup();
    const script = document.createElement("script");
    script.src = "/laolao-sidebar.js";
    document.head.append(script);
    controller!.sync();
    expect(f.button()).toBeNull();
    script.type = "application/x-pinkie-legacy";
    controller!.sync();
    expect(f.button()).not.toBeNull();
  });
});
