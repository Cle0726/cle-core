// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardActionsController } from "../../controllers/board-actions-controller.js";
import { MetreBoardControls, type BoardControlVoice } from "./metre-board-controls";

const testVoice = (threadId: string, title: string): BoardControlVoice => ({
  threadId, title, external: false, running: false,
});

async function mount(voices: readonly BoardControlVoice[]) {
  const el = document.createElement("metre-board-controls") as MetreBoardControls;
  el.voices = voices;
  document.body.append(el);
  await el.updateComplete;
  const inputs = () => [...el.renderRoot.querySelectorAll<HTMLInputElement>("input.voice-input")];
  return { el, inputs };
}

afterEach(() => { document.body.replaceChildren(); });

describe("score per-voice draft accessible names", () => {
  it("names each passive input for its visible voice and keeps the drafts separate without actions", async () => {
    const { el, inputs } = await mount([
      testVoice("synthetic-voice-a", "整理接口"),
      testVoice("synthetic-voice-b", "补单测"),
    ]);
    expect(el.controller).toBeNull();
    expect(inputs().map((input) => input.type)).toEqual(["text", "text"]);
    expect(inputs().map((input) => input.disabled)).toEqual([false, false]);
    expect(inputs().map((input) => input.getAttribute("aria-label"))).toEqual([
      "给 整理接口 发消息",
      "给 补单测 发消息",
    ]);
    const first = inputs()[0]!;
    first.value = "synthetic unsent draft";
    first.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    expect(inputs().map((input) => input.value)).toEqual(["synthetic unsent draft", ""]);
  });

  it("uses a generic nonempty label for missing and ID-based fallback titles without changing disabled state", async () => {
    const { el, inputs } = await mount([
      testVoice("synthetic-voice-a", "  "),
      testVoice("synthetic-voice-b", "synthetic-voice-b"),
      testVoice("synthetic-voice-c", "标记".repeat(40) + "补录标记"),
    ]);
    el.locked = true;
    await el.updateComplete;

    const names = inputs().map((input) => input.getAttribute("aria-label"));
    expect(names.slice(0, 2)).toEqual(["给声部发消息", "给声部发消息"]);
    expect(names[2]).toBe("给 " + "标记".repeat(39) + "标… 发消息");
    expect(inputs().map((input) => input.disabled)).toEqual([true, true, true]);
    expect(names.some((name) => name?.includes("synthetic-voice"))).toBe(false);
  });
});

describe("score voice send during a snapshot change", () => {
  it.each(["removed", "rerouted"])("ignores a stale button when a voice is %s", async (change) => {
    const voice = testVoice("voice-a", "整理接口");
    const { el } = await mount([voice]);
    const request = vi.fn();
    el.controller = new BoardActionsController({ request }, "parent");
    el.draftByThread = { "voice-a": "keep this draft" };
    await el.updateComplete;
    const send = () => el.renderRoot.querySelector<HTMLButtonElement>('[data-contract-btn="voice-send"]')!;
    el.voices = change === "removed" ? [] : [{ ...voice, external: true }];
    send().click();
    expect(request).not.toHaveBeenCalled();
    expect(el.draftByThread["voice-a"]).toBe("keep this draft");

    el.voices = [{ ...voice, external: true }];
    await el.updateComplete;
    send().click();
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "agents.bridge.sendTurn",
      expect.objectContaining({ threadId: "voice-a", input: "keep this draft" }),
    );
  });
});

describe("board controls lifecycle", () => {
  it("restores the same controller's lock snapshot and follows subsequent connection changes", async () => {
    const { el, inputs } = await mount([testVoice("one", "One")]);
    const controller = new BoardActionsController({ request: vi.fn() }, "parent");
    el.controller = controller;
    await el.updateComplete;
    el.remove();
    controller.setLocked(true);
    document.body.append(el);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(true);

    controller.setLocked(false);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(false);
    controller.setConnected(false);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(true);
    controller.setConnected(true);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(false);
  });

  it("waits for reattachment before subscribing to a replacement controller", async () => {
    const { el, inputs } = await mount([testVoice("one", "One")]);
    const old = new BoardActionsController({ request: vi.fn() }, "parent");
    const next = new BoardActionsController({ request: vi.fn() }, "next");
    const subscribe = vi.spyOn(next, "subscribe");
    el.controller = old;
    await el.updateComplete;
    el.remove();
    el.controller = next;
    await el.updateComplete;
    expect(subscribe).not.toHaveBeenCalled();
    document.body.append(el);
    await el.updateComplete;
    expect(subscribe).toHaveBeenCalledTimes(1);
    old.setLocked(true);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(false);
    next.setLocked(true);
    await el.updateComplete;
    expect(inputs()[0]!.disabled).toBe(true);
  });
});

it("keeps typing in the same voice when a new voice appears above it", async () => {
  const voice = testVoice("a", "整理");
  const { el, inputs } = await mount([voice]);
  const input = inputs()[0]!;
  input.focus();
  input.value = "draft";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await el.updateComplete;
  input.setSelectionRange(1, 3);
  el.voices = [testVoice("b", "检查"), { ...voice }];
  await el.updateComplete;
  expect(el.shadowRoot!.activeElement).toBe(inputs()[1]);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  input.value = "updated";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  expect(el.draftByThread).toEqual({ a: "updated" });
});

it("identifies per-voice actions without announcing fallback thread IDs", async () => {
  const { el } = await mount([
    { ...testVoice("a", "整理接口"), running: true },
    testVoice("b", "补单测"),
    testVoice("private-id", "private-id"),
  ]);
  const buttons = el.renderRoot.querySelectorAll(".voice-row button");
  expect(Array.from(buttons, (button) => button.getAttribute("aria-label"))).toEqual([
    "打开 整理接口", "停止 整理接口", "给 整理接口 发消息",
    "打开 补单测", "给 补单测 发消息",
    "打开 声部", "给声部发消息",
  ]);
});
