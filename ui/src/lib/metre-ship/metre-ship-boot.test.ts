/* @vitest-environment jsdom */

// K6 metre-ship boot: Pinkie.metre.ship publishing, lazy gateway and shared domWatch wiring.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreShip } from "./metre-ship-boot.ts";

const SESSION = "agent:metre:dashboard:current";
const SIDEBAR_KEY = "__laolaoSidebar";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.unstubAllGlobals();
});

function makeDomWatch() {
  const disconnect = vi.fn();
  const handlers: Array<() => void> = [];
  const watch = vi.fn((_selector: string, handler: () => void) => {
    handlers.push(handler);
    return { disconnect };
  });
  return { watch, disconnect, handlers };
}

function makeTarget(extra: Record<string, unknown> = {}) {
  return {
    document,
    location: { href: `http://127.0.0.1/chat?session=${encodeURIComponent(SESSION)}` },
    ...extra,
  } as Record<string, unknown>;
}

function addDrawer(): HTMLElement {
  const drawer = document.createElement("div");
  drawer.className = "pk-eng-drawer";
  const sum = document.createElement("div");
  sum.className = "pk-eng-drawer__sum";
  sum.textContent = "2 个文件";
  drawer.append(sum);
  document.body.append(drawer);
  return drawer;
}

const READY = {
  ready: true,
  branch: "win/reconnect-jitter",
  files: [{ status: "M", file: "apps/metre-web/src/transport/reconnect.ts" }],
  canCommit: true,
  commitToken: "t1",
  canPr: false,
  prWhy: "还有没提交的改动",
};

describe("installMetreShip", () => {
  it("publishes Pinkie.metre.ship with the injection's shape and adds no other globals", () => {
    const metre = { other: 1 };
    const pinkie = { domWatch: makeDomWatch(), metre };
    const target = makeTarget({ Pinkie: pinkie });
    const before = Object.keys(target).toSorted();
    const ship = installMetreShip(target as never);
    expect(ship).not.toBeNull();
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.metre).toBe(metre);
    expect((metre as Record<string, unknown>).ship).toBe(ship);
    expect(Object.keys(metre)).toEqual(["other", "ship"]);
    expect(Object.keys(target).toSorted()).toEqual(before);
    for (const name of ["decorate", "stateOf", "start", "dispose"] as const) {
      expect(typeof ship?.[name]).toBe("function");
    }
  });

  it("creates the Pinkie / Pinkie.metre namespaces when missing", () => {
    const target = makeTarget();
    const ship = installMetreShip(target as never);
    expect((target.Pinkie as { metre: { ship: unknown } }).metre.ship).toBe(ship);
  });

  it("is inert when the legacy injection already owns Pinkie.metre.ship", () => {
    const legacy = { decorate: () => {} };
    const dw = makeDomWatch();
    const target = makeTarget({ Pinkie: { domWatch: dw, metre: { ship: legacy } } });
    expect(installMetreShip(target as never)).toBeNull();
    expect((target.Pinkie as { metre: { ship: unknown } }).metre.ship).toBe(legacy);
    expect(dw.watch).not.toHaveBeenCalled();
  });

  it("is inert when Pinkie or Pinkie.metre is not an object", () => {
    expect(installMetreShip(makeTarget({ Pinkie: 1 }) as never)).toBeNull();
    expect(installMetreShip(makeTarget({ Pinkie: { metre: "x" } }) as never)).toBeNull();
  });

  it("returns null without a document", () => {
    expect(installMetreShip({} as never)).toBeNull();
  });

  it("discovers drawers through the shared domWatch, never a new MutationObserver", () => {
    const mo = vi.fn();
    vi.stubGlobal("MutationObserver", mo);
    const dw = makeDomWatch();
    installMetreShip(makeTarget({ Pinkie: { domWatch: dw } }) as never);
    expect(dw.watch).toHaveBeenCalledTimes(1);
    expect(dw.watch.mock.calls[0][0]).toBe(".pk-eng-drawer");
    expect(mo).not.toHaveBeenCalled();
  });

  it("waits for DOMContentLoaded when domWatch is not there yet, and starts once", () => {
    const pinkie: Record<string, unknown> = {};
    installMetreShip(makeTarget({ Pinkie: pinkie }) as never);
    const dw = makeDomWatch();
    pinkie.domWatch = dw;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(dw.watch).toHaveBeenCalledTimes(1);
  });

  it("adds the Ship bar to an open drawer in Metre and reads the gateway lazily", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = addDrawer();
    const target = makeTarget({ Pinkie: { domWatch: makeDomWatch() } });
    installMetreShip(target as never);

    const bar = drawer.querySelector(".pk-ship");
    expect(bar?.getAttribute("aria-label")).toBe("提交和开 PR");
    await vi.waitFor(() => expect(bar?.textContent).toContain("读不到 git 状态：还没连上本机服务"));

    const gwRequest = vi.fn(async () => READY);
    target[SIDEBAR_KEY] = { gwRequest };
    if (!bar) {
      throw new Error("no Ship bar");
    }
    (bar.querySelector(".pk-ship__link") as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(bar?.querySelector(".pk-ship__where")?.textContent).toBe(
        "win/reconnect-jitter · 1 个文件没提交",
      ),
    );
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.engines.ship.status",
      { sessionKey: SESSION },
      60000,
    );
    expect(bar?.textContent).toContain("开 PR：还有没提交的改动");
  });

  it("leaves drawers alone outside Metre", () => {
    const drawer = addDrawer();
    installMetreShip(makeTarget({ Pinkie: { domWatch: makeDomWatch() } }) as never);
    expect(drawer.querySelector(".pk-ship")).toBeNull();
  });

  it("dispose() disconnects the domWatch handle", () => {
    const dw = makeDomWatch();
    const ship = installMetreShip(makeTarget({ Pinkie: { domWatch: dw } }) as never);
    ship?.dispose();
    expect(dw.disconnect).toHaveBeenCalledTimes(1);
  });
});
