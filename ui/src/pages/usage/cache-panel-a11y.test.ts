/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it } from "vitest";
import { renderCachePanel, type CachePanelModel } from "./cache-panel.ts";

function draw(models: readonly CachePanelModel[], host = document.createElement("div")) {
  render(renderCachePanel(models), host);
  return host;
}

const labels = (host: HTMLElement, role: string) =>
  Array.from(host.querySelectorAll('[role="' + role + '"]'), (el) => el.getAttribute("aria-label"));

const half = { input: 1, cacheRead: 1, cacheWrite: 0 };

describe("cache panel graphic ownership", () => {
  it("disambiguates by the displayed rate, not the raw fraction, without renaming a unique bar", () => {
    const host = draw([
      { provider: "甲", model: "一", totals: half },
      { model: "二", totals: { input: 49_999, cacheRead: 50_001, cacheWrite: 0 } },
      { model: "三", totals: { input: 7, cacheRead: 3, cacheWrite: 0 } },
    ]);
    expect(labels(host, "img")).toEqual([
      "缓存命中率 50.0%，第 1 项 甲 / 一",
      "缓存命中率 50.0%，第 2 项 二",
      "缓存命中率 30.0%",
    ]);
    expect(host.querySelectorAll(".pk-cache__rate")[1]?.textContent).toBe("50.0%");
    expect(host.querySelectorAll<HTMLElement>(".pk-cache__fill")[1]?.style.width).toBe("50.001%");
  });

  it("uses visible row positions for repeated and unknown names, including rows with no graphic", () => {
    const host = draw([
      { model: "同名", totals: half },
      { model: "同名" },
      { totals: half },
      { totals: half },
    ]);
    expect(labels(host, "group")).toEqual([
      "第 1 项 同名",
      "第 2 项 同名",
      "第 3 项 未知模型",
      "第 4 项 未知模型",
    ]);
    expect(labels(host, "img")).toEqual([
      "缓存命中率 50.0%，第 1 项 同名",
      "缓存命中率 50.0%，第 3 项 未知模型",
      "缓存命中率 50.0%，第 4 项 未知模型",
    ]);
    expect(host.querySelectorAll(".pk-cache__row")[1]?.querySelector('[role="img"]')).toBeNull();
  });

  it("keeps each panel local and drops stale ownership on reorder, removal and empty redraw", () => {
    const one = { model: "甲", totals: half };
    const two = { model: "乙", totals: half };
    const host = draw([one, two]);
    const peer = draw([two]);
    draw([two, one], host);
    expect(labels(host, "img")[0]).toBe("缓存命中率 50.0%，第 1 项 乙");
    expect(labels(peer, "img")).toEqual(["缓存命中率 50.0%"]);
    draw([one], host);
    expect(labels(host, "img")).toEqual(["缓存命中率 50.0%"]);
    draw([], host);
    expect(host.querySelector('[role="img"], [role="group"]')).toBeNull();
    expect(host.querySelector(".pk-cache__empty")?.textContent).toBe("暂无缓存用量数据");
  });

  it("adds only visible words and position, never markup, extra fields or controls", () => {
    const item = { model: '<b>示例 "A"</b>', internalId: "not-visible", totals: half };
    const host = draw([item, item]);
    expect(labels(host, "img")[1]).toBe('缓存命中率 50.0%，第 2 项 <b>示例 "A"</b>');
    expect(host.innerHTML).not.toContain(item.internalId);
    expect(host.querySelector("b, a, button, input, [tabindex]")).toBeNull();
  });
});
