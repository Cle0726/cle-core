import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { installStartupHome, STARTUP_HOME_KEY } from "./startup-home-boot.ts";
import { STARTUP_HOME_LINES } from "./startup-home-data.ts";
import startupStyles from "../../styles/startup-home.css?inline";

const LIVE_KEY = "laolao:startup-home-live";
const fallback = STARTUP_HOME_LINES.project.evening[0];
const host = window as unknown as Record<string, unknown>;
const cleanups: Array<() => void> = [];
const rootAttrs = ["data-laolao-mode", "data-theme-mode", "data-pinkie-night"];

afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.();
  }
});

function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

const heading = () => document.querySelector<HTMLElement>(".laolao-startup-home__greeting")!;
const frame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

async function mount(width: number, theme: "light" | "dark", stored?: string) {
  await page.viewport(width, 800);
  const attrs = new Map(
    rootAttrs.map((name) => [name, document.documentElement.getAttribute(name)]),
  );
  const keys = ["__laolaoSidebar", "__laolaoStartupHomeClock", "__laolaoStartupHomeRandom"];
  const owners = keys.map((key) => [key, Object.getOwnPropertyDescriptor(host, key)] as const);
  const oldLive = localStorage.getItem(LIVE_KEY);
  const style = document.createElement("style");
  const surface = document.createElement("main");
  cleanups.push(() => {
    style.remove();
    surface.remove();
    for (const [key, value] of attrs) {
      if (value === null) {
        document.documentElement.removeAttribute(key);
      } else {
        document.documentElement.setAttribute(key, value);
      }
    }
    for (const [key, descriptor] of owners) {
      if (descriptor) {
        Object.defineProperty(host, key, descriptor);
      } else {
        delete host[key];
      }
    }
    if (oldLive === null) {
      localStorage.removeItem(LIVE_KEY);
    } else {
      localStorage.setItem(LIVE_KEY, oldLive);
    }
  });
  document.documentElement.setAttribute("data-laolao-mode", "project");
  document.documentElement.setAttribute("data-theme-mode", theme);
  document.documentElement.toggleAttribute("data-pinkie-night", theme === "dark");
  style.textContent = startupStyles;
  document.head.append(style);
  surface.className = "chat-main";
  document.body.append(surface);
  if (stored === undefined) {
    localStorage.removeItem(LIVE_KEY);
  } else {
    localStorage.setItem(LIVE_KEY, stored);
  }

  const date = new Date(2026, 11, 24, 19);
  const recent = deferred(),
    written = deferred();
  const calls: Array<{ method: string; params?: Record<string, unknown>; timeout?: number }> = [];
  host["__laolaoStartupHomeClock"] = () => date;
  host["__laolaoStartupHomeRandom"] = () => 0;
  host["__laolaoSidebar"] = {
    mode: "project",
    gwRequest(method: string, params?: Record<string, unknown>, timeout?: number) {
      calls.push({ method, params, timeout });
      if (method === "sessions.list") {
        return recent.promise;
      }
      if (method === "pinkie.home.lines") {
        return written.promise;
      }
      // The old canned native path must fail its own assertions, not use a live service.
      return Promise.resolve({});
    },
  };

  // Actual native startup installer (boot/800), with only the documented
  // navigation/session seams and fake local gateway responses. No legacy script.
  const boot = installStartupHome(host, {
    sessionStorage: null,
    getHref: () => "http://localhost/chat?session=agent:project:main",
    getNavigationType: () => "navigate",
  });
  cleanups.push(() => boot?.dispose());
  expect(boot?.api).toBe(host[STARTUP_HOME_KEY]);
  expect(boot?.decision.active).toBe(true);
  const finishRecent = async () => {
    recent.resolve({
      sessions: [{ key: "agent:project:demo", label: "写周报", updatedAt: date.getTime() }],
    });
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "pinkie.home.lines")).toEqual({
        method: "pinkie.home.lines",
        params: {
          mode: "project",
          date: "2026-12-24",
          hour: 19,
          recent: [{ title: "写周报", when: "今天" }],
        },
        timeout: 30_000,
      }),
    );
  };
  return { written, calls, boot: boot!, finishRecent };
}

describe("installed native startup-home live line", () => {
  it.each([
    [1280, "light"],
    [390, "dark"],
  ] as const)("reserves the same greeting at %dpx / %s", async (width, theme) => {
    const h = await mount(width, theme, "旧句");
    expect(heading().textContent).toBe("\u00a0");
    const reserved = heading().getBoundingClientRect().height;
    expect(reserved).toBeGreaterThan(0);
    await h.finishRecent();
    expect(heading().textContent).toBe("\u00a0");
    const original = heading();
    h.written.resolve({ lines: ["旧句", "写周报那页还开着"] });
    await vi.waitFor(() => expect(heading().textContent).toBe("写周报那页还开着"));
    expect(heading()).toBe(original);
    expect(heading().getBoundingClientRect().height).toBeGreaterThanOrEqual(reserved);
    expect(localStorage.getItem(LIVE_KEY)).toBe("写周报那页还开着");
    expect(h.calls.map((call) => call.method)).toEqual(["sessions.list", "pinkie.home.lines"]);
  });

  it("falls back within the six-second budget and displays an expired line only at the next opening", async () => {
    const before = performance.now();
    const h = await mount(390, "dark", "旧句");
    const openingAt = performance.now();
    expect(heading().textContent).toBe("\u00a0");
    await h.finishRecent();
    await vi.waitFor(() => expect(heading().textContent).toBe(fallback), {
      timeout: 8500,
      interval: 50,
    });
    expect(performance.now() - openingAt).toBeGreaterThan(5700);
    expect(performance.now() - before).toBeLessThan(9000);
    const original = heading();
    h.written.resolve({ lines: ["晚到的句子"] });
    await vi.waitFor(() => expect(localStorage.getItem(LIVE_KEY)).toBe("晚到的句子"));
    h.boot.api.mount();
    await frame();
    expect(heading()).toBe(original);
    expect(heading().textContent).toBe(fallback);
    h.boot.api.leave();
    window.dispatchEvent(
      new CustomEvent("laolao:mode-session-handoff", {
        detail: { mode: "project", sessionKey: "agent:project:main" },
      }),
    );
    expect(heading().textContent).toBe("晚到的句子");
  }, 12000);

  it("does not delay the first-ever greeting or swap a successful background answer into it", async () => {
    const h = await mount(1280, "light");
    expect(heading().textContent).toBe(fallback);
    const original = heading();
    await h.finishRecent();
    h.written.resolve({ lines: ["后台写好的句子"] });
    await vi.waitFor(() => expect(localStorage.getItem(LIVE_KEY)).toBe("后台写好的句子"));
    h.boot.api.mount();
    await frame();
    expect(heading()).toBe(original);
    expect(heading().textContent).toBe(fallback);
    expect(h.calls.filter((call) => call.method === "pinkie.home.lines")).toHaveLength(1);
  });
});
