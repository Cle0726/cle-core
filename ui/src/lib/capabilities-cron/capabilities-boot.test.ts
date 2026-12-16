import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { installCapabilities } from "./capabilities-boot.ts";

type PollHandle = Mock<() => void> & {
  stop: Mock<() => void>;
  dispose: Mock<() => void>;
  cancel: Mock<() => void>;
};

type CapabilitiesApi = { mount: (target: Element) => void };

const w = window as unknown as Record<string, unknown>;

const SETTINGS_READY = "pinkie:settings-ready";
const GLOBAL_KEYS = ["__pinkieCapabilities", "__laolaoSidebar", "__laolaoRichApi", "Pinkie"];

let saved: Map<string, { present: boolean; value: unknown }>;
let nodes: Element[];
let pollArgs: unknown[][];
let pollHandles: PollHandle[];
let poll: Mock<(...args: unknown[]) => PollHandle>;
let rpc: Mock<(method: string, params?: unknown) => Promise<unknown>>;
let handle: ReturnType<typeof installCapabilities> | undefined;

function makeHandle(): PollHandle {
  return Object.assign(vi.fn<() => void>(), {
    stop: vi.fn<() => void>(),
    dispose: vi.fn<() => void>(),
    cancel: vi.fn<() => void>(),
  });
}

function wasStopped(h: PollHandle): boolean {
  return (
    h.mock.calls.length +
      h.stop.mock.calls.length +
      h.dispose.mock.calls.length +
      h.cancel.mock.calls.length >
    0
  );
}

function runPolls(): void {
  for (const args of pollArgs) {
    for (const arg of args) {
      if (typeof arg === "function") {
        (arg as () => unknown)();
        break;
      }
      if (arg && typeof arg === "object") {
        const fn = Object.values(arg as Record<string, unknown>).find(
          (v) => typeof v === "function",
        );
        if (fn) {
          (fn as () => unknown)();
          break;
        }
      }
    }
  }
}

function append<T extends Element>(el: T): T {
  document.body.append(el);
  nodes.push(el);
  return el;
}

function makeSettings(): { root: HTMLElement; scroll: HTMLElement; footer: HTMLElement } {
  const root = document.createElement("div");
  root.id = "laolao-user-settings";
  root.className = "pinkie-user-settings";
  const scroll = document.createElement("div");
  scroll.className = "pinkie-user-settings__scroll";
  const body = document.createElement("div");
  body.className = "pinkie-user-settings__body";
  scroll.append(body);
  const footer = document.createElement("div");
  footer.className = "pinkie-user-settings__footer";
  root.append(scroll, footer);
  append(root);
  return { root, scroll, footer };
}

function fireSettingsReady(root: Element): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_READY, { detail: root }));
}

function hostsIn(root: Element): NodeListOf<Element> {
  return root.querySelectorAll("[data-pinkie-capabilities]");
}

function underscoreKeys(): string[] {
  return Object.keys(window).filter((k) => k.startsWith("__"));
}

beforeEach(() => {
  saved = new Map();
  for (const key of GLOBAL_KEYS) {
    saved.set(key, { present: key in w, value: w[key] });
  }
  delete w["__pinkieCapabilities"];
  nodes = [];
  pollArgs = [];
  pollHandles = [];
  poll = vi.fn((...args: unknown[]) => {
    pollArgs.push(args);
    const h = makeHandle();
    pollHandles.push(h);
    return h;
  });
  rpc = vi.fn<(method: string, params?: unknown) => Promise<unknown>>(async (method: string) => {
    switch (method) {
      case "cron.list":
        return { jobs: [] };
      case "pinkie.cron.targets":
        return { targets: [] };
      case "pinkie.connectors.list":
        return { servers: [] };
      default:
        return { ok: true };
    }
  });
  const prevPinkie = (saved.get("Pinkie")?.value ?? {}) as Record<string, unknown>;
  w["Pinkie"] = { ...prevPinkie, domWatch: { poll }, gateway: { request: rpc } };
  w["__laolaoRichApi"] = { sessionFor: () => "agent:main:test-1" };
  w["__laolaoSidebar"] = { gwRequest: rpc };
  handle = undefined;
});

afterEach(() => {
  handle?.dispose();
  handle = undefined;
  for (const el of nodes) {
    el.remove();
  }
  for (const [key, entry] of saved) {
    if (entry.present) {
      w[key] = entry.value;
    } else {
      delete w[key];
    }
  }
  vi.restoreAllMocks();
});

describe("installCapabilities", () => {
  it("publishes only __pinkieCapabilities with a frozen mount", () => {
    const before = underscoreKeys();
    handle = installCapabilities();

    expect(handle).not.toBeNull();
    const api = w["__pinkieCapabilities"] as CapabilitiesApi | undefined;
    expect(typeof api?.mount).toBe("function");

    const added = underscoreKeys().filter((k) => !before.includes(k));
    expect(added).toEqual(["__pinkieCapabilities"]);

    expect(Object.isFrozen(api)).toBe(true);
    const original = api?.mount;
    expect(() => {
      (api as unknown as Record<string, unknown>).mount = () => {};
    }).toThrow(TypeError);
    expect(api?.mount).toBe(original);
  });

  it("stays inert when a legacy __pinkieCapabilities is already present", () => {
    const legacy = { mount: vi.fn() };
    w["__pinkieCapabilities"] = legacy;

    const result = installCapabilities();

    expect(result).toBeNull();
    expect(w["__pinkieCapabilities"]).toBe(legacy);
    expect(poll).not.toHaveBeenCalled();
  });

  it("mounts cron and connector panels into the settings scroll on settings-ready", () => {
    handle = installCapabilities();
    const { root, scroll, footer } = makeSettings();

    fireSettingsReady(root);

    const hosts = hostsIn(root);
    expect(hosts).toHaveLength(1);
    const host = hosts[0];
    expect(scroll.contains(host)).toBe(true);
    expect(host.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.children.length).toBeGreaterThanOrEqual(2);
  });

  it("mounts into settings that already exist at install time", () => {
    const { root, scroll } = makeSettings();

    handle = installCapabilities();
    runPolls();

    const hosts = hostsIn(root);
    expect(hosts).toHaveLength(1);
    expect(scroll.contains(hosts[0])).toBe(true);
    expect(hosts[0].children.length).toBeGreaterThanOrEqual(2);
  });

  it("is idempotent across repeated settings-ready events and mount calls", () => {
    handle = installCapabilities();
    const { root } = makeSettings();

    fireSettingsReady(root);
    const panelCount = hostsIn(root)[0]?.children.length;
    expect(panelCount).toBeGreaterThanOrEqual(2);

    const api = w["__pinkieCapabilities"] as CapabilitiesApi;
    api.mount(root);
    api.mount(root);
    fireSettingsReady(root);
    runPolls();

    expect(hostsIn(root)).toHaveLength(1);
    expect(hostsIn(root)[0]?.children.length).toBe(panelCount);
  });

  it("dispose stops polls, detaches listeners, clears the global and allows reinstall", () => {
    const installed = installCapabilities();
    expect(installed).not.toBeNull();

    installed?.dispose();

    for (const h of pollHandles) {
      expect(wasStopped(h)).toBe(true);
    }
    expect("__pinkieCapabilities" in w).toBe(false);

    const { root } = makeSettings();
    fireSettingsReady(root);
    expect(root.querySelector("[data-pinkie-capabilities]")).toBeNull();

    handle = installCapabilities();
    expect(handle).not.toBeNull();
    expect(typeof (w["__pinkieCapabilities"] as CapabilitiesApi | undefined)?.mount).toBe(
      "function",
    );
  });
});
