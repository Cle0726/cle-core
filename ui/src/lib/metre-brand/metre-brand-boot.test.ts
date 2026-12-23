import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreBrand, type MetreBrandBootRoot } from "./metre-brand-boot.ts";
import * as brand from "./metre-brand.ts";
import type { MetreBrandDocument } from "./metre-brand.ts";

const BRAND_KEY = "__pinkieMetreBrand";

type Listener = (event: unknown) => void;

interface FakeElement {
  tagName: string;
  nodeType: number;
  id: string;
  className: string;
  innerHTML: string;
  textContent: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeElement[];
  childNodes: FakeElement[];
  parentNode: FakeElement | null;
  parentElement: FakeElement | null;
  isConnected: boolean;
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  };
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  removeAttribute(name: string): void;
  appendChild(child: FakeElement): FakeElement;
  insertBefore(child: FakeElement, ref: FakeElement | null): FakeElement;
  removeChild(child: FakeElement): FakeElement;
  remove(): void;
  contains(other: unknown): boolean;
  closest(selector: string): FakeElement | null;
  matches(selector: string): boolean;
  querySelector(selector: string): FakeElement | null;
  querySelectorAll(selector: string): FakeElement[];
  getElementsByTagName(name: string): FakeElement[];
  addEventListener(type: string, listener: Listener, options?: unknown): void;
  removeEventListener(type: string, listener: Listener, options?: unknown): void;
  dispatchEvent(event: unknown): boolean;
  getBoundingClientRect(): {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  focus(): void;
  blur(): void;
}

function createFakeElement(tagName: string): FakeElement {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    id: "",
    className: "",
    innerHTML: "",
    textContent: "",
    style: {},
    dataset: {},
    children: [],
    childNodes: [],
    parentNode: null,
    parentElement: null,
    isConnected: true,
    classList: {
      add: (...names) => {
        for (const name of names) {
          classes.add(name);
        }
      },
      remove: (...names) => {
        for (const name of names) {
          classes.delete(name);
        }
      },
      toggle: (name, force) => {
        const next = force ?? !classes.has(name);
        if (next) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
        return next;
      },
      contains: (name) => classes.has(name),
    },
    setAttribute: (name, value) => {
      attrs.set(name, String(value));
    },
    getAttribute: (name) => attrs.get(name) ?? null,
    hasAttribute: (name) => attrs.has(name),
    removeAttribute: (name) => {
      attrs.delete(name);
    },
    appendChild: (child) => {
      el.children.push(child);
      el.childNodes.push(child);
      child.parentNode = el;
      child.parentElement = el;
      return child;
    },
    insertBefore: (child) => el.appendChild(child),
    removeChild: (child) => {
      el.children = el.children.filter((c) => c !== child);
      el.childNodes = el.childNodes.filter((c) => c !== child);
      child.parentNode = null;
      child.parentElement = null;
      return child;
    },
    remove: () => {
      el.parentNode?.removeChild(el);
    },
    contains: (other) => other === el || el.children.some((c) => c.contains(other)),
    closest: () => null,
    matches: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    focus: () => {},
    blur: () => {},
  };
  return el;
}

interface FakeDocumentHandle {
  doc: MetreBrandDocument;
  body: FakeElement;
  addEventListener: ReturnType<typeof vi.fn>;
  fire(type: string): void;
  setReadyState(state: string): void;
}

function createFakeDocument(readyState = "complete"): FakeDocumentHandle {
  const listeners = new Map<string, Listener[]>();
  const documentElement = createFakeElement("html");
  const head = createFakeElement("head");
  const body = createFakeElement("body");
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const addEventListener = vi.fn((type: string, listener: Listener) => {
    const list = listeners.get(type) ?? [];
    list.push(listener);
    listeners.set(type, list);
  });
  const state = { readyState };
  const fake = {
    nodeType: 9,
    get readyState() {
      return state.readyState;
    },
    documentElement,
    head,
    body,
    activeElement: body,
    createElement: (tag: string) => createFakeElement(tag),
    createElementNS: (_ns: string, tag: string) => createFakeElement(tag),
    createTextNode: (text: string) => {
      const node = createFakeElement("#text");
      node.textContent = text;
      return node;
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    contains: (other: unknown) => documentElement.contains(other),
    addEventListener,
    removeEventListener: vi.fn((type: string, listener: Listener) => {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((l) => l !== listener),
      );
    }),
    dispatchEvent: () => true,
  };
  return {
    doc: fake as unknown as MetreBrandDocument,
    body,
    addEventListener,
    fire: (type) => {
      const list = listeners.get(type) ?? [];
      listeners.set(type, []);
      for (const listener of list) {
        listener({ type });
      }
    },
    setReadyState: (next) => {
      state.readyState = next;
    },
  };
}

interface RootHandle {
  root: MetreBrandBootRoot;
  observe: ReturnType<typeof vi.fn>;
  disconnects: ReturnType<typeof vi.fn>[];
  doc: FakeDocumentHandle;
}

function createRoot(readyState = "complete"): RootHandle {
  const doc = createFakeDocument(readyState);
  const disconnects: ReturnType<typeof vi.fn>[] = [];
  const observe = vi.fn(() => {
    const disconnect = vi.fn();
    disconnects.push(disconnect);
    return { disconnect };
  });
  const root: MetreBrandBootRoot = {
    document: doc.doc,
    performance: { now: () => 0 },
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    innerWidth: 1280,
    innerHeight: 800,
    Pinkie: { domWatch: { observe } },
  };
  return { root, observe, disconnects, doc };
}

function readMember(target: unknown, name: string): unknown {
  const value: unknown = (target as Record<string, unknown>)[name];
  if (typeof value === "function") {
    return (value as () => unknown).call(target);
  }
  return value;
}

function installMutationObserverTrap(): ReturnType<typeof vi.fn> {
  const ctor = vi.fn(() => {
    throw new Error("raw MutationObserver must not be constructed");
  });
  vi.stubGlobal("MutationObserver", ctor);
  return ctor;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("installMetreBrand", () => {
  it("uses the shared epoch clock rather than the page-local performance clock", () => {
    const { root } = createRoot();
    const epoch = 1_800_000_000_123;
    vi.spyOn(Date, "now").mockReturnValue(epoch);
    const create = vi.spyOn(brand, "createMetreBrand");
    const api = installMetreBrand(root);
    try {
      const deps = create.mock.calls[0]?.[0];
      expect(deps?.now()).toBe(epoch);
    } finally {
      api?.dispose();
    }
  });

  it("publishes the brand API on the root with the expected surface", () => {
    installMutationObserverTrap();
    const { root } = createRoot();

    const api = installMetreBrand(root);

    expect(api).not.toBeNull();
    expect(root[BRAND_KEY]).toBe(api);
    for (const member of ["mark", "isOpen", "open", "close", "start", "dispose"]) {
      expect(api).toHaveProperty(member);
    }
    for (const method of ["mark", "open", "close", "start", "dispose"]) {
      expect(typeof (api as unknown as Record<string, unknown>)[method]).toBe("function");
    }

    const markup = readMember(api, "mark");
    expect(typeof markup).toBe("string");
    expect(markup).toMatch(/<svg[\s>]/);
    expect(markup).toContain("</svg>");

    expect(readMember(api, "isOpen")).toBe(false);

    api?.dispose();
  });

  it("stays inert when a legacy injection already owns the brand slot", () => {
    const { root, observe, doc } = createRoot();
    const legacy = { legacy: true, mark: () => "<svg></svg>" };
    root[BRAND_KEY] = legacy;

    const result = installMetreBrand(root);

    expect(result).toBeNull();
    expect(root[BRAND_KEY]).toBe(legacy);
    expect(legacy).toEqual({ legacy: true, mark: legacy.mark });
    expect(observe).not.toHaveBeenCalled();
    expect(doc.addEventListener).not.toHaveBeenCalledWith(
      "DOMContentLoaded",
      expect.anything(),
      expect.anything(),
    );
  });

  it("is idempotent and keeps the first API instance on repeat installs", () => {
    const { root, observe } = createRoot();

    const first = installMetreBrand(root);
    const callsAfterFirst = observe.mock.calls.length;
    const second = installMetreBrand(root);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(root[BRAND_KEY]).toBe(first);
    expect(observe.mock.calls.length).toBe(callsAfterFirst);

    first?.dispose();
  });

  it("returns null cleanly when the root has no document", () => {
    const { root } = createRoot();
    delete root.document;

    let result: unknown = "unset";
    expect(() => {
      result = installMetreBrand(root);
    }).not.toThrow();

    expect(result).toBeNull();
    expect(root[BRAND_KEY]).toBeUndefined();
  });

  it("observes via Pinkie.domWatch on start and disconnects on dispose", () => {
    const mutationObserver = installMutationObserverTrap();
    const { root, observe, disconnects } = createRoot("complete");

    const api = installMetreBrand(root);

    expect(api).not.toBeNull();
    expect(observe).toHaveBeenCalled();
    expect(mutationObserver).not.toHaveBeenCalled();
    for (const call of observe.mock.calls as unknown[][]) {
      expect(call[0]).toBeTruthy();
      expect(typeof call[1]).toBe("function");
    }
    expect(disconnects.length).toBe(observe.mock.calls.length);

    expect(() => api?.dispose()).not.toThrow();

    for (const disconnect of disconnects) {
      expect(disconnect).toHaveBeenCalled();
    }
    expect(mutationObserver).not.toHaveBeenCalled();
  });

  it("falls back to an inert observer when Pinkie.domWatch is missing", () => {
    const mutationObserver = installMutationObserverTrap();
    const { root } = createRoot("complete");
    delete root.Pinkie;

    const api = installMetreBrand(root);

    expect(api).not.toBeNull();
    expect(mutationObserver).not.toHaveBeenCalled();
    expect(() => api?.dispose()).not.toThrow();
  });

  it("defers start until DOMContentLoaded while the document is loading", () => {
    installMutationObserverTrap();
    const { root, observe, doc } = createRoot("loading");

    const api = installMetreBrand(root);

    expect(api).not.toBeNull();
    expect(root[BRAND_KEY]).toBe(api);
    expect(observe).not.toHaveBeenCalled();
    expect(doc.addEventListener).toHaveBeenCalledWith(
      "DOMContentLoaded",
      expect.any(Function),
      expect.objectContaining({ once: true }),
    );

    doc.setReadyState("interactive");
    doc.fire("DOMContentLoaded");

    expect(observe).toHaveBeenCalled();

    api?.dispose();
  });
});
