/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { install as installBoot } from "../../boot/815-metre-usage.ts";
import { POLL_MS, installMetreUsage, type MetreUsageBridge } from "./metre-usage-boot.ts";

type FakeWin = EventTarget &
  Record<string, unknown> & {
    document: Document;
    location: { pathname: string };
    history: { pushState: ReturnType<typeof vi.fn> };
    setTimeout: (fn: () => void, ms: number) => number;
  };

let bridges: MetreUsageBridge[] = [];

function setup(mode = "metre", pathname = "/chat"): { win: FakeWin; doc: Document } {
  const doc = document.implementation.createHTMLDocument("t");
  doc.documentElement.setAttribute("data-laolao-mode", mode);
  doc.body.innerHTML = `<aside class="sidebar"><div class="laolao-session-controls"></div></aside>`;
  const events = new EventTarget();
  const win = Object.assign(events, {
    document: doc,
    location: { pathname },
    history: {
      pushState: vi.fn((_s: unknown, _t: string, url: string) => (win.location.pathname = url)),
    },
    setTimeout: (fn: () => void) => {
      fn();
      return 0;
    },
  }) as unknown as FakeWin;
  return { win, doc };
}

function install(win: FakeWin): MetreUsageBridge {
  const b = installMetreUsage(win as unknown as Window)!;
  bridges.push(b);
  return b;
}

const nav = (doc: Document) =>
  doc.querySelectorAll("aside.sidebar .laolao-session-controls .pk-metre-nav--usage");

afterEach(() => {
  for (const b of bridges) {
    b.dispose();
  }
  bridges = [];
});

describe("installMetreUsage", () => {
  it("publishes Pinkie.metreUsage {ROUTE, ensure, openUsage, onUsage, dispose}, frozen, keeping other keys", () => {
    const { win } = setup();
    win.Pinkie = { other: 1 };
    const b = install(win);
    const pinkie = win.Pinkie as Record<string, unknown>;
    expect(pinkie.metreUsage).toBe(b);
    expect(pinkie.other).toBe(1);
    expect(Object.keys(b).toSorted()).toEqual([
      "ROUTE",
      "dispose",
      "ensure",
      "onUsage",
      "openUsage",
    ]);
    expect(Object.isFrozen(b)).toBe(true);
    expect(b.ROUTE).toBe("usage");
  });

  it("is inert when Pinkie.metreUsage is already there", () => {
    const { win, doc } = setup();
    const legacy = Object.freeze({ ROUTE: "usage" });
    win.Pinkie = { metreUsage: legacy };
    expect(installMetreUsage(win as unknown as Window)).toBeNull();
    expect((win.Pinkie as Record<string, unknown>).metreUsage).toBe(legacy);
    expect(nav(doc)).toHaveLength(0);
  });

  it("Metre: adds one 用量 key to the sidebar controls, kept on repaint", () => {
    const { win, doc } = setup();
    const b = install(win);
    const [btn] = nav(doc) as NodeListOf<HTMLButtonElement>;
    expect(btn.className).toBe("pinkie-sidebar-entry pk-metre-nav pk-metre-nav--usage");
    expect(btn.type).toBe("button");
    expect(btn.getAttribute("aria-label")).toBe("打开用量页：按天、按模型看令牌和估算花费");
    expect(btn.textContent).toBe("用量");
    expect(btn.hasAttribute("aria-current")).toBe(false);
    b.ensure();
    win.dispatchEvent(new Event("laolao:sessions-changed"));
    expect(nav(doc)).toHaveLength(1);
  });

  it("other modes: no key; laolao:modechange into Metre adds it", () => {
    const { win, doc } = setup("chat");
    install(win);
    expect(nav(doc)).toHaveLength(0);
    doc.documentElement.setAttribute("data-laolao-mode", "metre");
    win.dispatchEvent(new Event("laolao:modechange"));
    expect(nav(doc)).toHaveLength(1);
  });

  it("click goes through the app shell's navigate and marks the key current", () => {
    const { win, doc } = setup();
    const navigate = vi.fn((route: string) => (win.location.pathname = `/${route}`));
    const shell = doc.createElement("openclaw-app-shell") as HTMLElement & { navigate?: unknown };
    shell.navigate = navigate;
    doc.body.append(shell);
    install(win);
    const [btn] = nav(doc) as NodeListOf<HTMLButtonElement>;
    btn.click();
    expect(navigate).toHaveBeenCalledWith("usage");
    expect(win.history.pushState).not.toHaveBeenCalled();
    expect(btn.getAttribute("aria-current")).toBe("page");
  });

  it("falls back to shell.context.navigate, then to history + popstate", () => {
    const { win, doc } = setup();
    const shell = doc.createElement("openclaw-app-shell") as HTMLElement & { context?: unknown };
    const navigate = vi.fn();
    shell.context = { navigate };
    doc.body.append(shell);
    const b = install(win);
    expect(b.openUsage()).toBe("navigate");
    expect(navigate).toHaveBeenCalledWith("usage");
    shell.remove();
    const popstate = vi.fn();
    win.addEventListener("popstate", popstate);
    expect(b.openUsage()).toBe("history");
    expect(win.history.pushState).toHaveBeenCalledWith({}, "", "/usage");
    expect(popstate).toHaveBeenCalledTimes(1);
    expect(b.onUsage()).toBe(true);
    expect(nav(doc)[0].getAttribute("aria-current")).toBe("page");
  });

  it("popstate off the usage page clears aria-current", () => {
    const { win, doc } = setup("metre", "/usage");
    install(win);
    expect(nav(doc)[0].getAttribute("aria-current")).toBe("page");
    win.location.pathname = "/chat";
    win.dispatchEvent(new PopStateEvent("popstate"));
    expect(nav(doc)[0].hasAttribute("aria-current")).toBe(false);
  });

  it("rewrites the usage page's copy in every mode; Metre tags the explanation and swaps the placeholder", () => {
    const { win, doc } = setup("chat");
    doc.body.insertAdjacentHTML(
      "beforeend",
      `<openclaw-usage-page><p class="a">OpenClaw · 12 tok</p><p class="b">估算需要会话时间戳</p>` +
        `<span class="c" title="gateway-injected" aria-label="平均 TOKEN / 消息"></span>` +
        `<input class="usage-query-input" placeholder="Filter sessions"></openclaw-usage-page>`,
    );
    const b = install(win);
    const q = (s: string) => doc.querySelector(`openclaw-usage-page ${s}`)!;
    expect(q(".a").textContent).toBe("本机网关 · 12 词元");
    expect(q(".c").getAttribute("title")).toBe("本机网关");
    expect(q(".c").getAttribute("aria-label")).toBe("平均词元 / 消息");
    expect(q(".b").hasAttribute("data-pinkie-usage-explanation")).toBe(false);
    expect(q(".usage-query-input").getAttribute("placeholder")).toBe("Filter sessions");

    doc.documentElement.setAttribute("data-laolao-mode", "metre");
    b.ensure();
    expect(q(".b").hasAttribute("data-pinkie-usage-explanation")).toBe(true);
    expect(q(".usage-query-input").getAttribute("placeholder")).toBe("筛选会话");

    doc.documentElement.setAttribute("data-laolao-mode", "chat");
    b.ensure();
    expect(q(".usage-query-input").getAttribute("placeholder")).toBe("Filter sessions");
  });

  it("refreshes through the shared Pinkie.domWatch.poll, stopped by dispose", () => {
    const { win, doc } = setup();
    const stop = vi.fn();
    let tick: (() => void) | undefined;
    const poll = vi.fn((fn: () => void) => {
      tick = fn;
      return { stop };
    });
    win.Pinkie = { domWatch: { poll } };
    const b = installMetreUsage(win as unknown as Window)!;
    expect(poll).toHaveBeenCalledWith(expect.any(Function), POLL_MS);
    nav(doc)[0].remove();
    tick?.();
    expect(nav(doc)).toHaveLength(1);
    b.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect("metreUsage" in (win.Pinkie as object)).toBe(false);
  });

  it("without domWatch yet: starts the poll once on DOMContentLoaded; dispose removes the listeners", () => {
    const { win, doc } = setup();
    Object.defineProperty(doc, "readyState", { value: "loading", configurable: true });
    const b = installMetreUsage(win as unknown as Window)!;
    const poll = vi.fn(() => ({ stop: vi.fn() }));
    (win.Pinkie as Record<string, unknown>).domWatch = { poll };
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(poll).toHaveBeenCalledTimes(1);
    b.dispose();
    nav(doc)[0].remove();
    doc.documentElement.setAttribute("data-laolao-mode", "metre");
    win.dispatchEvent(new Event("laolao:modechange"));
    win.dispatchEvent(new Event("laolao:sessions-changed"));
    expect(nav(doc)).toHaveLength(0);
  });
});

it("installs the N21 entry once and leaves the existing sidebar rows in place", () => {
  const { win, doc } = setup();
  const controls = doc.querySelector(".laolao-session-controls")!;
  const existing = doc.createElement("button");
  existing.textContent = "筛选";
  controls.append(existing);
  vi.stubGlobal("window", win);
  try {
    installBoot();
    const owner = (win.Pinkie as { metreUsage: MetreUsageBridge }).metreUsage;
    bridges.push(owner);
    installBoot();
    expect((win.Pinkie as { metreUsage: unknown }).metreUsage).toBe(owner);
    expect(controls.contains(existing)).toBe(true);
    expect(controls.querySelectorAll(".pk-metre-nav--usage")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["popstate", "laolao:sessions-changed", "poll"])(
  "ignores a late %s callback after disposal",
  (source) => {
    const { win, doc } = setup();
    let deferred!: () => void;
    let tick!: () => void;
    win.setTimeout = (fn) => {
      deferred = fn;
      return 1;
    };
    win.Pinkie = {
      domWatch: {
        poll: (fn: () => void) => {
          tick = fn;
          return { stop: vi.fn() };
        },
      },
    };
    const bridge = install(win);
    expect(nav(doc)).toHaveLength(1);
    if (source !== "poll") {
      win.dispatchEvent(new Event(source));
    }
    bridge.dispose();
    doc.querySelector(".laolao-session-controls")!.replaceChildren();
    const callback = source === "poll" ? tick : deferred;
    callback();
    expect(nav(doc)).toHaveLength(0);
  },
);

it("scopes usage styles to Metre and uses the shared refresh mechanism", () => {
  const css = readFileSync(
    resolve(import.meta.dirname, "../../styles/boot/815-metre-usage.css"),
    "utf8",
  );
  expect(css).not.toMatch(/!\s*important/i);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  expect(sheet.cssRules.length).toBeGreaterThan(0);
  for (const rule of sheet.cssRules) {
    expect(rule).toBeInstanceOf(CSSStyleRule);
    for (const selector of (rule as CSSStyleRule).selectorText.split(",")) {
      expect(selector.trim()).toMatch(/^html\[data-laolao-mode="metre"\]/);
    }
  }
  for (const file of ["usage-nav.ts", "metre-usage-boot.ts"]) {
    const source = readFileSync(resolve(import.meta.dirname, file), "utf8");
    expect(source).not.toMatch(/setInterval\(|new MutationObserver|window\.__\w+\s*=/);
  }
});
