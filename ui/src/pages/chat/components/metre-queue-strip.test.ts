/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatQueueItem } from "../../../lib/chat/chat-types.ts";
import {
  clipMetreQueueText,
  metreQueueTag,
  metreQueueText,
  metreQueueView,
  moveMetreQueueItem,
  type MetreQueueHandlers,
  type MetreQueueStrip,
} from "./metre-queue-strip.ts";

const item = (id: string, text: string, extra: Partial<ChatQueueItem> = {}): ChatQueueItem => ({
  id,
  text,
  createdAt: 1,
  ...extra,
});

let container: HTMLElement;
const here = dirname(fileURLToPath(import.meta.url));

afterEach(() => {
  container?.remove();
});

async function mount(
  items: ChatQueueItem[],
  handlers: MetreQueueHandlers | null,
  sessionKey = "agent:main:main",
): Promise<MetreQueueStrip> {
  container = document.createElement("div");
  container.className = "chat-queue";
  document.body.append(container);
  render(
    html`<laolao-metre-queue
      .items=${items}
      .sessionKey=${sessionKey}
      .handlers=${handlers}
    ></laolao-metre-queue>`,
    container,
  );
  const strip = container.querySelector("laolao-metre-queue")!;
  await strip.updateComplete;
  return strip;
}

const q = <T extends Element = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector(selector) as T;
const click = async (strip: MetreQueueStrip, selector: string) => {
  q<HTMLButtonElement>(strip, selector).click();
  await strip.updateComplete;
};

describe("metre queue helpers (ported from laolao-metre-queue.js)", () => {
  it("flattens whitespace and falls back to （附件）/（空）", () => {
    expect(metreQueueText({ text: "  第一行\n\n 第二行  " })).toBe("第一行 第二行");
    expect(metreQueueText({ text: "  ", attachments: [{} as never] })).toBe("（附件）");
    expect(metreQueueText({ text: "" })).toBe("（空）");
  });

  it("labels steered / unconfirmed / failed and nothing else", () => {
    expect(metreQueueTag({ kind: "steered", sendState: "failed" })).toBe("确认追加中");
    expect(metreQueueTag({ sendState: "unconfirmed" })).toBe("送达待确认");
    expect(metreQueueTag({ sendState: "failed" })).toBe("发送失败");
    expect(metreQueueTag({ sendState: "waiting-model" })).toBe("");
    expect(metreQueueTag({})).toBe("");
  });

  it("clips by code point with an ellipsis", () => {
    expect(clipMetreQueueText("😀".repeat(31), 30)).toBe(`${"😀".repeat(30)}…`);
    expect(clipMetreQueueText("短", 30)).toBe("短");
  });

  it("swaps neighbours in the visible order and skips the sending item", () => {
    const queue = [item("a", "A"), item("s", "S", { sendState: "sending" }), item("b", "B")];
    expect(moveMetreQueueItem(queue, "b", "up")?.map((x) => x.id)).toEqual(["b", "s", "a"]);
    expect(moveMetreQueueItem(queue, "a", "down")?.map((x) => x.id)).toEqual(["b", "s", "a"]);
    expect(moveMetreQueueItem(queue, "a", "up")).toBeNull();
    expect(moveMetreQueueItem(queue, "b", "down")).toBeNull();
    expect(moveMetreQueueItem(queue, "missing", "up")).toBeNull();
    expect(queue.map((x) => x.id)).toEqual(["a", "s", "b"]);
  });

  it("builds the collapsed and expanded views", () => {
    const items = [item("a", "x".repeat(40)), item("b", "B", { kind: "steered" })];
    expect(metreQueueView([], false, true)).toBeNull();
    expect(metreQueueView(items, false, true)).toEqual({
      label: "待发送 2",
      expanded: false,
      peek: `${"x".repeat(30)}…`,
      rows: [],
    });
    const open = metreQueueView(items, true, true)!;
    expect(open.peek).toBe("");
    expect(open.rows.map((r) => [r.canUp, r.canDown, r.canSteer, r.tag])).toEqual([
      [false, true, true, ""],
      [true, false, false, "确认追加中"],
    ]);
    expect(metreQueueView(items, true, false)!.rows[0].canSteer).toBe(false);
  });
});

describe("<laolao-metre-queue>", () => {
  const handlers = () => ({
    onRemove: vi.fn(),
    onSteer: vi.fn(),
    onEdit: vi.fn(),
    onMove: vi.fn(),
  });

  it("renders nothing for an empty queue", async () => {
    const strip = await mount([], handlers());
    expect(strip.querySelector(".metre-queue")).toBeNull();
  });

  it("collapsed: one bar with count, peek, 展开 and 全部清掉", async () => {
    const strip = await mount([item("a", "帮我整理这周的周报"), item("b", "B")], handlers());
    const box = q(strip, ".metre-queue");
    expect(box.getAttribute("role")).toBe("region");
    expect(box.getAttribute("aria-label")).toBe("待发送");
    expect(box.dataset.open).toBe("false");
    expect(q(strip, ".metre-queue__count").textContent).toBe("待发送 2");
    expect(q(strip, ".metre-queue__sep").textContent).toBe("·");
    expect(q(strip, ".metre-queue__peek").textContent).toBe("帮我整理这周的周报");
    const toggle = q(strip, ".metre-queue__btn--toggle");
    expect(toggle.textContent?.trim()).toBe("展开");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(q(strip, ".metre-queue__btn--clear").getAttribute("aria-label")).toBe("全部清掉");
    expect(strip.querySelector(".metre-queue__list")).toBeNull();
  });

  it("expanded: one row per item with up/down/edit/steer/remove", async () => {
    const strip = await mount(
      [
        item("a", "A"),
        item("b", "B", { sendState: "failed" }),
        item("c", "C", { kind: "steered" }),
      ],
      handlers(),
    );
    await click(strip, ".metre-queue__btn--toggle");
    expect(strip.expanded).toBe(true);
    const toggle = q(strip, ".metre-queue__btn--toggle");
    expect(toggle.textContent?.trim()).toBe("收起");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(strip.querySelector(".metre-queue__sep")).toBeNull();
    const rows = [...strip.querySelectorAll<HTMLElement>(".metre-queue__row")];
    expect(rows.map((r) => r.dataset.id)).toEqual(["a", "b", "c"]);
    expect(rows[1].dataset.state).toBe("failed");
    expect(q(rows[1], ".metre-queue__tag").textContent).toBe("发送失败");
    expect(q(rows[2], ".metre-queue__tag").textContent).toBe("确认追加中");
    const labels = [...rows[0].querySelectorAll("button")].map((b) => [
      b.getAttribute("aria-label"),
      b.textContent?.trim(),
    ]);
    expect(labels).toEqual([
      ["上移", "↑"],
      ["下移", "↓"],
      ["编辑（放回输入框）", "编辑"],
      ["现在插话发出去", "插话"],
      ["删除", "×"],
    ]);
    expect(q<HTMLButtonElement>(rows[0], ".metre-queue__btn--up").disabled).toBe(true);
    expect(q<HTMLButtonElement>(rows[2], ".metre-queue__btn--down").disabled).toBe(true);
    expect(q<HTMLButtonElement>(rows[2], ".metre-queue__btn--steer").disabled).toBe(true);
  });

  it("routes each button to the native queue callbacks", async () => {
    const h = handlers();
    const strip = await mount([item("a", "A"), item("b", "B")], h);
    await click(strip, ".metre-queue__btn--toggle");
    await click(strip, '.metre-queue__row[data-id="b"] .metre-queue__btn--up');
    expect(h.onMove).toHaveBeenCalledWith("b", "up");
    await click(strip, '.metre-queue__row[data-id="a"] .metre-queue__btn--down');
    expect(h.onMove).toHaveBeenCalledWith("a", "down");
    await click(strip, '.metre-queue__row[data-id="a"] .metre-queue__btn--steer');
    expect(h.onSteer).toHaveBeenCalledWith("a");
    await click(strip, '.metre-queue__row[data-id="b"] .metre-queue__btn--edit');
    expect(h.onEdit).toHaveBeenCalledWith("b");
    await click(strip, '.metre-queue__row[data-id="a"] .metre-queue__btn--remove');
    expect(h.onRemove).toHaveBeenCalledWith("a");
    h.onRemove.mockClear();
    await click(strip, ".metre-queue__btn--clear");
    expect(h.onRemove.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("disables 插话 when steering is not available", async () => {
    const strip = await mount([item("a", "A")], { onRemove: vi.fn() });
    await click(strip, ".metre-queue__btn--toggle");
    expect(q<HTMLButtonElement>(strip, ".metre-queue__btn--steer").disabled).toBe(true);
  });

  it("collapses again when the session changes", async () => {
    const strip = await mount([item("a", "A")], handlers());
    await click(strip, ".metre-queue__btn--toggle");
    expect(strip.expanded).toBe(true);
    strip.sessionKey = "agent:main:other";
    await strip.updateComplete;
    expect(strip.expanded).toBe(false);
    expect(q(strip, ".metre-queue").dataset.open).toBe("false");
  });

  it("does not measure while hidden outside Metre", async () => {
    const strip = await mount([item("a", "A")], handlers());
    const host = strip.parentElement!;
    host.style.removeProperty("--pk-mq-w");
    strip.style.display = "none";
    window.dispatchEvent(new Event("resize"));
    expect(host.style.getPropertyValue("--pk-mq-w")).toBe("");
  });

  it("measures the visible queue in Metre and clears its scoped cat offset on mode change", async () => {
    const pane = document.createElement("openclaw-chat-pane");
    const combo = document.createElement("div");
    combo.className = "agent-chat__composer-combobox";
    const textarea = document.createElement("textarea");
    combo.append(textarea);
    const strip = await mount([item("a", "A")], handlers());
    const host = strip.parentElement!;
    document.body.append(pane);
    pane.append(host, combo);
    const previous = document.documentElement.dataset.laolaoMode;
    const rect = vi
      .spyOn(combo, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(10, 120, 460, 80));
    vi.spyOn(textarea, "getBoundingClientRect").mockReturnValue(new DOMRect(26, 126, 425, 60));
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 56, 460, 64));
    try {
      document.documentElement.dataset.laolaoMode = "metre";
      window.dispatchEvent(new Event("laolao:modechange"));
      expect(rect).toHaveBeenCalled();
      expect(host.style.getPropertyValue("--pk-mq-w")).toBe("460px");
      expect(pane.style.getPropertyValue("--pk-mq-h")).toBe("64px");
      expect(document.documentElement.style.getPropertyValue("--pk-mq-h")).toBe("");
      document.documentElement.dataset.laolaoMode = "chat";
      window.dispatchEvent(new Event("laolao:modechange"));
      expect(pane.style.getPropertyValue("--pk-mq-h")).toBe("");
    } finally {
      if (previous === undefined) {
        delete document.documentElement.dataset.laolaoMode;
      } else {
        document.documentElement.dataset.laolaoMode = previous;
      }
      pane.remove();
    }
  });
});

describe("renderChatQueue mounts the Metre strip", () => {
  it("passes the visible queue and callbacks; steering only while a run can be aborted", async () => {
    const { renderChatQueue } = await import("./chat-composer.ts");
    container = document.createElement("div");
    document.body.append(container);
    const onQueueRemove = vi.fn();
    const onQueueSteer = vi.fn();
    const onQueueEdit = vi.fn();
    const onQueueMove = vi.fn();
    const queue = [item("a", "A"), item("s", "S", { sendState: "sending" })];
    const draw = (canAbort: boolean) =>
      render(
        renderChatQueue({
          queue,
          canAbort,
          onQueueRemove,
          onQueueSteer,
          onQueueEdit,
          onQueueMove,
          sessionKey: "agent:main:main",
        }),
        container,
      );
    draw(true);
    const strip = container.querySelector<MetreQueueStrip>(".chat-queue > laolao-metre-queue")!;
    expect(strip).not.toBeNull();
    expect(strip.items.map((x) => x.id)).toEqual(["a"]);
    expect(strip.sessionKey).toBe("agent:main:main");
    expect(strip.handlers?.onRemove).toBe(onQueueRemove);
    expect(strip.handlers?.onSteer).toBe(onQueueSteer);
    expect(strip.handlers?.onEdit).toBe(onQueueEdit);
    expect(strip.handlers?.onMove).toBe(onQueueMove);
    // The native list is still rendered (hidden by CSS in Metre only).
    expect(container.querySelectorAll(".chat-queue__item")).toHaveLength(1);
    draw(false);
    expect(strip.handlers?.onSteer).toBeUndefined();
  });
});

describe("metre-queue.css", () => {
  const css = readFileSync(resolve(here, "../../../styles/boot/895-metre-queue.css"), "utf8");
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("follows the K6 CSS rules", () => {
    expect(code).not.toMatch(/!important/);
    expect(code).not.toMatch(/light-dark\(/);
    expect(code).not.toMatch(/:host-context/);
    expect(code).not.toMatch(/data-pinkie-night/);
  });

  it("shows the strip only in Metre and keeps the native list in the DOM", () => {
    expect(code).toMatch(/^laolao-metre-queue \{\s*display: none;/m);
    expect(code).toMatch(
      /html\[data-laolao-mode="metre"\] laolao-metre-queue \{\s*display: block;/,
    );
    const list = code.match(/\.chat-queue__list \{([^}]*)\}/)?.[1] ?? "";
    expect(list).toMatch(/visibility: hidden/);
    expect(list).not.toMatch(/display:/);
  });

  it("only gives the native busy Metre queue button its own slot when no mode control is present", () => {
    const rules = Array.from(code.matchAll(/([^{}]+)\{([^{}]*)\}/g));
    const buttonRule = rules.find((rule) => /translate:\s*-40px 0/.test(rule[2]));
    const inputRule = rules.find((rule) => /max-inline-size:\s*calc\(100% - 44px\)/.test(rule[2]));
    expect(buttonRule?.[1]).toContain(".chat-send-btn:not(.chat-send-btn--stop)");
    expect(inputRule?.[1]).toMatch(
      /:has\(\s*button\.chat-send-btn:not\(\.chat-send-btn--stop\)\s*\)/,
    );
    expect(inputRule?.[1]).toContain(".agent-chat__composer-combobox");
    const selector = buttonRule?.[1]?.trim() ?? "";
    const pane = document.createElement("openclaw-chat-pane");
    const composer = document.createElement("div");
    composer.className = "agent-chat__input";
    const send = document.createElement("button");
    send.className = "chat-send-btn";
    const stop = document.createElement("button");
    stop.className = "chat-send-btn chat-send-btn--stop";
    composer.append(send, stop);
    pane.append(composer);
    document.body.append(pane);
    const originalMode = document.documentElement.getAttribute("data-laolao-mode");
    try {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      expect(send.matches(selector)).toBe(true);
      expect(stop.matches(selector)).toBe(false);
      pane.dataset.pinkieFollowupMode = "queue";
      expect(send.matches(selector)).toBe(false);
      delete pane.dataset.pinkieFollowupMode;
      stop.remove();
      expect(send.matches(selector)).toBe(false);
      composer.append(stop);
      document.documentElement.setAttribute("data-laolao-mode", "project");
      expect(send.matches(selector)).toBe(false);
    } finally {
      pane.remove();
      if (originalMode == null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });

  it("yields to the legacy .pk-mq strip while laolao-metre-queue.js still ships", () => {
    const rule = code.match(/([^{}]*:has\(> \.pk-mq\)[^{}]*)\{([^}]*)\}/);
    expect(rule?.[2]).toMatch(/display: none;/);
    const selector = (rule?.[1] ?? "").trim();
    expect(selector).toBe(
      'html[data-laolao-mode="metre"] .chat-queue:has(> .pk-mq) > laolao-metre-queue',
    );
    const queue = document.createElement("div");
    queue.className = "chat-queue";
    const native = document.createElement("laolao-metre-queue");
    queue.append(native);
    document.body.append(queue);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    try {
      expect(native.matches(selector)).toBe(false);
      const legacy = document.createElement("div");
      legacy.className = "pk-mq";
      queue.prepend(legacy);
      expect(native.matches(selector)).toBe(true);
    } finally {
      queue.remove();
      document.documentElement.removeAttribute("data-laolao-mode");
    }
  });

  it("lifts this pane's cat and passes pointer hits through its status wrapper only for a native strip", () => {
    const rules = Array.from(code.matchAll(/([^{}]+)\{([^{}]*)\}/g));
    const catRule = rules.find((rule) => rule[1].trim().endsWith(".pk-metre-perch"));
    const wrapperRule = rules.find((rule) =>
      rule[1].trim().endsWith("> .pinkie-run-native-container"),
    );
    const stripStackRule = rules.find((rule) => /z-index:\s*1;/.test(rule[2]));
    expect(catRule?.[2]).toMatch(/translate:\s*0 calc\(0px - var\(--pk-mq-h, 0px\) - 4px\)/);
    expect(wrapperRule?.[2]).toMatch(/pointer-events:\s*none/);
    expect(stripStackRule?.[2]).toMatch(/position:\s*relative/);
    // CSS disallows a :has() nested inside another :has(), even through :not().
    expect(catRule?.[1]).not.toMatch(/:has\([^)]*:has\(/);
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const wrapper = document.createElement("div");
    wrapper.className = "pinkie-run-native-container";
    const cat = document.createElement("span");
    cat.className = "pk-metre-perch";
    shell.append(wrapper, cat);
    const pane = document.createElement("openclaw-chat-pane");
    const queue = document.createElement("div");
    queue.className = "chat-queue";
    const host = document.createElement("laolao-metre-queue");
    const strip = document.createElement("div");
    strip.className = "metre-queue";
    host.append(strip);
    queue.append(host);
    pane.append(queue, shell);
    document.body.append(pane);
    const originalMode = document.documentElement.getAttribute("data-laolao-mode");
    try {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      const matches = () => [
        cat.matches(catRule?.[1].trim() ?? ""),
        wrapper.matches(wrapperRule?.[1].trim() ?? ""),
        queue.matches(stripStackRule?.[1].trim() ?? ""),
      ];
      expect(matches()).toEqual([true, true, true]);
      const legacy = document.createElement("div");
      legacy.className = "pk-mq";
      queue.prepend(legacy);
      expect(matches()).toEqual([false, false, false]);
      legacy.remove();
      strip.remove();
      expect(matches()).toEqual([false, false, false]);
    } finally {
      pane.remove();
      if (originalMode == null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });

  it("falls back to cle-core theme tokens for every --metre-* colour", () => {
    const bare = code.match(/var\(--metre-[a-z-]+\)/g) ?? [];
    expect(bare).toEqual([]);
  });

  it("uses the numbered style boot glob without touching the main stylesheet", () => {
    const styles = readFileSync(resolve(here, "../../../styles.css"), "utf8");
    const registry = readFileSync(resolve(here, "../../../boot/registry.ts"), "utf8");
    expect(styles).not.toContain("metre-queue.css");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
  });
});
