/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderWelcomeState } from "./chat-welcome.ts";

vi.mock("../../../i18n/index.ts", () => ({ t: (key: string) => key }));
vi.mock("../../../lib/agents/display.ts", () => ({
  assistantAvatarFallbackUrl: () =>
    "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'/%3E",
}));

function welcome() {
  const host = document.createElement("div");
  const unexpected = vi.fn((): never => {
    throw new Error("A welcome portrait must not trigger a draft or send");
  });
  return (assistantName: string, assistantAvatar: string | null, assistantAvatarUrl?: string) => {
    render(
      renderWelcomeState({
        assistantName,
        assistantAvatar,
        assistantAvatarUrl,
        onDraftChange: unexpected,
        onSend: unexpected,
      }),
      host,
    );
    expect(unexpected).not.toHaveBeenCalled();
    expect(host.querySelector("h2")?.textContent).toBe(assistantName || "Assistant");
    return host;
  };
}

describe("welcome portrait", () => {
  it.each(["ZX", "墨", "🐚"])(
    "names the text image without replacing its visible glyph %s",
    (text) => {
      const host = welcome()("合成助手", text);
      const portrait = host.querySelector<HTMLElement>(".agent-chat__avatar--text");
      expect(portrait?.getAttribute("role")).toBe("img");
      expect(portrait?.getAttribute("aria-label")).toBe("合成助手");
      expect(portrait?.textContent?.trim()).toBe(text);
      expect(portrait?.tabIndex).toBe(-1);
      expect(host.querySelector("img")).toBeNull();
    },
  );

  it("tracks the visible name when the same glyph is reused", () => {
    const draw = welcome();
    expect(draw("甲", "ZX").querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("甲");
    expect(draw("", "ZX").querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Assistant",
    );
  });

  it("keeps a single native image with alt text for configured and fallback portraits", () => {
    const draw = welcome();
    const configured =
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='32'/%3E";
    draw("旧名", "ZX");
    const host = draw("指定图片", "ZX", configured);
    expect(host.querySelectorAll('img,[role="img"]')).toHaveLength(1);
    expect(host.querySelector("img")?.getAttribute("src")).toBe(configured);
    expect(host.querySelector("img")?.alt).toBe("指定图片");
    draw("回退图片", null);
    expect(host.querySelectorAll('img,[role="img"]')).toHaveLength(1);
    expect(host.querySelector<HTMLImageElement>(".agent-chat__avatar--logo img")?.alt).toBe(
      "回退图片",
    );
  });
});
