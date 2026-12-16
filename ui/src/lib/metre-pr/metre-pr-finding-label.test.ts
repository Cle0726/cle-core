import { describe, expect, it } from "vitest";
import { createMetrePr, type Finding, type PullRequest } from "./metre-pr.ts";

function unexpected(): never {
  throw new Error("Rendering findings must not use the workbench, timers, or frames");
}

function fixture() {
  const api = createMetrePr({
    doc: document,
    win: window,
    now: unexpected,
    setTimeout: unexpected,
    clearTimeout: unexpected,
    requestAnimationFrame: unexpected,
    cancelAnimationFrame: unexpected,
    workbench: unexpected,
  });
  const pr: PullRequest = {
    number: 42,
    title: "示例",
    state: "OPEN",
    isDraft: true,
    headRefName: "example",
    baseRefName: "main",
    headRefOid: "synthetic-id",
  };
  api.state.data = { ready: true, current: pr, recent: [pr] };
  api.state.number = pr.number;
  const host = document.createElement("div");
  function render(titles: string[], number = pr.number) {
    api.state.review = {
      number,
      findings: titles.map<Finding>((title) => ({
        severity: "high",
        title,
        detail: "额外详情",
        file: "example/path.ts",
        line: 123,
      })),
    };
    host.replaceChildren();
    api.render(host);
    return Array.from(host.querySelectorAll<HTMLInputElement>(".pk-mpr__finding input"));
  }
  return { host, render, picked: api.state.picked };
}

describe("Metre PR finding checkbox names", () => {
  it("names the action, position and visible title without copying details or paths", () => {
    const { host, render } = fixture();
    const boxes = render(["缺少说明", "  <说明> & 示例  "]);
    expect(boxes.map((box) => box.getAttribute("aria-label"))).toEqual([
      "改这一条（第 1 项）缺少说明",
      "改这一条（第 2 项）<说明> & 示例",
    ]);
    expect(
      Array.from(host.querySelectorAll(".pk-mpr__ftext strong"), (n) => n.textContent),
    ).toEqual(["缺少说明", "  <说明> & 示例  "]);
  });

  it("keeps equal titles distinct and respects the existing checked state", () => {
    const { render, picked } = fixture();
    picked.add(1);
    const boxes = render(["同名", "同名"]);
    expect(boxes.map((box) => [box.type, box.checked, box.getAttribute("aria-label")])).toEqual([
      ["checkbox", false, "改这一条（第 1 项）同名"],
      ["checkbox", true, "改这一条（第 2 项）同名"],
    ]);
    expect([...picked]).toEqual([1]);
  });

  it("falls back to the position for empty and whitespace-only titles", () => {
    const { render } = fixture();
    expect(render(["", "   "]).map((box) => box.getAttribute("aria-label"))).toEqual([
      "改这一条（第 1 项）",
      "改这一条（第 2 项）",
    ]);
  });

  it("recomputes positions on a new render without changing another list", () => {
    const first = fixture();
    const second = fixture();
    first.render(["甲", "乙"]);
    const other = second.render(["丙"]);
    expect(first.render(["乙", "甲"]).map((box) => box.getAttribute("aria-label"))).toEqual([
      "改这一条（第 1 项）乙",
      "改这一条（第 2 项）甲",
    ]);
    expect(other[0]?.getAttribute("aria-label")).toBe("改这一条（第 1 项）丙");
  });

  it("does not expose findings from another review or an empty result", () => {
    const { host, render } = fixture();
    render(["旧标题"]);
    expect(render(["非当前结果"], 43)).toHaveLength(0);
    expect(host.textContent).not.toContain("非当前结果");
    expect(render([])).toHaveLength(0);
    expect(host.querySelector(".pk-mpr__sec")?.textContent).toContain("引擎没提出问题。");
  });
});
