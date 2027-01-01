/* @vitest-environment jsdom */

// K6 selection-actions toolbar: native replacement for laolao-selection-actions.js's DOM half.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSelectionActions } from "./selection-actions-boot.ts";
import { createSelectionActionsController } from "./selection-actions-controller.ts";
import {
  installSelectionToolbar,
  type SelectionToolbar,
  type SelectionToolbarTarget,
} from "./selection-actions-toolbar.ts";

// The registrants' legacy contract name, read through a key (no-underscore-dangle).
const LEGACY = "__pinkieSelectionActions";
const LINE = { left: 100, top: 300, right: 200, bottom: 320, width: 100, height: 20 };
const THREAD_BOX = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 };
const ZERO = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };

let frames: Array<() => void> = [];
let toolbar: SelectionToolbar | null = null;
const originalRects = (Range.prototype as { getClientRects?: unknown }).getClientRects;
const originalBox = Element.prototype.getBoundingClientRect;

function makeTarget(extra: Record<string, unknown> = {}): SelectionToolbarTarget {
  const events = new EventTarget();
  return {
    document,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    requestAnimationFrame: (cb: () => void) => {
      frames.push(cb);
      return frames.length;
    },
    innerWidth: 1200,
    innerHeight: 800,
    ...extra,
  };
}

function flush() {
  const queued = frames;
  frames = [];
  for (const cb of queued) {
    cb();
  }
}

function select(selector: string, length = 5) {
  const node = document.querySelector(selector)!.firstChild!;
  document.getSelection()!.setBaseAndExtent(node, 0, node, length);
  document.dispatchEvent(new Event("selectionchange"));
  flush();
}

function action(order: number, label: string, when = () => true) {
  return {
    order,
    when,
    create: () => Object.assign(document.createElement("button"), { textContent: label }),
    run: vi.fn(),
  };
}

function install(target = makeTarget()) {
  const registry = createSelectionActionsController({ legacyActive: () => false });
  toolbar = installSelectionToolbar(registry, target);
  return { registry, target, toolbar: toolbar! };
}

beforeEach(() => {
  document.body.innerHTML = `
    <div class="chat-thread">
      <div class="chat-group assistant">
        <div class="chat-text" id="reply">hello world from 碧琪</div>
      </div>
      <div class="chat-meta" id="meta">12:00 meta line</div>
    </div>`;
  frames = [];
  (Range.prototype as unknown as { getClientRects: () => unknown[] }).getClientRects = () => [LINE];
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return (this.classList.contains("chat-thread") ? THREAD_BOX : ZERO) as DOMRect;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  toolbar?.dispose();
  toolbar = null;
  document.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
  (Range.prototype as { getClientRects?: unknown }).getClientRects = originalRects;
  Element.prototype.getBoundingClientRect = originalBox;
});

describe("installing", () => {
  it("does not read rendered text for a collapsed caret", () => {
    const { toolbar: ready } = install();
    ready.bridge.register("copy", action(1, "copy"));
    const selection = document.getSelection()!;
    const read = vi.spyOn(selection, "toString");
    try {
      select("#reply", 0);
      expect(read).not.toHaveBeenCalled();
      select("#reply");
      expect(read).toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it("stays inert while the legacy injection owns __pinkieSelectionActions", () => {
    const legacy = { register: vi.fn() };
    const target = makeTarget({ [LEGACY]: legacy });
    const registry = createSelectionActionsController({ legacyActive: () => false });

    expect(installSelectionToolbar(registry, target)).toBeNull();
    expect(target[LEGACY]).toBe(legacy);
    expect(
      installSelectionToolbar(
        createSelectionActionsController({ legacyActive: () => true }),
        makeTarget(),
      ),
    ).toBeNull();
    expect(installSelectionToolbar(null, makeTarget())).toBeNull();
  });

  it("publishes a register bridge into the native registry and ignores a late write", () => {
    const { registry, target, toolbar: ready } = install();
    const bridge = target[LEGACY] as typeof ready.bridge;

    expect(bridge).toBe(ready.bridge);
    bridge.register("ask", action(2, "问碧琪"));
    expect(registry.getActions().map((entry) => entry.id)).toEqual(["ask"]);
    expect(() => {
      target[LEGACY] = { register: () => {} };
    }).not.toThrow();
    expect(target[LEGACY]).toBe(bridge);
  });

  it("keeps accepting registrations once its own bridge holds the legacy name", () => {
    // In production target is window, so the bridge sits on globalThis, where the
    // controller's default legacy check looks. Stub that (undone in afterEach).
    const target = makeTarget();
    const registry = installSelectionActions(target as unknown as Record<string, unknown>);
    toolbar = installSelectionToolbar(registry, target);
    const bridge = target[LEGACY] as SelectionToolbar["bridge"];
    vi.stubGlobal(LEGACY, bridge);

    bridge.register("ask", action(2, "问碧琪"));
    expect(registry!.isLegacyActive()).toBe(false);
    expect(registry!.getActions().map((entry) => entry.id)).toEqual(["ask"]);
  });
});

describe("toolbar", () => {
  it("shows the matching actions in order above the selected line", () => {
    const { toolbar: ready } = install();
    ready.bridge.register("ask", action(2, "问碧琪"));
    ready.bridge.register("note", action(1, "记笔记"));
    ready.bridge.register(
      "vocab",
      action(0, "记生词", () => false),
    );
    select("#reply");

    const host = ready.host()!;
    expect(host.hidden).toBe(false);
    expect(host.getAttribute("role")).toBe("toolbar");
    expect(host.getAttribute("aria-label")).toBe("选中文字的操作");
    expect([...host.children].map((node) => node.textContent)).toEqual(["记笔记", "问碧琪"]);
    expect([...host.children].every((node) => (node as HTMLButtonElement).type === "button")).toBe(
      true,
    );
    expect(host.style.left).toBe("100px");
    expect(host.style.top).toBe("292px");
  });

  it("passes the selection context to `when`, including the assistant group", () => {
    const { toolbar: ready } = install();
    const when = vi.fn(() => true);
    ready.bridge.register("note", action(1, "记笔记", when));
    select("#reply");

    expect(when).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "hello",
        desk: false,
        library: null,
        assistant: document.querySelector(".chat-group.assistant"),
      }),
    );
  });

  it("uses the native library selection source with its owner and not the old reader", () => {
    document.querySelector(".chat-thread")!.setAttribute("data-pinkie-reading", "");
    const source = { title: "Native book" };
    const native = {
      selectionSource: vi.fn(function (this: unknown) {
        expect(this).toBe(native);
        return source;
      }),
    };
    const legacy = { selectionSource: vi.fn(() => ({ title: "Legacy book" })) };
    const { toolbar: ready } = install(
      makeTarget({
        Pinkie: { learning: { library: native } },
        __pinkieLibrary: legacy,
      }),
    );
    const when = vi.fn(() => true);
    ready.bridge.register("note", action(1, "记笔记", when));
    select("#reply");
    expect(native.selectionSource).toHaveBeenCalledWith(expect.objectContaining({ text: "hello" }));
    expect(legacy.selectionSource).not.toHaveBeenCalled();
    expect(when).toHaveBeenCalledWith(expect.objectContaining({ library: source }));
  });

  it("uses the old reader if the native method is absent but respects a native null source", () => {
    document.querySelector(".chat-thread")!.setAttribute("data-pinkie-reading", "");
    const source = { title: "Legacy book" };
    const legacy = { selectionSource: vi.fn(() => source) };
    const native: { selectionSource?: () => unknown } = {};
    const { toolbar: ready } = install(
      makeTarget({
        Pinkie: { learning: { library: native } },
        __pinkieLibrary: legacy,
      }),
    );
    const when = vi.fn(() => true);
    ready.bridge.register("note", action(1, "记笔记", when));
    select("#reply");
    expect(when).toHaveBeenCalledWith(expect.objectContaining({ library: source }));
    legacy.selectionSource.mockClear();
    when.mockClear();
    native.selectionSource = () => null;
    select("#reply", 11);
    expect(legacy.selectionSource).not.toHaveBeenCalled();
    expect(when).toHaveBeenCalledWith(expect.objectContaining({ library: null }));
  });

  it("stays hidden outside chat text and when no action applies", () => {
    const { toolbar: ready } = install();
    ready.bridge.register("ask", action(2, "问碧琪"));
    select("#meta");
    expect(ready.host()).toBeNull();

    const other = install(makeTarget({ document }));
    toolbar = other.toolbar;
    other.toolbar.bridge.register(
      "ask",
      action(2, "问碧琪", () => false),
    );
    select("#reply");
    expect(other.toolbar.host()).toBeNull();
    ready.dispose();
  });

  it("runs the action on click, hides, and stays dismissed for the same selection", () => {
    const { toolbar: ready } = install();
    const ask = action(2, "问碧琪");
    ready.bridge.register("ask", ask);
    select("#reply");
    const host = ready.host()!;

    (host.firstElementChild as HTMLButtonElement).click();
    expect(ask.run).toHaveBeenCalledWith(expect.objectContaining({ text: "hello" }));
    expect(host.hidden).toBe(true);

    document.dispatchEvent(new Event("selectionchange"));
    flush();
    expect(host.hidden).toBe(true);

    select("#reply", 11);
    expect(host.hidden).toBe(false);
  });

  it("hides on Escape and on a session switch", () => {
    const { target, toolbar: ready } = install();
    ready.bridge.register("ask", action(2, "问碧琪"));
    select("#reply");
    const host = ready.host()!;

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(host.hidden).toBe(true);

    (target.dispatchEvent as (event: Event) => boolean)(new Event("pinkie:session-selected"));
    flush();
    expect(host.hidden).toBe(false);
  });

  it("reopens after Escape, collapse, and a fresh identical range without a pointer event", () => {
    const { toolbar: ready } = install();
    ready.bridge.register("ask", action(2, "问碧琪"));
    select("#reply");
    const host = ready.host()!;
    expect(host.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(host.hidden).toBe(true);

    // Keeping the old range (including a layout change) must not reopen it.
    ready.schedule();
    flush();
    expect(host.hidden).toBe(true);
    expect(document.getSelection()?.toString()).toBe("hello");

    select("#reply", 0);
    expect(document.getSelection()?.isCollapsed).toBe(true);
    expect(host.hidden).toBe(true);

    select("#reply");
    expect(document.getSelection()?.toString()).toBe("hello");
    expect(host.hidden).toBe(false);
  });

  it("dispose removes the toolbar and stops listening", () => {
    const { toolbar: ready } = install();
    ready.bridge.register("ask", action(2, "问碧琪"));
    select("#reply");
    ready.dispose();
    toolbar = null;

    expect(document.querySelector(".pinkie-selection-actions")).toBeNull();
    select("#reply", 11);
    expect(document.querySelector(".pinkie-selection-actions")).toBeNull();
  });
});
