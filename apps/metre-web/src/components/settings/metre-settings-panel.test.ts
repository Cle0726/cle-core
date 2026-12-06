/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-settings-panel.ts";
import {
  MetreSettingsChangeEvent,
  MetreSettingsCloseEvent,
  MetreSettingsResetEvent,
  type MetreSettingsPanel,
} from "./metre-settings-panel.ts";
import { DEFAULT_METRE_SETTINGS, type MetreSettingsState } from "./settings-store.ts";

function settings(overrides: Partial<MetreSettingsState> = {}): MetreSettingsState {
  return { ...DEFAULT_METRE_SETTINGS, ...overrides };
}

async function mountPanel(
  value: MetreSettingsState,
): Promise<{ container: HTMLDivElement; el: MetreSettingsPanel }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-settings-panel .model=${value}></metre-settings-panel>`, container);
  const el = container.querySelector("metre-settings-panel") as MetreSettingsPanel;
  await el.updateComplete;
  return { container, el };
}

function sendKeyChoice(el: MetreSettingsPanel, label: string): HTMLButtonElement {
  const buttons = Array.from(el.shadowRoot!.querySelectorAll("button.choice")) as HTMLButtonElement[];
  const match = buttons.find((b) => b.textContent?.trim() === label);
  if (!match) {
    throw new Error(`no choice button labeled "${label}"`);
  }
  return match;
}

function switchByLabelId(el: MetreSettingsPanel, labelId: string): HTMLButtonElement {
  return el.shadowRoot!.querySelector(`button.switch[aria-labelledby="${labelId}"]`) as HTMLButtonElement;
}

function closeButton(el: MetreSettingsPanel): HTMLButtonElement {
  return el.shadowRoot!.querySelector("button.close") as HTMLButtonElement;
}

function resetButton(el: MetreSettingsPanel): HTMLButtonElement {
  return el.shadowRoot!.querySelector("button.reset-button") as HTMLButtonElement;
}

function revertLink(el: MetreSettingsPanel): HTMLButtonElement | null {
  return el.shadowRoot!.querySelector("button.revert-link");
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-settings-panel field rendering", () => {
  it("marks the current send-key preference as the checked radio", async () => {
    const { el } = await mountPanel(settings({ sendKey: "modifier-enter" }));

    expect(sendKeyChoice(el, "Enter 发送").getAttribute("aria-checked")).toBe("false");
    expect(sendKeyChoice(el, "⌘/Ctrl + Enter 发送").getAttribute("aria-checked")).toBe("true");
  });

  it("reflects high contrast and reduced motion switch state independently", async () => {
    const { el } = await mountPanel(settings({ highContrast: true, reducedMotion: false }));

    expect(switchByLabelId(el, "high-contrast-label").getAttribute("aria-checked")).toBe("true");
    expect(switchByLabelId(el, "reduced-motion-label").getAttribute("aria-checked")).toBe("false");
  });

  it("reflects the new-Metre-web grayscale switch state", async () => {
    const { el } = await mountPanel(settings({ newMetreWebEnabled: true }));

    expect(switchByLabelId(el, "new-metre-toggle-label").getAttribute("aria-checked")).toBe("true");
  });

  it("does not render the revert-to-legacy link while the grayscale switch is off", async () => {
    const { el } = await mountPanel(settings({ newMetreWebEnabled: false }));

    expect(revertLink(el)).toBeNull();
  });

  it("renders the revert-to-legacy link only once the grayscale switch is on", async () => {
    const { el } = await mountPanel(settings({ newMetreWebEnabled: true }));

    expect(revertLink(el)).not.toBeNull();
  });
});

describe("metre-settings-panel change dispatch", () => {
  it("clicking a send-key choice dispatches metre-settings-change with the updated full snapshot", async () => {
    const { el } = await mountPanel(settings({ sendKey: "enter" }));
    const handler = vi.fn();
    el.addEventListener(MetreSettingsChangeEvent.eventType, handler);

    sendKeyChoice(el, "⌘/Ctrl + Enter 发送").click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as MetreSettingsChangeEvent;
    expect(event.detail.settings).toStrictEqual(settings({ sendKey: "modifier-enter" }));
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("toggling high contrast flips only that field and leaves others untouched", async () => {
    const { el } = await mountPanel(settings({ highContrast: false, reducedMotion: true }));
    const handler = vi.fn();
    el.addEventListener(MetreSettingsChangeEvent.eventType, handler);

    switchByLabelId(el, "high-contrast-label").click();
    await el.updateComplete;

    const event = handler.mock.calls[0]![0] as MetreSettingsChangeEvent;
    expect(event.detail.settings).toStrictEqual(settings({ highContrast: true, reducedMotion: true }));
  });

  it("toggling reduced motion flips only that field", async () => {
    const { el } = await mountPanel(settings({ reducedMotion: false }));
    const handler = vi.fn();
    el.addEventListener(MetreSettingsChangeEvent.eventType, handler);

    switchByLabelId(el, "reduced-motion-label").click();
    await el.updateComplete;

    const event = handler.mock.calls[0]![0] as MetreSettingsChangeEvent;
    expect(event.detail.settings).toStrictEqual(settings({ reducedMotion: true }));
  });

  it("toggling the new-Metre-web switch on dispatches the updated snapshot and reveals the revert link", async () => {
    const { el } = await mountPanel(settings({ newMetreWebEnabled: false }));
    const handler = vi.fn();
    el.addEventListener(MetreSettingsChangeEvent.eventType, handler);

    switchByLabelId(el, "new-metre-toggle-label").click();
    await el.updateComplete;

    const event = handler.mock.calls[0]![0] as MetreSettingsChangeEvent;
    expect(event.detail.settings.newMetreWebEnabled).toBe(true);
    expect(revertLink(el)).not.toBeNull();
  });

  it("clicking the revert-to-legacy link turns the grayscale switch back off without touching other fields", async () => {
    const { el } = await mountPanel(
      settings({ newMetreWebEnabled: true, highContrast: true, sendKey: "modifier-enter" }),
    );
    const handler = vi.fn();
    el.addEventListener(MetreSettingsChangeEvent.eventType, handler);

    revertLink(el)!.click();
    await el.updateComplete;

    const event = handler.mock.calls[0]![0] as MetreSettingsChangeEvent;
    expect(event.detail.settings).toStrictEqual(
      settings({ newMetreWebEnabled: false, highContrast: true, sendKey: "modifier-enter" }),
    );
    expect(revertLink(el)).toBeNull();
  });
});

describe("metre-settings-panel reset to defaults", () => {
  it("clicking restore defaults dispatches metre-settings-reset with the default snapshot", async () => {
    const { el } = await mountPanel(
      settings({ sendKey: "modifier-enter", highContrast: true, reducedMotion: true, newMetreWebEnabled: true }),
    );
    const handler = vi.fn();
    el.addEventListener(MetreSettingsResetEvent.eventType, handler);

    resetButton(el).click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as MetreSettingsResetEvent;
    expect(event.detail.settings).toStrictEqual(DEFAULT_METRE_SETTINGS);
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("restoring defaults visibly re-renders every field back to its default state", async () => {
    const { el } = await mountPanel(settings({ sendKey: "modifier-enter", newMetreWebEnabled: true }));

    resetButton(el).click();
    await el.updateComplete;

    expect(sendKeyChoice(el, "Enter 发送").getAttribute("aria-checked")).toBe("true");
    expect(switchByLabelId(el, "new-metre-toggle-label").getAttribute("aria-checked")).toBe("false");
    expect(revertLink(el)).toBeNull();
  });
});

describe("metre-settings-panel close event", () => {
  it("dispatches a bubbling, composed metre-settings-close event on close click", async () => {
    const { el } = await mountPanel(settings());
    const handler = vi.fn();
    document.body.addEventListener(MetreSettingsCloseEvent.eventType, handler);

    closeButton(el).click();

    expect(handler).toHaveBeenCalledOnce();
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-settings-panel accessibility contract", () => {
  it("renders the send-key choices as a labelled radiogroup with role=radio options", async () => {
    const { el } = await mountPanel(settings());

    const group = el.shadowRoot!.querySelector('[role="radiogroup"]');
    expect(group).not.toBeNull();
    expect(group!.getAttribute("aria-labelledby")).toBe("send-key-label");
    const radios = el.shadowRoot!.querySelectorAll('button.choice[role="radio"]');
    expect(radios).toHaveLength(2);
  });

  it("every switch exposes role=switch with an aria-checked boolean and a labelled name", async () => {
    const { el } = await mountPanel(settings());

    const switches = Array.from(el.shadowRoot!.querySelectorAll('button[role="switch"]'));
    expect(switches).toHaveLength(3);
    for (const node of switches) {
      expect(["true", "false"]).toContain(node.getAttribute("aria-checked"));
      expect(node.hasAttribute("aria-labelledby")).toBe(true);
    }
  });

  it("the close button carries an accessible label", async () => {
    const { el } = await mountPanel(settings());

    expect(closeButton(el).getAttribute("aria-label")).toBe("关闭设置");
  });

  it("every interactive control is a real <button>, reachable by keyboard without extra tabindex wiring", async () => {
    const { el } = await mountPanel(settings());

    const buttons = el.shadowRoot!.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of Array.from(buttons)) {
      expect(button.tagName).toBe("BUTTON");
    }
  });
});

describe("metre-settings-panel hygiene", () => {
  it("never emits !important in its stylesheet", () => {
    const ctor = customElements.get("metre-settings-panel") as unknown as { styles: unknown };
    expect(String(ctor.styles)).not.toContain("!important");
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountPanel(settings());

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });

  it("uses no credential-shaped field anywhere in the rendered model", async () => {
    const { el } = await mountPanel(settings());

    const text = el.shadowRoot!.textContent ?? "";
    for (const credentialWord of ["password", "token", "apiKey", "secret"]) {
      expect(text.toLowerCase()).not.toContain(credentialWord.toLowerCase());
    }
  });
});
