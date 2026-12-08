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

async function flush(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function append<T extends Element>(el: T): T {
  document.body.append(el);
  nodes.push(el);
  return el;
}

function makeSettings(): { root: HTMLElement; footer: HTMLElement } {
  const root = document.createElement("div");
  root.className = "pinkie-user-settings";
  const body = document.createElement("div");
  body.className = "pinkie-user-settings__body";
  const footer = document.createElement("div");
  footer.className = "pinkie-user-settings__footer";
  root.append(body, footer);
  append(root);
  return { root, footer };
}

function makeComposer(): HTMLElement {
  const composer = document.createElement("div");
  composer.className = "agent-chat__composer";
  const actions = document.createElement("div");
  actions.className = "agent-chat__composer-actions";
  composer.append(actions);
  append(composer);
  return actions;
}

function fireSettingsReady(root: Element): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_READY, { detail: root }));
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
      case "pinkie.research.status":
        return { armed: false };
      case "pinkie.research.arm":
        return { armed: true };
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
  it("publishes only __pinkieCapabilities with mount and registers both polls", () => {
    const before = underscoreKeys();
    handle = installCapabilities();

    expect(handle).not.toBeNull();
    const api = w["__pinkieCapabilities"] as CapabilitiesApi | undefined;
    expect(typeof api?.mount).toBe("function");

    const added = underscoreKeys().filter((k) => !before.includes(k));
    expect(added).toEqual(["__pinkieCapabilities"]);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("stays inert when a legacy __pinkieCapabilities is already present", () => {
    const legacy = { mount: vi.fn() };
    w["__pinkieCapabilities"] = legacy;

    const result = installCapabilities();

    expect(result).toBeNull();
    expect(w["__pinkieCapabilities"]).toBe(legacy);
    expect(poll).not.toHaveBeenCalled();
  });

  it("mounts cron and connector panels once before the settings footer", () => {
    handle = installCapabilities();
    const { root, footer } = makeSettings();

    fireSettingsReady(root);

    const hosts = root.querySelectorAll("[data-pinkie-capabilities]");
    expect(hosts).toHaveLength(1);
    const host = hosts[0];
    expect(host.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const panelCount = host.children.length;
    expect(panelCount).toBeGreaterThanOrEqual(2);

    const api = w["__pinkieCapabilities"] as CapabilitiesApi;
    api.mount(root);
    api.mount(root);
    fireSettingsReady(root);

    expect(root.querySelectorAll("[data-pinkie-capabilities]")).toHaveLength(1);
    expect(root.querySelector("[data-pinkie-capabilities]")?.children.length).toBe(panelCount);
  });

  it("mounts the research button and arms research on click", async () => {
    handle = installCapabilities();
    const actions = makeComposer();
    runPolls();

    const btn = actions.querySelector<HTMLElement>(".laolao-research-btn");
    expect(btn).not.toBeNull();
    expect(actions.querySelectorAll(".laolao-research-btn")).toHaveLength(1);

    btn?.click();
    await flush();

    expect(rpc).toHaveBeenCalledWith(
      "pinkie.research.arm",
      expect.objectContaining({ on: true }),
      expect.any(Number),
    );
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    expect(btn?.classList.contains("is-on")).toBe(true);
  });

  it("reverts the research button when pinkie.research.arm rejects", async () => {
    rpc.mockImplementation(async () => {
      throw new Error("arm failed");
    });
    handle = installCapabilities();
    const actions = makeComposer();
    runPolls();

    const btn = actions.querySelector<HTMLElement>(".laolao-research-btn");
    expect(btn).not.toBeNull();

    btn?.click();
    await flush();

    expect(rpc).toHaveBeenCalledWith(
      "pinkie.research.arm",
      expect.objectContaining({ on: true }),
      expect.any(Number),
    );
    expect(btn?.getAttribute("aria-pressed")).not.toBe("true");
    expect(btn?.classList.contains("is-on")).toBe(false);
  });

  it("dispose stops polls, detaches listeners, removes the button and allows reinstall", () => {
    const installed = installCapabilities();
    expect(installed).not.toBeNull();
    const actions = makeComposer();
    runPolls();
    expect(actions.querySelector(".laolao-research-btn")).not.toBeNull();

    installed?.dispose();

    expect(pollHandles).toHaveLength(2);
    for (const h of pollHandles) {
      expect(wasStopped(h)).toBe(true);
    }
    expect(actions.querySelector(".laolao-research-btn")).toBeNull();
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
