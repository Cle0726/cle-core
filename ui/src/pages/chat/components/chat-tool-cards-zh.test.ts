/* @vitest-environment jsdom */

// #578: Pinkie's step line (laolao-cle-stage.js) copies `.chat-tool-msg-summary__names`, so in
// Chinese locales the row must not carry the shared display layer's English `for "…" (top N)`.
// Uses the real tool display layer, not a mock, so the English input is what users actually get.
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n/index.ts";
import { renderToolCard } from "./chat-tool-cards.ts";

const namesOf = (args: Record<string, unknown>) => {
  const container = document.createElement("div");
  render(
    renderToolCard(
      { id: "msg:zh:call-zh", name: "web_search", args, outputText: "" },
      { expanded: false, onToggleExpanded: vi.fn() },
    ),
    container,
  );
  return container.querySelector(".chat-tool-msg-summary__names")?.textContent?.trim();
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tool-cards — Chinese tool detail", () => {
  it("rewrites the web_search detail under zh-CN", () => {
    vi.spyOn(i18n, "getLocale").mockReturnValue("zh-CN");
    expect(namesOf({ query: "上海 明天 降雨概率", count: 3 })).toBe(
      "上海 明天 降雨概率（前 3 条）",
    );
    expect(namesOf({ query: "上海今天天气" })).toBe("上海今天天气");
  });

  it("keeps the English detail in other locales", () => {
    vi.spyOn(i18n, "getLocale").mockReturnValue("en");
    expect(namesOf({ query: "weather", count: 3 })).toBe('for "weather" (top 3)');
  });
});
