/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../thread/metre-timeline.ts";
import type { MetreTimeline } from "../thread/metre-timeline.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";
import {
  METRE_FIND_CURRENT_HIGHLIGHT,
  METRE_FIND_HIGHLIGHT,
  applyThreadHighlights,
  clearThreadHighlights,
  collectThreadRanges,
  findMatchPositions,
  formatFindCountLabel,
  readSelectedFindSeed,
  revealMatchRange,
} from "./thread-find-engine.ts";

function makeMessage(sequence: number, text: string, role: "user" | "assistant" = "assistant"): ThreadTurnItem {
  const kind = role === "user" ? "user_message" : "assistant_message";
  return {
    type: "event",
    id: `msg-${sequence}`,
    sequence,
    threadId: "t1",
    kind,
    envelope: {
      sequence,
      threadId: "t1",
      kind,
      payload: { role, text },
    },
  };
}

async function mountTimeline(items: readonly ThreadTurnItem[]): Promise<MetreTimeline> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-timeline .items=${items}></metre-timeline>`, container);
  const el = container.querySelector("metre-timeline") as MetreTimeline;
  await el.updateComplete;
  const turnItems = el.shadowRoot!.querySelectorAll("metre-turn-item");
  await Promise.all(
    Array.from(turnItems).map((item) => (item as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete),
  );
  return el;
}

describe("thread-find-engine", () => {
  afterEach(() => {
    clearThreadHighlights();
    delete (globalThis as Record<string, unknown>).CSS;
    delete (globalThis as Record<string, unknown>).Highlight;
    document.body.innerHTML = "";
  });

  it("finds non-overlapping case-insensitive match positions and respects maxMatches", () => {
    expect(findMatchPositions("Hello hello HELLO", "hello")).toStrictEqual([
      [0, 5],
      [6, 11],
      [12, 17],
    ]);
    expect(findMatchPositions("aaaa", "aa")).toStrictEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(findMatchPositions("a a a a", "a", 2)).toStrictEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(findMatchPositions("anything", "   ")).toStrictEqual([]);
  });

  it("keeps case-insensitive hits and original UTF-16 offsets beside an expanding lowercase character", () => {
    const text = "\u0130\u{1F680}A\u0130B CODE \u039F\u03A3";
    expect(findMatchPositions(text, "code")).toStrictEqual([[7, 11]]);
    expect(findMatchPositions(text, "a\u0130b")).toStrictEqual([[3, 6]]);
    expect(findMatchPositions(text, "\u03BF\u03C2")).toStrictEqual([[12, 14]]);
    // Keep a literal expanding code point distinct from a plain i and its explicit combining mark.
    expect(findMatchPositions("\u0130i\u0307", "i\u0307")).toStrictEqual([[1, 3]]);
  });

  it("highlights the original mixed-case letters on a mounted timeline, without shifting past the emoji", async () => {
    const timeline = await mountTimeline([makeMessage(1, "\u0130\u{1F680} MATCH next Match")]);
    const { ranges } = collectThreadRanges(timeline, "match");
    expect(ranges.map((range) => [range.startOffset, range.endOffset, range.toString()])).toStrictEqual([
      [4, 9, "MATCH"], [15, 20, "Match"],
    ]);
  });

  it("finds both sigma forms without shifting mounted text ranges", async () => {
    const timeline = await mountTimeline([makeMessage(1, "🚀 ΟΣ ος οσ Σ ς")]);
    const { ranges } = collectThreadRanges(timeline, "Σ");
    expect(ranges.map((range) => [range.startOffset, range.endOffset, range.toString()])).toStrictEqual([
      [4, 5, "Σ"], [7, 8, "ς"], [10, 11, "σ"], [12, 13, "Σ"], [14, 15, "ς"],
    ]);
    expect(findMatchPositions("ΟΣ ος οσ", "ΟΣ")).toStrictEqual([[0, 2], [3, 5], [6, 8]]);
    expect(findMatchPositions("ΟΣ ος οσ", "ος")).toStrictEqual([[0, 2], [3, 5], [6, 8]]);
  });

  it("formats count labels identically to legacy Metre find bar", () => {
    expect(formatFindCountLabel(0, -1, "")).toStrictEqual({ label: "", state: "" });
    expect(formatFindCountLabel(0, -1, "   ")).toStrictEqual({ label: "", state: "" });
    expect(formatFindCountLabel(0, -1, "缺失词")).toStrictEqual({ label: "无匹配", state: "none" });
    expect(formatFindCountLabel(5, 0, "词")).toStrictEqual({ label: "1/5", state: "hit" });
    expect(formatFindCountLabel(1000, 3, "词", 1000)).toStrictEqual({ label: "4/1000+", state: "hit" });
  });

  it("collects ranges across <metre-timeline> and nested <metre-turn-item> shadow roots while skipping .kind headers", async () => {
    const timeline = await mountTimeline([
      makeMessage(1, "你好，请检查构建脚本", "user"),
      makeMessage(2, "好的，构建脚本已检查完成。", "assistant"),
    ]);

    const hits = collectThreadRanges(timeline, "构建脚本");
    expect(hits.ranges).toHaveLength(2);
    expect(hits.ranges[0]!.toString()).toBe("构建脚本");
    expect(hits.ranges[1]!.toString()).toBe("构建脚本");
    expect(hits.shadowRoots).toHaveLength(2);

    // Speaker labels (".kind" = "你" / "回复") must not produce false matches.
    const speakerHits = collectThreadRanges(timeline, "回复");
    expect(speakerHits.ranges).toHaveLength(0);
  });

  it("supports matches spanning inline formatting elements without crossing block boundaries", () => {
    const container = document.createElement("div");
    const first = document.createElement("p");
    const bold = document.createElement("strong");
    bold.textContent = "快速";
    const tail = document.createTextNode("查找");
    first.append(bold, tail);
    const second = document.createElement("p");
    second.textContent = "结果";
    container.append(first, second);
    document.body.append(container);

    const inlineHit = collectThreadRanges(container, "快速查找");
    expect(inlineHit.ranges).toHaveLength(1);
    expect(inlineHit.ranges[0]!.toString()).toBe("快速查找");

    // Must not concatenate across separate <p> blocks ("查找" + "结果").
    const crossBlockHit = collectThreadRanges(container, "查找结果");
    expect(crossBlockHit.ranges).toHaveLength(0);
  });

  it("registers and clears CSS.highlights entries for all matches and the current match", () => {
    const registry = new Map<string, unknown>();
    class FakeHighlight {
      readonly ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    (globalThis as Record<string, unknown>).CSS = { highlights: registry };
    (globalThis as Record<string, unknown>).Highlight = FakeHighlight;

    const div = document.createElement("div");
    div.textContent = "foo bar foo baz foo";
    document.body.append(div);
    const { ranges, shadowRoots } = collectThreadRanges(div, "foo");
    expect(ranges).toHaveLength(3);

    applyThreadHighlights(ranges, 1, shadowRoots, "light");
    const rest = registry.get(METRE_FIND_HIGHLIGHT) as FakeHighlight;
    const cur = registry.get(METRE_FIND_CURRENT_HIGHLIGHT) as FakeHighlight;
    expect(rest.ranges).toHaveLength(2);
    expect(cur.ranges).toHaveLength(1);
    expect(cur.ranges[0]).toBe(ranges[1]);

    clearThreadHighlights();
    expect(registry.has(METRE_FIND_HIGHLIGHT)).toBe(false);
    expect(registry.has(METRE_FIND_CURRENT_HIGHLIGHT)).toBe(false);
  });

  it("centers the hit inside a tall paragraph across timeline shadow roots", async () => {
    const timeline = await mountTimeline([makeMessage(1, "开头 中段 结尾")]);
    const scroll = timeline.shadowRoot!.querySelector<HTMLElement>(".scroll")!;
    Object.defineProperties(scroll, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 1200 },
    });
    scroll.style.overflowY = "auto";
    scroll.getBoundingClientRect = () => new DOMRect(0, 50, 400, 200);
    const scrollBy = vi.fn();
    scroll.scrollBy = scrollBy;
    for (const [word, top] of [["开头", -310], ["结尾", 590]] as const) {
      const range = collectThreadRanges(timeline, word).ranges[0]!;
      range.startContainer.parentElement!.getBoundingClientRect = () => new DOMRect(0, -320, 400, 950);
      range.getBoundingClientRect = () => new DOMRect(0, top, 32, 20);
      revealMatchRange(range);
      expect(scrollBy).toHaveBeenLastCalledWith({ top: top + 10 - 150 });
    }
  });

  it("scrolls the matched element into center view via revealMatchRange", () => {
    const p = document.createElement("p");
    p.textContent = "滚动目标";
    const scrollIntoView = vi.fn<() => void>();
    p.scrollIntoView = scrollIntoView;
    document.body.append(p);

    const { ranges } = collectThreadRanges(p, "目标");
    revealMatchRange(ranges[0]);
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "center", inline: "nearest" });
  });
});

it("does not concatenate adjacent source lines into a single search result", async () => {
  const block = document.createElement("metre-code-block");
  block.code = "alpha\nbeta\n\ngamma";
  document.body.append(block);
  try {
    await block.updateComplete;
    expect(collectThreadRanges(block, "beta").ranges.map((range) => range.toString())).toEqual(["beta"]);
    expect(collectThreadRanges(block, "habeta").ranges).toHaveLength(0);
    expect(collectThreadRanges(block, "tagamma").ranges).toHaveLength(0);
  } finally {
    block.remove();
  }
});

it("does not join words across an explicit line break", () => {
  const scope = document.createElement("div");
  scope.append("before", document.createElement("br"), "after");
  expect(collectThreadRanges(scope, "beforeafter").ranges).toHaveLength(0);
  expect(collectThreadRanges(scope, "after").ranges[0]?.toString()).toBe("after");
});

it("rejects multiline find seeds even when the selection uses only carriage returns", () => {
  const selection = window.getSelection()!;
  const spy = vi.spyOn(selection, "toString").mockReturnValue("first\rsecond");
  try {
    expect(readSelectedFindSeed()).toBe("");
    spy.mockReturnValue("  single  ");
    expect(readSelectedFindSeed()).toBe("single");
  } finally {
    spy.mockRestore();
  }
});
