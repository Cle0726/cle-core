import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECAP_PREFS_KEY, installRecap } from "./recap-boot.ts";
import { createRecapCardElement, createSettingsCardElement, type RecapPrefs } from "./recap.ts";

type TestWindow = Window & Record<string, unknown>;
type RecapHandle = NonNullable<ReturnType<typeof installRecap>>;
type InstallOptions = NonNullable<Parameters<typeof installRecap>[0]>;
type PropSnapshot = { present: boolean; value: unknown };
type GwRequest = (method: string, params?: unknown) => Promise<unknown>;

const w = window as unknown as TestWindow;
const POLL_MS = 1500;
const WAIT = { timeout: 2000, interval: 20 };

let handles: Set<RecapHandle>;
let created: Element[];
let ticks: Array<() => unknown>;
let stopSpy: Mock<() => void>;
let pollSpy: Mock<(...args: unknown[]) => unknown>;
let savedPinkie: PropSnapshot;
let savedSidebar: PropSnapshot;
let savedPrefs: string | null;
let rootAttrs: Array<[string, string]>;

function snapshotProp(key: string): PropSnapshot {
  return { present: Object.hasOwn(w, key), value: w[key] };
}

function restoreProp(key: string, snapshot: PropSnapshot): void {
  if (snapshot.present) {
    w[key] = snapshot.value;
  } else {
    Reflect.deleteProperty(w, key);
  }
}

function underscoreKeys(): Set<string> {
  return new Set(Object.getOwnPropertyNames(window).filter((key) => key.startsWith("__")));
}

function track<T extends Element>(el: T): T {
  created.push(el);
  return el;
}

function install(options: InstallOptions = {}): RecapHandle | null {
  const handle = installRecap({ win: w, doc: document, pollIntervalMs: POLL_MS, ...options });
  if (handle) {
    handles.add(handle);
  }
  return handle;
}

function disposeHandle(handle: RecapHandle): void {
  handles.delete(handle);
  handle.dispose();
}

async function flush(): Promise<void> {
  await new Promise<void>((done) => {
    setTimeout(done, 20);
  });
}

async function runTicks(): Promise<void> {
  await Promise.all(ticks.map((tick) => Promise.resolve(tick())));
}

function pollUsedInterval(ms: number): boolean {
  return pollSpy.mock.calls.some((args) =>
    args.some(
      (arg) =>
        arg === ms || (typeof arg === "object" && arg !== null && Object.values(arg).includes(ms)),
    ),
  );
}

function createSettingsTarget(): HTMLElement {
  const target = track(document.createElement("section"));
  target.className = "laolao-settings";
  document.body.append(target);
  return target;
}

function fireSettingsReady(target: Element): void {
  window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: target }));
}

function mountStartupHome(): { home: HTMLElement; recent: HTMLElement } {
  document.documentElement.setAttribute("data-laolao-startup-home", "1");
  const chatMain = track(document.createElement("div"));
  chatMain.className = "chat-main";
  const recent = document.createElement("div");
  recent.className = "laolao-startup-home__recent";
  chatMain.append(recent);
  document.body.append(chatMain);
  return { home: chatMain, recent };
}

function makeGwRequest(): Mock<GwRequest> {
  return vi.fn<GwRequest>((method: string) => {
    if (method === "sessions.list") {
      return Promise.resolve({
        sessions: [{ key: "agent:main:main", label: "Main", updatedAt: Date.UTC(2026, 10, 28) }],
      });
    }
    if (method === "pinkie.recap.month") {
      return Promise.resolve({
        study: { minutes: 245, answered: 96, wrong: 12, reviews: 34, activeDays: 14 },
        vocab: { added: 28, reviewed: 19 },
        streak: { current: 5, best: 7 },
      });
    }
    return Promise.resolve({});
  });
}

describe("installRecap", () => {
  beforeEach(() => {
    handles = new Set();
    created = [];
    ticks = [];
    savedPinkie = snapshotProp("Pinkie");
    savedSidebar = snapshotProp("__laolaoSidebar");
    savedPrefs = localStorage.getItem(RECAP_PREFS_KEY);
    rootAttrs = Array.from(document.documentElement.attributes, (attr): [string, string] => [
      attr.name,
      attr.value,
    ]);

    localStorage.removeItem(RECAP_PREFS_KEY);
    Reflect.deleteProperty(w, "__laolaoSidebar");

    stopSpy = vi.fn<() => void>();
    pollSpy = vi.fn<(...args: unknown[]) => unknown>((...args: unknown[]) => {
      for (const arg of args) {
        if (typeof arg === "function") {
          ticks.push(arg as () => unknown);
        }
      }
      return Object.assign(() => stopSpy(), { stop: () => stopSpy() });
    });
    w["Pinkie"] = { domWatch: { poll: pollSpy } };
  });

  afterEach(() => {
    for (const handle of handles) {
      handle.dispose();
    }
    handles.clear();
    for (const el of document.querySelectorAll(
      ".laolao-recap-settings, .laolao-startup-home__recap",
    )) {
      el.remove();
    }
    for (const el of created) {
      el.remove();
    }
    created = [];

    restoreProp("Pinkie", savedPinkie);
    restoreProp("__laolaoSidebar", savedSidebar);

    if (savedPrefs === null) {
      localStorage.removeItem(RECAP_PREFS_KEY);
    } else {
      localStorage.setItem(RECAP_PREFS_KEY, savedPrefs);
    }

    const root = document.documentElement;
    for (const name of root.getAttributeNames()) {
      root.removeAttribute(name);
    }
    for (const [name, value] of rootAttrs) {
      root.setAttribute(name, value);
    }
  });

  it("installs idempotently without new window.__* keys and drives Pinkie.domWatch.poll", () => {
    const before = underscoreKeys();

    const first = install();
    expect(first).not.toBeNull();
    if (!first) {
      return;
    }
    const pollCalls = pollSpy.mock.calls.length;
    expect(pollCalls).toBeGreaterThan(0);
    expect(pollUsedInterval(POLL_MS)).toBe(true);

    const second = install();
    expect(second === null || second === first).toBe(true);
    expect(pollSpy.mock.calls.length).toBe(pollCalls);
    expect(underscoreKeys()).toEqual(before);

    disposeHandle(first);
    expect(stopSpy).toHaveBeenCalled();
    expect(underscoreKeys()).toEqual(before);
  });

  it("mounts the settings card on pinkie:settings-ready without duplicating legacy cards", async () => {
    const target = createSettingsTarget();
    install();

    fireSettingsReady(target);
    await vi.waitFor(() => {
      expect(document.querySelectorAll(".laolao-recap-settings")).toHaveLength(1);
    }, WAIT);

    fireSettingsReady(target);
    await flush();
    expect(document.querySelectorAll(".laolao-recap-settings")).toHaveLength(1);

    for (const el of document.querySelectorAll(".laolao-recap-settings")) {
      el.remove();
    }
    const legacy = document.createElement("div");
    legacy.className = "laolao-recap-settings";
    target.append(legacy);

    fireSettingsReady(target);
    await flush();
    expect(document.querySelectorAll(".laolao-recap-settings")).toHaveLength(1);
    expect(legacy.isConnected).toBe(true);
  });

  it("renders the home recap during days 1-7 and persists dismissal on close", async () => {
    const { recent } = mountStartupHome();
    install({ now: () => new Date(2026, 11, 3) });

    const gwRequest = makeGwRequest();
    w["__laolaoSidebar"] = { gwRequest };

    await vi.waitFor(async () => {
      await runTicks();
      expect(document.querySelector(".laolao-startup-home__recap")).not.toBeNull();
    }, WAIT);

    const methods = gwRequest.mock.calls.map(([method]) => method);
    expect(methods).toContain("sessions.list");
    expect(methods).toContain("pinkie.recap.month");

    const recap = document.querySelector<HTMLElement>(".laolao-startup-home__recap");
    expect(recap).not.toBeNull();
    if (!recap) {
      return;
    }
    expect(recap.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const close = recap.querySelector<HTMLElement>(".laolao-startup-home__recap-close");
    expect(close).not.toBeNull();
    close?.click();

    await vi.waitFor(() => {
      expect(document.querySelector(".laolao-startup-home__recap")).toBeNull();
    }, WAIT);
    const prefs = JSON.parse(localStorage.getItem(RECAP_PREFS_KEY) ?? "{}") as {
      dismissed?: unknown;
    };
    expect(prefs.dismissed).toBe("2026-11");
  });

  it("does not render the home recap outside days 1-7", async () => {
    mountStartupHome();
    w["__laolaoSidebar"] = { gwRequest: makeGwRequest() };
    install({ now: () => new Date(2026, 11, 15) });

    await runTicks();
    await flush();
    await runTicks();
    await flush();

    expect(document.querySelector(".laolao-startup-home__recap")).toBeNull();
  });

  it("stops mounting after dispose and allows reinstalling", async () => {
    const target = createSettingsTarget();
    const handle = install();
    expect(handle).not.toBeNull();
    if (!handle) {
      return;
    }
    disposeHandle(handle);

    fireSettingsReady(target);
    await flush();
    expect(document.querySelectorAll(".laolao-recap-settings")).toHaveLength(0);

    const again = install();
    expect(again).not.toBeNull();
  });

  it("ships recap.css through styles.css without !important or :host-context", () => {
    const stylesCss = readFileSync(resolve(import.meta.dirname, "../../styles.css"), "utf8");
    const recapCss = readFileSync(resolve(import.meta.dirname, "../../styles/recap.css"), "utf8");

    expect(stylesCss).toContain('@import "./styles/recap.css";');
    expect(recapCss).toContain(".laolao-startup-home__recap");
    expect(recapCss).toContain('html[data-laolao-mode="metre"]');
    expect(recapCss).not.toContain("!important");
    expect(recapCss).not.toContain(":host-context");
  });
});

describe("recap.css Metre regressions", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const recapCss = readFileSync(resolve(here, "../../styles/recap.css"), "utf8");
  const flat = recapCss.replace(/\s+/g, " ");

  it("keeps the Metre strip above the stage and respects reduced motion", () => {
    expect(flat).toMatch(/\.laolao-startup-home__recap \{[^}]*\border: 2;/m);
    expect(flat).toMatch(/\.laolao-startup-home__recap-more \{ display: none; \}/);
    expect(flat).toMatch(
      /html\[data-laolao-mode="metre"\] \.laolao-startup-home__recap \{[^}]*background: var\(--metre-surface\);/,
    );
    expect(flat).toMatch(
      /html\[data-laolao-mode="metre"\] \.chat-main > \.laolao-startup-home__recap \{[^}]*order: -1;[^}]*animation: laolao-recap-metre-in 180ms ease both;/,
    );
    expect(flat).toMatch(
      /html\[data-laolao-mode="metre"\] \.chat-main > \.laolao-startup-home__recap\[data-expanded="1"\] \.laolao-startup-home__recap-body \{[^}]*position: absolute;/,
    );
    expect(flat).toMatch(
      /html\[data-laolao-mode="metre"\] \.chat-main:has\(> \.laolao-startup-home__recap\) \{[^}]*--metre-recap-h: 52px;/,
    );
    expect(flat).toMatch(
      /html\[data-laolao-mode="metre"\]\[data-pinkie-reduce-motion\] \.chat-main > \.laolao-startup-home__recap/,
    );
    expect(flat).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation: none;/);
    const source = readFileSync(resolve(here, "recap.ts"), "utf8");
    expect(source).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|new MutationObserver|setInterval\(|window\.__\w+\s*=/,
    );
    expect(source).not.toMatch(/chat\.send|sessions\.send|agent\.run|fetch\(|XMLHttpRequest/);
    expect(source + recapCss).not.toMatch(/Claude|OpenClaw|Artifacts/i);
  });

  it("restores focus after Escape collapses the preview", () => {
    const card = createRecapCardElement(
      document,
      { month: "2026-11", short: false, lines: ["第一行", "第二行"] },
      { onClose: vi.fn() },
    );
    document.body.append(card);
    try {
      const more = card.querySelector<HTMLButtonElement>(".laolao-startup-home__recap-more")!;
      more.click();
      expect(card.dataset.expanded).toBe("1");
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(card.dataset.expanded).toBeUndefined();
      expect(document.activeElement).toBe(more);
    } finally {
      card.remove();
    }
  });

  it("has zero !important and zero :host-context(", () => {
    expect(recapCss.match(/!important/g)).toBeNull();
    expect(recapCss.match(/:host-context\(/g)).toBeNull();
  });

  it("shows a single Metre button: close hidden while collapsed with more, more hidden while expanded", () => {
    expect(flat).toContain(
      'html[data-laolao-mode="metre"] .chat-main > .laolao-startup-home__recap:not([data-expanded="1"]):has(.laolao-startup-home__recap-more) .laolao-startup-home__recap-close { display: none; }',
    );
    expect(flat).toContain(
      'html[data-laolao-mode="metre"] .chat-main > .laolao-startup-home__recap[data-expanded="1"] .laolao-startup-home__recap-more { display: none; }',
    );
  });

  it("uses --metre-muted for the Metre recap border under both dark-mode selectors", () => {
    expect(flat).toContain(
      'html[data-laolao-mode="metre"][data-pinkie-night] .laolao-startup-home__recap, html[data-laolao-mode="metre"][data-theme-mode="dark"] .laolao-startup-home__recap { border-color: var(--metre-muted',
    );
  });
});

describe("createSettingsCardElement icon and live preview preferences", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    delete (window as unknown as Record<string, unknown>).Pinkie;
  });

  it("renders the recap SVG icon and delegates to Pinkie.pageTools.putIcon when present", () => {
    let prefs: RecapPrefs = {};
    const store = {
      get: () => prefs,
      patch: (patch: Partial<RecapPrefs>) => {
        prefs = { ...prefs, ...patch };
      },
    };
    const rpc = { call: vi.fn(async () => ({})) };
    const card = createSettingsCardElement(document, { rpc, store });
    const icon = card.querySelector(".pinkie-user-settings__icon");
    expect(icon?.textContent).toBe("");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 3v6m-3-3h6",
    );

    const putIcon = vi.fn((host: Element, name: string) => {
      host.setAttribute("data-icon-name", name);
    });
    (window as unknown as Record<string, unknown>).Pinkie = { pageTools: { putIcon } };
    const delegated = createSettingsCardElement(document, { rpc, store });
    const delegatedIcon = delegated.querySelector(".pinkie-user-settings__icon");
    expect(putIcon).toHaveBeenCalledWith(delegatedIcon, "recap");
    expect(delegatedIcon?.getAttribute("data-icon-name")).toBe("recap");
  });

  it("re-renders an open preview on unrestricted toggle and ignores stale responses", async () => {
    const now = () => new Date(2026, 11, 3);
    const updatedAt = new Date(2026, 10, 15).getTime();
    const sessions = [
      "main:a",
      "main:b",
      "project:c",
      "unrestricted:d",
      "unrestricted:e",
      "unrestricted:f",
    ].map((id) => ({ key: `agent:${id}`, updatedAt }));
    let prefs: RecapPrefs = {};
    const store = {
      get: () => prefs,
      patch: (patch: Partial<RecapPrefs>) => {
        prefs = { ...prefs, ...patch };
      },
    };
    let count = 0;
    let releaseFirst: (() => void) | null = null;
    const rpc = {
      call: vi.fn(async (method: string) => {
        if (method === "pinkie.recap.month") {
          return {};
        }
        if (method === "sessions.list") {
          count += 1;
          if (count === 1) {
            return new Promise((done) => {
              releaseFirst = () => done({ sessions });
            });
          }
          return { sessions };
        }
        throw new Error(`Unexpected RPC: ${method}`);
      }),
    };

    const card = createSettingsCardElement(document, { rpc, store, now });
    document.body.append(card);
    const group = card.querySelector('[aria-labelledby="laolao-recap-unrestricted"]')!;
    const [onBtn, offBtn] = [...group.querySelectorAll<HTMLButtonElement>("button")];
    const openBtn = card.querySelector<HTMLButtonElement>(".laolao-recap-open")!;
    const preview = card.querySelector<HTMLElement>(".laolao-recap-preview")!;

    // Turn unrestricted ON and start preview (first request stays pending).
    onBtn.click();
    openBtn.click();
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf("function"));

    // Toggle unrestricted OFF while first preview is still in flight -> starts revision 2.
    offBtn.click();
    expect(offBtn.getAttribute("aria-pressed")).toBe("true");
    await vi.waitFor(() => expect(preview.textContent).toContain("一起聊了 3 个会话"));
    expect(preview.textContent).not.toContain("无限制");
    expect(openBtn.disabled).toBe(false);

    // Clicking the already-selected OFF button is a no-op (no extra RPC).
    const callsBeforeNoop = rpc.call.mock.calls.length;
    offBtn.click();
    expect(rpc.call.mock.calls.length).toBe(callsBeforeNoop);

    // Late arrival of revision 1 must not overwrite revision 2's preview.
    releaseFirst!();
    await flush();
    expect(preview.textContent).toContain("一起聊了 3 个会话");
    expect(preview.textContent).not.toContain("无限制");

    // Toggling unrestricted ON while preview is open re-renders live with all 6 sessions.
    onBtn.click();
    await vi.waitFor(() => expect(preview.textContent).toContain("一起聊了 6 个会话"));
    expect(preview.textContent).toContain("无限制 3 个");
  });
});
