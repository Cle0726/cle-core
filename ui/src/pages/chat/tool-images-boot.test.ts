/* @vitest-environment jsdom */

// K6 tool-images boot: native replacement for laolao-tool-images.js.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installToolImages,
  startToolImages,
  type ToolImagesBoot,
  type ToolImagesTarget,
} from "./tool-images-boot.ts";

// The injection's bridge name, published natively for cle-stage.
const LEGACY = "__pinkieToolImages";

type Call = { method: string; params: Record<string, unknown> };

let boot: ToolImagesBoot | null = null;
let calls: Call[] = [];
let reply: unknown = { calls: {} };
let timers: Array<{ fn: () => void; ms: number }> = [];
let opened: Array<[string, string | undefined]> = [];
let traceEvents: unknown[] = [];
let events: EventTarget;

const img = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  url: `/pinkie-tool-image/session-id/${encodeURIComponent(name)}?key=k`,
  ...extra,
});

function gwRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
  calls.push({ method, params });
  return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
}

function makeTarget(extra: Record<string, unknown> = {}): ToolImagesTarget {
  events = new EventTarget();
  events.addEventListener("pinkie:tool-trace", (event) =>
    traceEvents.push((event as CustomEvent).detail),
  );
  return {
    document,
    location: { search: "?session=s1" },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    setTimeout: ((fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    }) as ToolImagesTarget["setTimeout"],
    clearTimeout: () => {},
    Pinkie: {},
    __laolaoSidebar: { gwRequest },
    __laolaoImageViewer: { open: (src: string, alt?: string) => opened.push([src, alt]) },
    ...extra,
  };
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

function row(id: string, callId: string): string {
  return `<div data-message-id="tool:assistant:${callId}:0" id="${id}"><button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">看了</span></button></div>`;
}

const strip = (selector: string) =>
  document.querySelector<HTMLElement>(`${selector} .pinkie-tool-thumbs`);

beforeEach(() => {
  document.body.innerHTML = row("r1", "c1") + row("r2", "c2");
  calls = [];
  reply = { calls: {} };
  timers = [];
  opened = [];
  traceEvents = [];
});

afterEach(() => {
  boot?.dispose();
  boot = null;
});

describe("installToolImages timing", () => {
  const setReadyState = (state: DocumentReadyState) =>
    Object.defineProperty(document, "readyState", { value: state, configurable: true });
  const owned = (target: ToolImagesTarget) =>
    Object.hasOwn(target.Pinkie as Record<string, unknown>, "toolImages");

  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).readyState;
  });

  it("decides at once when the document is complete", () => {
    setReadyState("complete");
    const target = makeTarget();
    installToolImages(target);
    expect(owned(target)).toBe(true);
    expect((target as unknown as Record<string, unknown>)[LEGACY]).toBe(
      (target.Pinkie as Record<string, unknown>).toolImages,
    );
  });

  it("waits through interactive so a deferred legacy injection still wins", () => {
    setReadyState("interactive");
    const target = makeTarget();
    installToolImages(target);
    expect(owned(target)).toBe(false);
    // The deferred injection runs before DOMContentLoaded and claims its name.
    const legacy = { refresh() {} };
    (target as unknown as Record<string, unknown>)[LEGACY] = legacy;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(owned(target)).toBe(false);
    expect((target as unknown as Record<string, unknown>)[LEGACY]).toBe(legacy);
  });

  it("starts at DOMContentLoaded from interactive when no injection claimed it", () => {
    setReadyState("interactive");
    const target = makeTarget();
    installToolImages(target);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(owned(target)).toBe(true);
  });

  it("falls back to load when evaluated after DOMContentLoaded, and decides only once", () => {
    setReadyState("interactive");
    const target = makeTarget();
    let starts = 0;
    const pinkie = target.Pinkie as Record<string, unknown>;
    target.Pinkie = new Proxy(pinkie, {
      defineProperty(obj, key, desc) {
        if (key === "toolImages") {
          starts += 1;
        }
        return Reflect.defineProperty(obj, key, desc);
      },
    });
    installToolImages(target);
    expect(owned(target)).toBe(false);
    target.dispatchEvent!(new Event("load"));
    expect(owned(target)).toBe(true);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    target.dispatchEvent!(new Event("load"));
    expect(starts).toBe(1);
  });
});

describe("tool-images boot", () => {
  it("stays inert when the legacy injection already owns the strip", () => {
    const target = makeTarget({ __pinkieToolImages: { refresh() {} } });
    expect(startToolImages(target)).toBeNull();
    expect(Object.hasOwn(target.Pinkie as object, "toolImages")).toBe(false);
    expect(timers).toEqual([]);
  });

  it("publishes the same bridge on Pinkie.toolImages and __pinkieToolImages and ignores late writes", () => {
    const target = makeTarget();
    boot = startToolImages(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    const loose = target as unknown as Record<string, unknown>;
    expect(pinkie.toolImages).toBe(boot!.bridge);
    expect(loose[LEGACY]).toBe(boot!.bridge);
    pinkie.toolImages = { refresh() {} };
    loose[LEGACY] = { refresh() {} };
    expect(pinkie.toolImages).toBe(boot!.bridge);
    expect(loose[LEGACY]).toBe(boot!.bridge);
    expect(startToolImages(target)).toBeNull();
  });

  it("serves the active session's traces through __pinkieToolImages (cle-stage reads it)", async () => {
    reply = { calls: { c1: { name: "看了", images: [img("a.png")] } } };
    const target = makeTarget();
    boot = startToolImages(target);
    await boot!.bridge.refresh();
    const legacy = (target as unknown as Record<string, unknown>)[LEGACY] as {
      traces: Record<string, { images?: unknown[] }>;
    };
    expect(legacy.traces.c1?.images).toHaveLength(1);
    expect(legacy.traces).toBe(boot!.bridge.traces);
  });

  it("reads the active session's trace and paints at most four thumbnails, +N and the first name", async () => {
    reply = {
      calls: {
        c1: { images: [img("一.png"), img("二.png"), img("三.png"), img("四.png"), img("五.png")] },
        c2: { images: [img("旧.png", { exists: false })] },
      },
    };
    boot = startToolImages(makeTarget());
    expect(timers.map((t) => t.ms)).toEqual([800]);
    timers[0].fn();
    await flush();
    expect(calls).toEqual([{ method: "pinkie.toolTrace.list", params: { sessionKey: "s1" } }]);
    const first = strip("#r1")!;
    expect(first.querySelectorAll(".pinkie-tool-thumb img")).toHaveLength(4);
    expect(first.querySelector(".pinkie-tool-thumbs__more")?.textContent).toBe("+1");
    expect(first.querySelector(".pinkie-tool-thumbs__name")?.textContent).toBe("一.png");
    const thumb = first.querySelector<HTMLElement>(".pinkie-tool-thumb")!;
    expect(thumb.getAttribute("role")).toBe("button");
    expect(thumb.tabIndex).toBe(0);
    expect(thumb.title).toBe("看大图：一.png");
    const gone = strip("#r2")!.querySelector<HTMLElement>(".pinkie-tool-thumb")!;
    expect(gone.classList.contains("is-gone")).toBe(true);
    expect(gone.textContent).toBe("图片已不在");
    expect(gone.querySelector("img")).toBeNull();
  });

  it("repaints only when the strip key changes and removes an emptied strip", async () => {
    reply = { calls: { c1: { images: [img("一.png")] } } };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    const before = strip("#r1")!.querySelector(".pinkie-tool-thumb");
    await boot!.bridge.refresh();
    expect(strip("#r1")!.querySelector(".pinkie-tool-thumb")).toBe(before);
    reply = { calls: {} };
    await boot!.bridge.refresh();
    expect(strip("#r1")).toBeNull();
  });

  it("puts every image of the group on the folded .cle-run line", async () => {
    document.body.innerHTML = `<div class="pinkie-process"><div id="head"><button class="cle-run">看了 2 张图片</button>${row("r1", "c1")}</div><div data-cle-member>${row("r2", "c2")}</div><div>${row("r3", "c3")}</div></div>`;
    reply = {
      calls: {
        c1: { images: [img("一.png")] },
        c2: { images: [img("二.png")] },
        c3: { images: [img("外.png")] },
      },
    };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    const folded = document.querySelector(".cle-run > .pinkie-tool-thumbs")!;
    expect([...folded.querySelectorAll("img")].map((n) => n.alt)).toEqual(["一.png", "二.png"]);
  });

  it("leaves idle and text-only chats alone and scopes late mounts to the new rows", async () => {
    const polls: number[] = [];
    const seen: string[] = [];
    let notify: ((nodes: Element[], records: MutationRecord[]) => void) | undefined;
    let disconnected = 0;
    const domWatch = {
      poll: (_fn: () => void, ms: number) => {
        polls.push(ms);
      },
      watch: (selector: unknown, handler: typeof notify, options: unknown) => {
        expect(selector).toBeNull();
        expect(options).toEqual({ attributes: false, characterData: false });
        notify = handler;
        return {
          disconnect: () => {
            disconnected++;
          },
        };
      },
    };
    boot = startToolImages(
      makeTarget({
        Pinkie: { domWatch },
        __pinkieToolKind: {
          rowCallId: (element: Element) => {
            const id = element.parentElement!.id;
            seen.push(id);
            return id.replace("r", "c");
          },
        },
      }),
    );
    expect(polls).toEqual([1000]);
    reply = { calls: { c1: { created: true } } };
    await boot!.bridge.refresh();
    expect(seen).toEqual([]);
    expect(notify).toBeUndefined();
    reply = { calls: { c3: { images: [img("later.png")] } } };
    await boot!.bridge.refresh();
    expect(seen).toEqual(["r1", "r2"]);
    seen.length = 0;
    await boot!.bridge.refresh();
    const added = (node: Node) =>
      notify!([], [{ addedNodes: [node], removedNodes: [] } as unknown as MutationRecord]);
    added(document.createTextNode("text"));
    expect(seen).toEqual([]);
    const box = document.createElement("div");
    box.className = "pinkie-process";
    box.innerHTML =
      '<div class="chat-group tool"><button class="cle-run"></button>' + row("r3", "c3") + "</div>";
    document.body.append(box);
    added(box);
    expect(seen).toEqual(["r3"]);
    expect(strip("#r3")!.querySelector("img")!.getAttribute("src")).toBe(
      img("later.png").url + "&preview=1",
    );
    expect(strip(".cle-run")).not.toBeNull();
    added(strip("#r3")!);
    expect(seen).toEqual(["r3"]);
    const member = document.createElement("div");
    member.className = "chat-group tool";
    member.setAttribute("data-cle-member", "");
    member.innerHTML = row("r4", "c4");
    box.append(member);
    added(member);
    expect(seen).toEqual(["r3", "r4"]);
    reply = { calls: { c3: { images: [img("later.png")] }, c4: { images: [img("more.png")] } } };
    await boot!.bridge.refresh();
    expect(strip(".cle-run")!.querySelectorAll("img")).toHaveLength(2);
    member.remove();
    notify!(
      [],
      [
        {
          addedNodes: [],
          removedNodes: [member],
          previousSibling: box.firstElementChild,
        } as unknown as MutationRecord,
      ],
    );
    expect(strip(".cle-run")!.querySelectorAll("img")).toHaveLength(1);
    reply = { calls: {} };
    await boot!.bridge.refresh();
    expect(disconnected).toBe(1);
    expect(strip(".cle-run")).toBeNull();
  });

  it("broadcasts pinkie:tool-trace once per changed trace", async () => {
    reply = { calls: { c1: { created: true, name: "a.md" } } };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    await boot!.bridge.refresh();
    expect(traceEvents).toEqual([
      { callId: "c1", trace: { created: true, name: "a.md" }, sessionKey: "s1" },
    ]);
    reply = { calls: { c1: { created: false, name: "a.md" } } };
    await boot!.bridge.refresh();
    expect(traceEvents).toHaveLength(2);
  });

  it("does not lend this session's images to a split pane on another session", async () => {
    document.body.innerHTML = `${row("r1", "c1")}<openclaw-chat-pane id="other">${row("r9", "c1")}</openclaw-chat-pane>`;
    (document.getElementById("other") as unknown as { state: unknown }).state = {
      sessionKey: "s2",
    };
    reply = { calls: { c1: { images: [img("一.png")] } } };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    expect(strip("#r1")).not.toBeNull();
    expect(strip("#r9")).toBeNull();
  });

  it("does not paint an unbound split pane or accept untrusted image URLs", async () => {
    document.body.innerHTML = `${row("r1", "c1")}<openclaw-chat-pane id="pending">${row("r9", "c1")}</openclaw-chat-pane>`;
    reply = {
      calls: {
        c1: {
          images: [
            img("合成.png"),
            img("wrong", { url: "/unexpected-resource?key=k" }),
            img("external", { url: "https://invalid.test/pinkie-tool-image/session-id/x?key=k" }),
            img("no-key", { url: "/pinkie-tool-image/session-id/x" }),
          ],
        },
      },
    };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    expect(strip("#r1")?.querySelectorAll("img")).toHaveLength(1);
    expect(strip("#r9")).toBeNull();
  });

  it("rejects old thumbnail activation immediately after a routed session changes", async () => {
    const target = makeTarget();
    reply = { calls: { c1: { images: [img("旧.png")] } } };
    boot = startToolImages(target);
    await boot!.bridge.refresh();
    const thumb = strip("#r1")!.querySelector("img")!;
    target.location!.search = "?session=s2";
    expect(boot!.bridge.traces).toEqual({});
    const click = new MouseEvent("click", { button: 0, cancelable: true });
    Object.defineProperty(click, "target", { value: thumb });
    events.dispatchEvent(click);
    expect(opened).toEqual([]);
    expect(document.querySelector(".pinkie-tool-thumbs")).toBeNull();
  });

  it("ignores a late list result after A to B to A session selection", async () => {
    let finish!: (value: unknown) => void;
    const target = makeTarget({
      __laolaoSidebar: {
        gwRequest: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
    });
    boot = startToolImages(target);
    const pending = boot!.bridge.refresh();
    target.location!.search = "?session=s2";
    events.dispatchEvent(new Event("pinkie:session-selected"));
    target.location!.search = "?session=s1";
    events.dispatchEvent(new Event("pinkie:session-selected"));
    finish({ calls: { c1: { images: [img("迟到.png")] } } });
    await pending;
    expect(strip("#r1")).toBeNull();
    expect(traceEvents).toEqual([]);
  });

  it("opens a thumbnail in the image viewer before the row handles the click", async () => {
    reply = {
      calls: {
        c1: { images: [img("一.png")] },
        c2: { images: [img("旧.png", { exists: false })] },
      },
    };
    const target = makeTarget();
    boot = startToolImages(target);
    await boot!.bridge.refresh();
    let rowClicks = 0;
    events.addEventListener("click", () => (rowClicks += 1));
    const thumb = strip("#r1")!.querySelector(".pinkie-tool-thumb img")!;
    const click = new MouseEvent("click", { button: 0, cancelable: true });
    Object.defineProperty(click, "target", { value: thumb });
    events.dispatchEvent(click);
    expect(opened).toEqual([["/pinkie-tool-image/session-id/%E4%B8%80.png?key=k", "一.png"]]);
    expect(click.defaultPrevented).toBe(true);
    expect(rowClicks).toBe(0);

    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    Object.defineProperty(enter, "target", { value: thumb.parentElement });
    events.dispatchEvent(enter);
    expect(opened).toHaveLength(2);

    const gone = new MouseEvent("click", { button: 0, cancelable: true });
    Object.defineProperty(gone, "target", {
      value: strip("#r2")!.querySelector(".pinkie-tool-thumb"),
    });
    events.dispatchEvent(gone);
    expect(opened).toHaveLength(2);
    expect(rowClicks).toBe(1);
  });

  it("turns a thumbnail grey when the image fails to load", async () => {
    reply = { calls: { c1: { images: [img("一.png")] } } };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    const cell = strip("#r1")!.querySelector<HTMLElement>(".pinkie-tool-thumb")!;
    cell.querySelector("img")!.dispatchEvent(new Event("error"));
    expect(cell.classList.contains("is-gone")).toBe(true);
    expect(cell.getAttribute("role")).toBeNull();
    expect(cell.dataset.src).toBeUndefined();
    expect(cell.textContent).toBe("图片已不在");
  });

  it("refreshes on the injection's gateway events with its debounce delays", () => {
    boot = startToolImages(makeTarget());
    timers = [];
    const send = (event: string, payload: unknown) =>
      events.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail: { event, payload } }));
    send("agent", { sessionKey: "s1", stream: "tool", data: { phase: "start", name: "write" } });
    send("agent", { sessionKey: "s1", stream: "tool", data: { phase: "result" } });
    send("session.tool", { stream: "lifecycle", data: { phase: "end" } });
    send("agent", { sessionKey: "s2", stream: "tool", data: { phase: "result" } });
    send("chat", { sessionKey: "s1", stream: "tool", data: { phase: "result" } });
    expect(timers.map((t) => t.ms)).toEqual([250, 400, 600]);
  });

  it("clears strips on session-selected and reloads shortly after", async () => {
    reply = { calls: { c1: { images: [img("一.png")] } } };
    boot = startToolImages(makeTarget());
    await boot!.bridge.refresh();
    timers = [];
    events.dispatchEvent(new Event("pinkie:session-selected"));
    expect(document.querySelector(".pinkie-tool-thumbs")).toBeNull();
    expect(boot!.bridge.traces).toEqual({});
    expect(timers.map((t) => t.ms)).toEqual([300]);
  });

  it("shows nothing and throws nothing when the gateway has no tool trace method", async () => {
    reply = new Error("unknown method");
    boot = startToolImages(makeTarget());
    await expect(boot!.bridge.refresh()).resolves.toBeUndefined();
    expect(document.querySelector(".pinkie-tool-thumbs")).toBeNull();
  });
});
