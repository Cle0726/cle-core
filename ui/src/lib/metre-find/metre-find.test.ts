import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi } from "vitest";
import {
  THREAD,
  SCOPE,
  BAR,
  EDITOR,
  HL,
  HL_CUR,
  MAX,
  SKIP,
  ICON,
  fold,
  positions,
  textNodes,
  collect,
  createMetreFind,
} from "./metre-find.ts";

class FText {
  nodeType = 3;
  data: string;
  parentElement: FEl | null = null;
  isConnected = true;
  constructor(data: string) {
    this.data = data;
  }
}

class FEl {
  nodeType = 1;
  tagName: string;
  childNodes: (FEl | FText)[] = [];
  parentElement: FEl | null = null;
  isConnected = true;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  listeners: Record<string, ((event: any) => void)[]> = {};
  className = "";
  hidden = false;
  textContent = "";
  style: Record<string, string> = {};
  title = "";
  innerHTML = "";
  type = "";
  placeholder = "";
  spellcheck = true;
  value = "";
  disabled = false;
  focus = vi.fn();
  select = vi.fn();
  scrollIntoView = vi.fn();
  rect = { top: 0, right: 1200, bottom: 40, left: 0 };
  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  get classList(): string[] {
    return this.className.split(/\s+/).filter(Boolean);
  }
  append(...kids: (FEl | FText)[]): void {
    for (const kid of kids) {
      kid.parentElement = this;
      this.childNodes.push(kid);
    }
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  addEventListener(type: string, fn: (event: any) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  closest(selector: string): FEl | null {
    // oxlint-disable-next-line typescript/no-this-alias
    let node: FEl | null = this;
    while (node) {
      if (selector === BAR && node.classList.includes("pk-metre-find")) {
        return node;
      }
      if (selector === "[data-find]" && node.dataset.find) {
        return node;
      }
      if (selector === EDITOR) {
        if (
          ["monaco-editor", "monaco-diff-editor", "cm-editor", "pk-wb", "pk-wb-host"].some((c) =>
            node!.classList.includes(c),
          ) ||
          node.attrs.has("data-workbench-editor")
        ) {
          return node;
        }
      }
      node = node.parentElement;
    }
    return null;
  }
  getBoundingClientRect(): { top: number; right: number; bottom: number; left: number } {
    return this.rect;
  }
}

class FRange {
  startContainer: FEl | FText | null = null;
  startOffset = 0;
  endContainer: FEl | FText | null = null;
  endOffset = 0;
  bottom = 1;
  setStart(node: FEl | FText, offset: number): void {
    this.startContainer = node;
    this.startOffset = offset;
  }
  setEnd(node: FEl | FText, offset: number): void {
    this.endContainer = node;
    this.endOffset = offset;
  }
  getBoundingClientRect(): { top: number; bottom: number } {
    return { top: 0, bottom: this.bottom };
  }
}
class FakeDoc {
  documentElement: FEl;
  body: FEl;
  activeElement: FEl | null = null;
  thread: FEl | null = null;
  blocks: FEl[] = [];
  constructor() {
    this.documentElement = new FEl("html");
    this.body = new FEl("body");
    this.documentElement.append(this.body);
  }
  createElement(tag: string): FEl {
    return new FEl(tag);
  }
  createRange(): FRange {
    return new FRange();
  }
  querySelector(selector: string): FEl | null {
    if (selector === THREAD) {
      return this.thread;
    }
    return null;
  }
  querySelectorAll(selector: string): FEl[] {
    return selector === SCOPE ? this.blocks : [];
  }
}

const key = (over: Record<string, unknown> = {}): any => ({
  key: "f",
  code: "KeyF",
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  keyCode: 0,
  target: null,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  ...over,
});

function setup(over: Record<string, unknown> = {}) {
  const doc = new FakeDoc();
  doc.documentElement.setAttribute("data-laolao-mode", "metre");
  const winListeners: Record<string, ((event: any) => void)[]> = {};
  const win = {
    innerWidth: 1200,
    getSelection: () => null,
    addEventListener: (type: string, fn: (event: any) => void) => {
      (winListeners[type] ??= []).push(fn);
    },
    removeEventListener: (type: string, fn: (event: any) => void) => {
      winListeners[type] = (winListeners[type] ?? []).filter((f) => f !== fn);
    },
  };
  const raf = vi.fn((_cb: () => void) => 1 as unknown as ReturnType<typeof setTimeout>);
  const deps: Record<string, unknown> = { doc, win, raf, ...over };
  const api = createMetreFind(deps as any);
  return { doc, win, winListeners, raf, api };
}

function blockWith(...parts: (string | [string, string])[]): FEl {
  const block = new FEl("div");
  block.className = "chat-text";
  for (const part of parts) {
    if (typeof part === "string") {
      block.append(new FText(part));
    } else {
      const el = new FEl(part[0]);
      el.append(new FText(part[1]));
      block.append(el);
    }
  }
  return block;
}
const barOf = (doc: FakeDoc): FEl | undefined =>
  doc.body.childNodes.find((n): n is FEl => n instanceof FEl && n.className === "pk-metre-find");
const inputOf = (doc: FakeDoc): FEl | undefined =>
  barOf(doc)?.childNodes.find(
    (n): n is FEl => n instanceof FEl && n.className === "pk-metre-find__input",
  );
const countOf = (doc: FakeDoc): FEl | undefined =>
  barOf(doc)?.childNodes.find(
    (n): n is FEl => n instanceof FEl && n.className === "pk-metre-find__count",
  );
const btnOf = (doc: FakeDoc, act: string): FEl | undefined =>
  barOf(doc)?.childNodes.find((n): n is FEl => n instanceof FEl && n.dataset.find === act);

function typeQuery(doc: FakeDoc, text: string): void {
  const input = inputOf(doc)!;
  input.value = text;
  (input.listeners.input![0] as (e: any) => void)({});
}

describe("constants", () => {
  it("exports the stable selectors and limits", () => {
    expect(THREAD).toBe(".chat-thread");
    expect(SCOPE).toBe(".chat-thread .chat-text");
    expect(BAR).toBe(".pk-metre-find");
    expect(EDITOR).toContain(".monaco-editor");
    expect(HL).toBe("pk-metre-find");
    expect(HL_CUR).toBe("pk-metre-find-current");
    expect(MAX).toBe(1000);
    expect(SKIP.test("SCRIPT")).toBe(true);
    expect(SKIP.test("STYLE")).toBe(true);
    expect(SKIP.test("TEMPLATE")).toBe(true);
    expect(SKIP.test("DIV")).toBe(false);
  });

  it("keeps the three inline SVG icons verbatim", () => {
    expect(ICON.prev).toContain('<path d="M4 10l4-4 4 4"/>');
    expect(ICON.next).toContain('<path d="M4 6l4 4 4-4"/>');
    expect(ICON.close).toContain('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>');
    expect(ICON.prev.startsWith('<svg viewBox="0 0 16 16"')).toBe(true);
  });
});

describe("fold", () => {
  it("lowercases while preserving length", () => {
    expect(fold("AbC")).toBe("abc");
    expect(fold("ÉCOLE")).toBe("école");
  });
});

describe("positions", () => {
  it("is case-insensitive and returns [start, end) pairs", () => {
    expect(positions("Foo foo FOO", "foo")).toEqual([
      [0, 3],
      [4, 7],
      [8, 11],
    ]);
  });

  it("does not overlap matches", () => {
    expect(positions("aaaa", "aa")).toEqual([
      [0, 2],
      [2, 4],
    ]);
  });

  it("returns nothing for empty or whitespace-only queries", () => {
    expect(positions("abc", "")).toEqual([]);
    expect(positions("abc", "   ")).toEqual([]);
    expect(positions("", "a")).toEqual([]);
  });

  it("caps the number of matches at MAX", () => {
    expect(positions("a".repeat(MAX + 10), "a")).toHaveLength(MAX);
  });
});
describe("textNodes", () => {
  it("collects non-empty text nodes and skips SKIP tags", () => {
    const root = new FEl("div");
    root.append(new FText("a"), new FText(""), new FEl("script"), new FEl("span"));
    (root.childNodes[2] as FEl).append(new FText("hidden"));
    (root.childNodes[3] as FEl).append(new FText("b"));
    const nodes = textNodes(root as unknown as Node);
    expect(nodes.map((n) => n.data)).toEqual(["a", "b"]);
  });

  it("recurses into nested elements", () => {
    const root = new FEl("div");
    const inner = new FEl("span");
    inner.append(new FText("deep"));
    root.append(inner);
    expect(textNodes(root as unknown as Node).map((n) => n.data)).toEqual(["deep"]);
  });
});

describe("collect", () => {
  it("finds matches inside a single text node", () => {
    const doc = new FakeDoc();
    doc.blocks = [blockWith("one two one")];
    const ranges = collect("one", doc as unknown as Document);
    expect(ranges).toHaveLength(2);
    expect((ranges[0]!.startContainer as unknown as FText).data).toBe("one two one");
    expect(ranges[0]!.startOffset).toBe(0);
    expect(ranges[0]!.endOffset).toBe(3);
  });

  it("finds matches that span sibling text nodes", () => {
    const doc = new FakeDoc();
    doc.blocks = [blockWith("hel", ["b", "lo"], " world")];
    const ranges = collect("hello", doc as unknown as Document);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]!.startOffset).toBe(0);
    expect(ranges[0]!.endOffset).toBe(2);
  });

  it("returns nothing when no block has text", () => {
    const doc = new FakeDoc();
    doc.blocks = [blockWith()];
    expect(collect("x", doc as unknown as Document)).toEqual([]);
  });
});

describe("createMetreFind open/close", () => {
  it("open returns false when not in metre mode", () => {
    const { doc, api } = setup();
    doc.documentElement.setAttribute("data-laolao-mode", "calm");
    expect(api.open()).toBe(false);
    expect(barOf(doc)).toBeUndefined();
  });

  it("prefills from a short selected text", () => {
    const selection = { toString: () => "  pick me  " };
    const { doc, api } = setup({ getSelection: () => selection });
    doc.thread = new FEl("div");
    expect(api.open()).toBe(true);
    expect(inputOf(doc)?.value).toBe("pick me");
  });

  it("does not prefill an over-long selection", () => {
    const selection = { toString: () => "x".repeat(201) };
    const { doc, api } = setup({ getSelection: () => selection });
    expect(api.open()).toBe(true);
    expect(inputOf(doc)?.value).toBe("");
  });

  it("does not prefill a selection containing a newline", () => {
    const selection = { toString: () => "two\nlines" };
    const { doc, api } = setup({ getSelection: () => selection });
    expect(api.open()).toBe(true);
    expect(inputOf(doc)?.value).toBe("");
  });

  it("close returns focus to the element that was active", () => {
    const { doc, api } = setup();
    const opener = new FEl("button");
    doc.activeElement = opener;
    api.open();
    expect(api.close()).toBe(true);
    expect(opener.focus).toHaveBeenCalledTimes(1);
    expect(api.close()).toBe(false);
  });

  it("does not refocus a disconnected element", () => {
    const { doc, api } = setup();
    const opener = new FEl("button");
    doc.activeElement = opener;
    api.open();
    opener.isConnected = false;
    api.close();
    expect(opener.focus).not.toHaveBeenCalled();
  });
});
describe("step", () => {
  it("wraps forward and backward", () => {
    const { doc, api } = setup();
    doc.blocks = [blockWith("one one one")];
    api.open();
    typeQuery(doc, "one");
    expect(api.state().current).toBe(0);
    expect(api.step(1)).toBe(true);
    expect(api.state().current).toBe(1);
    api.step(1);
    expect(api.state().current).toBe(2);
    api.step(1);
    expect(api.state().current).toBe(0);
    api.step(-1);
    expect(api.state().current).toBe(2);
  });

  it("recomputes when the old ranges are disconnected", () => {
    const { doc, api } = setup();
    doc.blocks = [blockWith("one one")];
    api.open();
    typeQuery(doc, "one");
    for (const r of doc.blocks[0]!.childNodes as FText[]) {
      r.isConnected = false;
    }
    doc.blocks = [blockWith("one one one")];
    expect(api.step(1)).toBe(true);
    expect(api.state().total).toBe(3);
  });

  it("returns false with no matches", () => {
    const { doc, api } = setup();
    doc.blocks = [blockWith("nothing")];
    api.open();
    typeQuery(doc, "zzz");
    expect(api.step(1)).toBe(false);
  });
});

describe("paint", () => {
  it("writes n/m label and updates registry", () => {
    const set = vi.fn();
    const del = vi.fn();
    const makeHighlight = vi.fn((...r: unknown[]) => ({ r }));
    const { doc, api } = setup({
      highlights: () => ({ set, delete: del }),
      makeHighlight,
    });
    doc.blocks = [blockWith("one one")];
    api.open();
    typeQuery(doc, "one");
    expect(countOf(doc)?.textContent).toBe("1/2");
    expect(barOf(doc)?.dataset.state).toBe("hit");
    expect(set).toHaveBeenCalledWith(HL, expect.anything());
    expect(set).toHaveBeenCalledWith(HL_CUR, expect.anything());
  });

  it("shows 无匹配 and aria-invalid when nothing hits", () => {
    const { doc, api } = setup({ highlights: () => ({ set: vi.fn(), delete: vi.fn() }) });
    doc.blocks = [blockWith("nothing")];
    api.open();
    api.state();
    const input = inputOf(doc);
    input!.value = "zzz";
    (input!.listeners.input![0] as (e: any) => void)({});
    expect(countOf(doc)?.textContent).toBe("无匹配");
    expect(inputOf(doc)?.getAttribute("aria-invalid")).toBe("true");
    expect(btnOf(doc, "prev")?.disabled).toBe(true);
    expect(btnOf(doc, "next")?.disabled).toBe(true);
  });

  it("falls back to a selection when no Highlight API exists", () => {
    const addRange = vi.fn();
    const removeAllRanges = vi.fn();
    const { doc, api } = setup({
      highlights: () => null,
      getSelection: () => ({ addRange, removeAllRanges }),
    });
    doc.blocks = [blockWith("one one")];
    api.open();
    typeQuery(doc, "one");
    expect(removeAllRanges).toHaveBeenCalled();
    expect(addRange).toHaveBeenCalledTimes(1);
  });

  it("maintains CSS Highlights without touching the document selection", () => {
    const marks = new Map<string, unknown>();
    const getSelection = vi.fn(() => null);
    const { doc, api } = setup({
      highlights: () => marks,
      makeHighlight: (...ranges: Range[]) => ranges,
      getSelection,
    });
    doc.blocks = [blockWith("one one")];
    api.open();
    getSelection.mockClear();
    typeQuery(doc, "one");
    expect(marks.get(HL)).toHaveLength(1);
    expect(marks.get(HL_CUR)).toHaveLength(1);
    typeQuery(doc, "none");
    expect(marks.size).toBe(0);
    expect(getSelection).not.toHaveBeenCalled();
  });

  it("leaves multi-range selections alone and tolerates an unavailable selection", () => {
    const removeRange = vi.fn();
    const selection = { rangeCount: 2, addRange: vi.fn(), removeAllRanges: vi.fn(), removeRange };
    const getSelection = vi.fn(() => selection);
    const { doc, api } = setup({ highlights: () => null, getSelection });
    doc.blocks = [blockWith("one")];
    api.open();
    typeQuery(doc, "one");
    typeQuery(doc, "");
    expect(removeRange).not.toHaveBeenCalled();
    expect(selection.removeAllRanges).toHaveBeenCalledTimes(1);
    typeQuery(doc, "one");
    getSelection.mockImplementationOnce(() => {
      throw new Error("selection unavailable");
    });
    typeQuery(doc, "missing");
    expect(api.state().label).toBe("无匹配");
  });

  it("adds a + suffix when the match count reaches MAX", () => {
    const { doc, api } = setup({ highlights: () => ({ set: vi.fn(), delete: vi.fn() }) });
    doc.blocks = [blockWith("a".repeat(MAX + 5))];
    api.open();
    typeQuery(doc, "a");
    expect(countOf(doc)?.textContent).toBe(`1/${MAX}+`);
  });
});
describe("onKey", () => {
  function keydownOf(winListeners: Record<string, ((e: any) => void)[]>) {
    return winListeners.keydown![0] as (e: any) => void;
  }

  it("captures Ctrl+F and opens the bar", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    const e = key({ key: "f" });
    keydownOf(winListeners)(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(barOf(doc)?.hidden).toBe(false);
  });

  it("opens on Cmd+F too", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    keydownOf(winListeners)(key({ metaKey: true, ctrlKey: false }));
    expect(barOf(doc)?.hidden).toBe(false);
  });

  it("ignores Shift or Alt modifiers", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    keydownOf(winListeners)(key({ shiftKey: true }));
    keydownOf(winListeners)(key({ altKey: true }));
    expect(barOf(doc)).toBeUndefined();
  });

  it("ignores the shortcut inside the editor", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    const editor = new FEl("div");
    editor.className = "monaco-editor";
    keydownOf(winListeners)(key({ target: editor }));
    expect(barOf(doc)).toBeUndefined();
  });

  it("does nothing outside metre mode", () => {
    const { doc, winListeners, api } = setup();
    doc.documentElement.setAttribute("data-laolao-mode", "calm");
    doc.thread = new FEl("div");
    api.attach();
    keydownOf(winListeners)(key());
    expect(barOf(doc)).toBeUndefined();
  });

  it("closes on Escape only when focus is inside the bar", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    api.open();
    const input = inputOf(doc)!;
    const e = key({ key: "Escape", code: "Escape", target: input });
    keydownOf(winListeners)(e);
    expect(barOf(doc)?.hidden).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();

    api.open();
    const outside = new FEl("div");
    keydownOf(winListeners)(key({ key: "Escape", code: "Escape", target: outside }));
    expect(barOf(doc)?.hidden).toBe(false);
  });

  it("skips while composing", () => {
    const { doc, winListeners, api } = setup();
    doc.thread = new FEl("div");
    api.attach();
    keydownOf(winListeners)(key({ isComposing: true }));
    keydownOf(winListeners)(key({ keyCode: 229 }));
    expect(barOf(doc)).toBeUndefined();
  });
});

describe("state / refresh / attach / detach", () => {
  it("reports state", () => {
    const { doc, api } = setup();
    doc.blocks = [blockWith("one one")];
    expect(api.state()).toEqual({ open: false, query: "", total: 0, current: -1, label: null });
    api.open();
    const s = api.state();
    expect(s.open).toBe(true);
    expect(s.total).toBe(0);
  });

  it("refresh only reruns when the bar is open", () => {
    const { doc, api } = setup();
    doc.blocks = [blockWith("one")];
    api.refresh();
    expect(api.state().total).toBe(0);
    api.open();
    typeQuery(doc, "one");
    api.refresh();
    expect(api.state().total).toBe(1);
  });

  it("attach adds five listeners and detach removes them", () => {
    const { winListeners, api } = setup();
    api.attach();
    expect(winListeners.keydown).toHaveLength(1);
    expect(winListeners["pinkie:run-view"]).toHaveLength(1);
    expect(winListeners["pinkie:session-selected"]).toHaveLength(1);
    expect(winListeners["laolao:modechange"]).toHaveLength(1);
    expect(winListeners.resize).toHaveLength(1);
    api.detach();
    for (const list of Object.values(winListeners)) {
      expect(list).toHaveLength(0);
    }
  });

  it("refresh is scheduled through injected raf", () => {
    const { doc, raf, winListeners, api } = setup();
    doc.blocks = [blockWith("one")];
    api.attach();
    api.open();
    typeQuery(doc, "one");
    (winListeners["pinkie:run-view"]![0] as (e: any) => void)({});
    expect(raf).toHaveBeenCalledTimes(1);
    const cb = raf.mock.calls[0]![0] as () => void;
    cb();
    expect(api.state().total).toBe(1);
  });
});

describe("stylesheet", () => {
  const cssPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../styles/metre-find.css",
  );
  const css = readFileSync(cssPath, "utf8");

  it("contains no !important", () => {
    expect(css).not.toContain("!important");
  });

  it('scopes every rule to html[data-laolao-mode="metre"]', () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim());
    const ruleSelectors = selectors.flatMap((s) =>
      s
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part && !part.startsWith("/*")),
    );
    expect(ruleSelectors.length).toBeGreaterThan(0);
    for (const sel of ruleSelectors) {
      expect(sel.startsWith('html[data-laolao-mode="metre"]')).toBe(true);
    }
  });
});
