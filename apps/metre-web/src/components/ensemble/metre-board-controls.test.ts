// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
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
