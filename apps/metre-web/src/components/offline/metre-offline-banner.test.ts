/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetreOfflineBanner } from "./metre-offline-banner.ts";
import type { ConnectionModel, VoicePartDisconnectView } from "../../state/connection-state.ts";

function model(overrides: Partial<ConnectionModel> = {}): ConnectionModel {
  return {
    status: "online",
    attempt: 0,
    nextRetryAt: null,
    ...overrides,
  };
}

function voicePart(overrides: Partial<VoicePartDisconnectView> = {}): VoicePartDisconnectView {
  return {
    id: "p1",
    label: "声部一",
    playback: "idle",
    wasPlayingBeforeDisconnect: false,
    ...overrides,
  };
}

async function mountBanner(
  initial: ConnectionModel,
  options: {
    voiceParts?: readonly VoicePartDisconnectView[];
    now?: () => number;
  } = {},
): Promise<{ container: HTMLDivElement; el: MetreOfflineBanner }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-offline-banner
      .model=${initial}
      .voiceParts=${options.voiceParts ?? []}
      .now=${options.now ?? (() => 0)}
    ></metre-offline-banner>`,
    container,
  );
  const el = container.querySelector("metre-offline-banner") as MetreOfflineBanner;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-offline-banner", () => {
  it("renders nothing while online", async () => {
    const { el } = await mountBanner(model({ status: "online" }));

    expect(el.shadowRoot!.querySelector(".banner")).toBeNull();
  });

  it("shows the offline banner with role=status and the disconnected message", async () => {
    const { el } = await mountBanner(model({ status: "offline" }));

    const banner = el.shadowRoot!.querySelector(".banner") as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.getAttribute("data-status")).toBe("offline");
    expect(banner.querySelector(".message")!.textContent).toBe("已断线");
  });

  it("shows the reconnecting banner with its own message", async () => {
    const { el } = await mountBanner(model({ status: "reconnecting", attempt: 1 }));

    const banner = el.shadowRoot!.querySelector(".banner") as HTMLElement;
    expect(banner.getAttribute("data-status")).toBe("reconnecting");
    expect(banner.querySelector(".message")!.textContent).toBe("重连中");
  });

  it("shows a countdown with aria-live when a retry is scheduled", async () => {
    const { el } = await mountBanner(model({ status: "reconnecting", attempt: 1, nextRetryAt: 5000 }), {
      now: () => 2000,
    });

    const countdown = el.shadowRoot!.querySelector(".countdown") as HTMLElement;
    expect(countdown).not.toBeNull();
    expect(countdown.getAttribute("aria-live")).toBe("polite");
    expect(countdown.textContent).toBe("3 秒后重试");
  });

  it("omits the countdown when no automatic retry is scheduled", async () => {
    const { el } = await mountBanner(model({ status: "offline", nextRetryAt: null }));

    expect(el.shadowRoot!.querySelector(".countdown")).toBeNull();
  });

  it("clamps the countdown at 0 once the retry time has passed", async () => {
    const { el } = await mountBanner(model({ status: "reconnecting", attempt: 1, nextRetryAt: 1000 }), {
      now: () => 9000,
    });

    expect(el.shadowRoot!.querySelector(".countdown")!.textContent).toBe("0 秒后重试");
  });

  it("dispatches retry-requested with the current attempt when the retry button is clicked while offline", async () => {
    const { el } = await mountBanner(model({ status: "offline", attempt: 2 }));
    const handler = vi.fn();
    el.addEventListener("retry-requested", handler);

    (el.shadowRoot!.querySelector(".retry-button") as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]![0].detail.attempt).toBe(2);
  });

  it("enables the retry button while reconnecting too", async () => {
    const { el } = await mountBanner(model({ status: "reconnecting", attempt: 1 }));

    expect((el.shadowRoot!.querySelector(".retry-button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("renders no voice-part list when there are none to show", async () => {
    const { el } = await mountBanner(model({ status: "offline" }), { voiceParts: [] });

    expect(el.shadowRoot!.querySelector(".voice-parts")).toBeNull();
  });

  it("annotates voice parts that were playing before disconnect via data-was-playing", async () => {
    const { el } = await mountBanner(model({ status: "offline" }), {
      voiceParts: [
        voicePart({ id: "p1", label: "声部一", wasPlayingBeforeDisconnect: true }),
        voicePart({ id: "p2", label: "声部二", wasPlayingBeforeDisconnect: false }),
      ],
    });

    const list = el.shadowRoot!.querySelector(".voice-parts") as HTMLElement;
    expect(list.getAttribute("aria-label")).toBe("声部断线前在奏状态");
    const items = list.querySelectorAll(".voice-part");
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute("data-was-playing")).toBe("true");
    expect(items[0]!.textContent).toContain("断线前在奏");
    expect(items[1]!.getAttribute("data-was-playing")).toBe("false");
    expect(items[1]!.textContent).not.toContain("断线前在奏");
  });

  it("has no third-party brand names anywhere in its rendered text", async () => {
    const { el } = await mountBanner(model({ status: "offline" }), {
      voiceParts: [voicePart({ wasPlayingBeforeDisconnect: true })],
    });

    const fullText = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "Codex", "Gemini", "GPT", "Anthropic"]) {
      expect(fullText).not.toContain(brand);
    }
  });
});

// jsdom doesn't lay out shadow content. Inspect the compiled Lit rules and
// check the corresponding text and focus targets on the rendered element.
function bannerRule(selector: string) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(MetreOfflineBanner.styles.cssText);
  for (const rule of sheet.cssRules) {
    if (rule instanceof CSSStyleRule && rule.selectorText === selector) {
      return rule.style;
    }
  }
  throw new Error("Missing offline banner rule: " + selector);
}

describe("offline banner reflow", () => {
  it("allows the enlarged retry control to move as one unit", async () => {
    const { el } = await mountBanner(model({ status: "reconnecting", nextRetryAt: 30000 }));
    const root = el.shadowRoot!;
    const retry = root.querySelector<HTMLButtonElement>(".retry-button")!;
    retry.focus();
    expect(root.activeElement).toBe(retry);
    expect(retry.textContent!.trim()).toBe("立即重试");
    expect(root.querySelector(".message")!.textContent).toBe("重连中");
    expect(root.querySelector(".countdown")!.textContent).toBe("30 秒后重试");
    expect(bannerRule(".banner").flexWrap).toBe("wrap");
    expect(bannerRule(".retry-button").font).toBe("inherit");
    expect(bannerRule(".retry-button").whiteSpace).toBe("nowrap");
  });

  it("wraps unbroken voice names without dropping text or moving the playing marker", async () => {
    const latin = "W".repeat(140);
    const rtl = "ش".repeat(140);
    const { el } = await mountBanner(model({ status: "offline" }), {
      voiceParts: [
        voicePart({ label: latin, wasPlayingBeforeDisconnect: true }),
        voicePart({ id: "p2", label: rtl }),
      ],
    });
    const items = el.shadowRoot!.querySelectorAll(".voice-part");
    expect(Array.from(items, (item) => item.textContent!.trim())).toEqual([
      latin + " · 断线前在奏",
      rtl,
    ]);
    expect(bannerRule(".voice-part").overflowWrap).toBe("anywhere");
  });
});
