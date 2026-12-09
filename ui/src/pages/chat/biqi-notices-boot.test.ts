/* @vitest-environment jsdom */

// K6 biqi-notices boot: wiring of laolao-biqi-notices.js onto the typed rules/controller.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installBiqiNotices, type BiqiNoticesBoot } from "./biqi-notices-boot.ts";
import { translateBiqiNotice } from "./biqi-notices.ts";

const RESTART = "Gateway is restarting";
const RESTART_ZH = translateBiqiNotice(RESTART) as string;

// Window globals the injection used; kept as names so the boot stays a drop-in.
const GUARD = "__pinkieBiqiNotices";
const BRIDGE = "__pinkieBiqiTranslateNotice";

let boot: BiqiNoticesBoot | null = null;

function makeTarget(extra: Record<string, unknown> = {}) {
  const timers: Array<() => void> = [];
  const createObserver = vi.fn((callback: MutationCallback) => {
    const observer = new MutationObserver(callback);
    return {
      watch: (node: Node, options?: MutationObserverInit) => observer.observe(node, options),
      disconnect: () => observer.disconnect(),
    };
  });
  const target: Record<string, unknown> = {
    document,
    setTimeout: (handler: () => void) => {
      timers.push(handler);
      return timers.length;
    },
    Pinkie: { domWatch: { createObserver } },
    ...extra,
  };
  // Mutation records arrive as microtasks; then run the boot's debounced flush.
  const settle = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
    while (timers.length) {
      timers.shift()?.();
      await Promise.resolve();
    }
  };
  return { target, createObserver, settle };
}

function callout(text: string, className = "callout danger"): HTMLElement {
  const box = document.createElement("div");
  box.className = className;
  box.innerHTML = `<div class="callout__content">${text}</div>`;
  return box;
}

const contentOf = (box: Element): HTMLElement =>
  box.querySelector(".callout__content") as HTMLElement;

const saidText = (el: Element): string =>
  [...el.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.nodeValue)
    .join("");

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("installBiqiNotices", () => {
  it("is inert without a document or when the legacy injection owns the guard", () => {
    expect(installBiqiNotices({})).toBeNull();
    const { target, createObserver } = makeTarget({ [GUARD]: true });
    expect(installBiqiNotices(target)).toBeNull();
    expect(createObserver).not.toHaveBeenCalled();
    expect(target[BRIDGE]).toBeUndefined();
  });

  it("sets the legacy guard and the translate bridge, keeping an existing bridge", () => {
    const { target, createObserver } = makeTarget();
    boot = installBiqiNotices(target);
    expect(target[GUARD]).toBe(true);
    const bridge = target[BRIDGE] as (raw: unknown) => string | null;
    expect(bridge(RESTART)).toBe(RESTART_ZH);
    expect(createObserver).toHaveBeenCalledTimes(1);
    boot?.dispose();

    const own = () => "own";
    const other = makeTarget({ [BRIDGE]: own });
    boot = installBiqiNotices(other.target);
    expect(other.target[BRIDGE]).toBe(own);
  });

  it("rewrites a notice already on the page and adds the 原文 toggle", () => {
    const box = callout(RESTART);
    document.body.append(box);
    const { target } = makeTarget();
    boot = installBiqiNotices(target);
    const content = contentOf(box);
    expect(saidText(content)).toBe(RESTART_ZH);
    expect(content.getAttribute("title")).toBe(RESTART);
    const toggle = content.querySelector<HTMLButtonElement>(".pinkie-biqi-notice-raw-toggle");
    const raw = content.querySelector<HTMLElement>(".pinkie-biqi-notice-raw");
    expect(toggle?.textContent).toBe("原文");
    expect(raw?.hidden).toBe(true);
    expect(raw?.textContent).toBe(RESTART);
    toggle?.click();
    expect(raw?.hidden).toBe(false);
    expect(toggle?.textContent).toBe("收起");
    toggle?.click();
    expect(raw?.hidden).toBe(true);
    expect(toggle?.textContent).toBe("原文");
  });

  it("rewrites notices that appear later, and again when their text is re-rendered", async () => {
    const { target, settle } = makeTarget();
    boot = installBiqiNotices(target);
    const box = callout(RESTART);
    document.body.append(box);
    await settle();
    const content = contentOf(box);
    expect(saidText(content)).toBe(RESTART_ZH);

    // Lit re-renders the same text node with a new message.
    const node = [...content.childNodes].find((n) => n.nodeType === Node.TEXT_NODE) as Text;
    node.nodeValue = "Previous run is still shutting down";
    await settle();
    expect(saidText(content)).toBe(translateBiqiNotice("Previous run is still shutting down"));
    expect(content.querySelectorAll(".pinkie-biqi-notice-raw-toggle")).toHaveLength(1);
    expect(content.querySelector(".pinkie-biqi-notice-raw")?.textContent).toBe(
      "Previous run is still shutting down",
    );
  });

  it("gives only real error boxes the generic fallback line", () => {
    const odd = "Something odd happened in the pipeline";
    const error = callout(odd, "callout danger");
    const banner = callout(odd, "update-banner");
    document.body.append(error, banner);
    const { target } = makeTarget();
    boot = installBiqiNotices(target);
    expect(saidText(contentOf(error))).toBe(translateBiqiNotice(odd, { fallback: true }));
    expect(saidText(contentOf(banner))).toBe(odd);
    expect(banner.querySelector(".pinkie-biqi-notice-raw-toggle")).toBeNull();
  });

  it("rewrites only ⚠️ system bubbles from the gateway, not normal replies", () => {
    document.body.innerHTML = `
      <div class="chat-group assistant"><div class="chat-bubble" data-message-text="⚠️ ${RESTART}"><div class="chat-text">⚠️ ${RESTART}</div></div></div>
      <div class="chat-group assistant"><div class="chat-bubble" data-message-text="${RESTART}"><div class="chat-text">${RESTART}</div></div></div>`;
    const { target } = makeTarget();
    boot = installBiqiNotices(target);
    const [warn, normal] = document.querySelectorAll<HTMLElement>(".chat-text");
    expect(saidText(warn)).toBe(translateBiqiNotice(`⚠️ ${RESTART}`, { fallback: false }));
    expect(warn.querySelector(".pinkie-biqi-notice-raw-toggle")).not.toBeNull();
    expect(saidText(normal)).toBe(RESTART);
    expect(normal.querySelector(".pinkie-biqi-notice-raw-toggle")).toBeNull();
  });

  it("hides the chat's model-failure banner only while the chat shows the failure card", async () => {
    document.body.innerHTML = `
      <openclaw-chat-pane>
        <div class="callout danger callout--dismissible"><div class="callout__content">429 Too Many Requests</div></div>
        <div class="chat-thread-inner"><div class="chat-group user"><div class="chat-bubble"><div class="chat-text">你好</div></div></div></div>
      </openclaw-chat-pane>`;
    const { target, settle } = makeTarget();
    boot = installBiqiNotices(target);
    const banner = document.querySelector(".callout") as HTMLElement;
    expect(banner.hasAttribute("data-pinkie-dup")).toBe(false);

    // The failure card arrives after the banner (history reload).
    const card = document.createElement("div");
    card.className = "chat-group assistant";
    card.innerHTML =
      '<div class="chat-bubble"><div class="chat-text">这次回复没能完成：模型那边太忙了。</div></div>';
    document.querySelector(".chat-thread-inner")?.append(card);
    await settle();
    expect(banner.hasAttribute("data-pinkie-dup")).toBe(true);
  });

  it("keeps a non-model banner (e.g. disconnect) visible next to a failure card", () => {
    document.body.innerHTML = `
      <openclaw-chat-pane>
        <div class="callout danger callout--dismissible"><div class="callout__content">${RESTART}</div></div>
        <div class="chat-thread-inner"><div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text">这次回复没能完成。</div></div></div></div>
      </openclaw-chat-pane>`;
    const { target } = makeTarget();
    boot = installBiqiNotices(target);
    expect(document.querySelector(".callout")?.hasAttribute("data-pinkie-dup")).toBe(false);
  });

  it("uses the plain Metre wording in Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const box = callout(RESTART);
    document.body.append(box);
    const { target } = makeTarget();
    boot = installBiqiNotices(target);
    const metre = translateBiqiNotice(RESTART, { mode: "metre" });
    expect(metre).not.toBe(RESTART_ZH);
    expect(saidText(contentOf(box))).toBe(metre);
  });

  it("stops reacting after dispose", async () => {
    const { target, settle } = makeTarget();
    boot = installBiqiNotices(target);
    boot?.dispose();
    const box = callout(RESTART);
    document.body.append(box);
    await settle();
    expect(saidText(contentOf(box))).toBe(RESTART);
  });
});
