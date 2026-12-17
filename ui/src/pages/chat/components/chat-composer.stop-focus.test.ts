/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../../i18n/index.ts";
import { renderChatRunControls, type ChatRunControlsProps } from "./chat-composer.ts";

function mount(overrides: Partial<ChatRunControlsProps> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const controls = {
    canAbort: true,
    connected: true,
    draft: "next prompt",
    hasMessages: true,
    isBusy: true,
    sending: false,
    onAbort: vi.fn(),
    onExport: vi.fn(),
    onNewSession: vi.fn(),
    onSend: vi.fn(),
    onStoreDraft: vi.fn(),
    onToggleVoice: vi.fn(),
    ...overrides,
  };
  function draw(canAbort: boolean) {
    render(
      html`<div class="agent-chat__input">
        <div class="agent-chat__composer-combobox"><textarea>next prompt</textarea></div>
        ${renderChatRunControls({ ...controls, canAbort })}
      </div>`,
      host,
    );
  }
  draw(true);
  const input = host.querySelector("textarea")!;
  const stop = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${t("chat.runControls.stopGenerating")}"]`,
  )!;
  return { host, controls, input, stop, draw };
}

afterEach(() => document.body.replaceChildren());

describe("generation stop focus", () => {
  it.each([false, true])(
    "keeps the follow-up draft ready in the same pane (voice: %s)",
    (voiceActive) => {
      mount();
      const { input, stop, draw, controls } = mount({ voiceActive });
      input.focus();
      input.setSelectionRange(2, 5);
      stop.focus();
      stop.click();
      draw(false);
      expect(controls.onAbort).toHaveBeenCalledOnce();
      expect(controls.onSend).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("next prompt");
      expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5]);
    },
  );

  it("does not reclaim focus from a control activated during abort", () => {
    const other = mount().input;
    const { stop, draw } = mount({ onAbort: () => other.focus() });
    stop.focus();
    stop.click();
    draw(false);
    expect(document.activeElement).toBe(other);
  });

  it("does not move focus on a programmatic stop from another pane", () => {
    const other = mount().input;
    const { stop, controls } = mount();
    other.focus();
    stop.click();
    expect(controls.onAbort).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(other);
  });

  it("does not pull focus back when the abort finishes after navigation", () => {
    const other = mount().input;
    const { stop, draw } = mount();
    stop.focus();
    stop.click();
    other.focus();
    draw(false);
    expect(document.activeElement).toBe(other);
  });

  it("does not treat stopping voice input as stopping generation", () => {
    const { host, controls } = mount({ voiceActive: true });
    const voice = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${t("chat.composer.stopVoiceInput")}"]`,
    )!;
    voice.focus();
    voice.click();
    expect(controls.onToggleVoice).toHaveBeenCalledOnce();
    expect(controls.onAbort).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(voice);
  });
});
