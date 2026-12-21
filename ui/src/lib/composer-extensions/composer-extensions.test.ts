import { describe, expect, it, vi } from "vitest";
import { parseBang } from "./bang.ts";
import { GAP, layout } from "./dock.ts";
import type { LayoutMetrics } from "./dock.ts";
import { resolveChatPane, syncComposerHistory } from "./history.ts";
import type { ChatPaneLike } from "./history.ts";
import { cleanText, sentenceHighlights, speechVersion } from "./live-voice.ts";

describe("dock layout", () => {
  it("keeps Ultra and run status apart across wide, stacked and expanded layouts", () => {
    const bar = { height: 34 },
      dot = { ...bar, dot: true },
      work = { height: 30 };
    for (const [width, run] of [
      [880, bar],
      [390, dot],
    ] as const) {
      const result = layout(width, run, work);
      expect(result).toMatchObject({ workOffset: 0, reserve: 46 });
      expect(result.runWidth + result.workWidth + GAP).toBeLessThanOrEqual(width);
    }
    expect(layout(540, bar, work)).toMatchObject({ runWidth: 540, workOffset: 40, reserve: 82 });
    const expanded = layout(390, { ...dot, extra: 88 }, { ...work, extra: 92 });
    expect(expanded.workOffset).toBe(134);
    expect(expanded.reserve).toBeGreaterThan(expanded.workOffset + 30 + 92);
    expect(layout(390, null, work).reserve).toBe(42);
    expect(layout(390, null, null).reserve).toBe(0);
  });
  it("exposes the gap constant used between docked panes", () => {
    expect(GAP).toBe(6);
  });

  it("reserves nothing when neither pane is docked", () => {
    expect(layout(800, null, null)).toEqual({
      runWidth: 0,
      workWidth: 0,
      workOffset: 0,
      reserve: 0,
    });
  });

  it("sizes a dot-mode run pane alone to the fixed dot width", () => {
    const run: LayoutMetrics = { height: 34, dot: true };
    expect(layout(800, run, null)).toEqual({
      runWidth: 34,
      workWidth: 0,
      workOffset: 0,
      reserve: 46,
    });
  });

  it("sizes a full-width run pane alone to the available width", () => {
    const run: LayoutMetrics = { height: 50 };
    expect(layout(800, run, null)).toEqual({
      runWidth: 800,
      workWidth: 0,
      workOffset: 0,
      reserve: 62,
    });
  });

  it("caps a work pane alone at 340px", () => {
    const work: LayoutMetrics = { height: 40 };
    expect(layout(800, null, work)).toEqual({
      runWidth: 0,
      workWidth: 340,
      workOffset: 0,
      reserve: 52,
    });
  });

  it("lays dot-mode run and work inline when the width allows it", () => {
    const run: LayoutMetrics = { height: 34, dot: true };
    const work: LayoutMetrics = { height: 40 };
    expect(layout(400, run, work)).toEqual({
      runWidth: 34,
      workWidth: 340,
      workOffset: 0,
      reserve: 52,
    });
  });

  it("stacks dot-mode run and work when the width is too narrow to inline", () => {
    const run: LayoutMetrics = { height: 34, dot: true };
    const work: LayoutMetrics = { height: 40 };
    expect(layout(100, run, work)).toEqual({
      runWidth: 34,
      workWidth: 100,
      workOffset: 40,
      reserve: 92,
    });
  });

  it("splits full-size run and work inline past the wider threshold", () => {
    const run: LayoutMetrics = { height: 50 };
    const work: LayoutMetrics = { height: 60 };
    const result = layout(600, run, work);
    expect(result.runWidth).toBe(348);
    expect(result.workWidth).toBeCloseTo(246);
    expect(result.workOffset).toBe(0);
    expect(result.reserve).toBe(72);
  });

  it("forces stacking and adds extra height when a pane has extra content", () => {
    const run: LayoutMetrics = { height: 50, extra: 20 };
    const work: LayoutMetrics = { height: 30 };
    expect(layout(800, run, work)).toEqual({
      runWidth: 800,
      workWidth: 340,
      workOffset: 82,
      reserve: 124,
    });
  });
});

describe("resolveChatPane", () => {
  it("finds the closest ancestor chat pane", () => {
    const pane = document.createElement("openclaw-chat-pane");
    const textarea = document.createElement("textarea");
    pane.append(textarea);
    document.body.append(pane);
    expect(resolveChatPane(textarea)).toBe(pane);
    pane.remove();
  });

  it("falls back to a chat pane anywhere in the document", () => {
    const pane = document.createElement("openclaw-chat-pane");
    document.body.append(pane);
    const textarea = document.createElement("textarea");
    expect(resolveChatPane(textarea)).toBe(pane);
    pane.remove();
  });

  it("returns null when no chat pane exists", () => {
    const textarea = document.createElement("textarea");
    expect(resolveChatPane(textarea)).toBeNull();
  });
});

describe("syncComposerHistory", () => {
  function buildEvent(init: KeyboardEventInit = {}): KeyboardEvent {
    const input = document.createElement("textarea");
    input.className = "agent-chat__composer-combobox";
    const combo = document.createElement("div");
    combo.className = "agent-chat__composer-combobox";
    combo.append(input);
    const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true, ...init });
    event.preventDefault();
    Object.defineProperty(event, "target", { value: input });
    return event;
  }

  it("requests an update when the draft state differs from the input value", () => {
    const event = buildEvent();
    const requestUpdate = vi.fn();
    const paneRequestUpdate = vi.fn();
    const pane: ChatPaneLike = {
      state: { chatMessage: "earlier message", requestUpdate },
      requestUpdate: paneRequestUpdate,
    };
    syncComposerHistory(event, () => pane);
    expect(requestUpdate).toHaveBeenCalledOnce();
    expect(paneRequestUpdate).toHaveBeenCalledOnce();
  });

  it("does nothing for keys other than ArrowUp/ArrowDown", () => {
    const event = buildEvent({ key: "Enter" });
    const requestUpdate = vi.fn();
    const pane: ChatPaneLike = { state: { chatMessage: "x", requestUpdate } };
    syncComposerHistory(event, () => pane);
    expect(requestUpdate).not.toHaveBeenCalled();
  });

  it("does nothing when a modifier key is held", () => {
    const event = buildEvent({ shiftKey: true });
    const requestUpdate = vi.fn();
    const pane: ChatPaneLike = { state: { chatMessage: "x", requestUpdate } };
    syncComposerHistory(event, () => pane);
    expect(requestUpdate).not.toHaveBeenCalled();
  });

  it("does nothing when the key was not preventDefault'd by the native handler", () => {
    const input = document.createElement("textarea");
    input.className = "agent-chat__composer-combobox";
    const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
    Object.defineProperty(event, "target", { value: input });
    const requestUpdate = vi.fn();
    const pane: ChatPaneLike = { state: { chatMessage: "x", requestUpdate } };
    syncComposerHistory(event, () => pane);
    expect(requestUpdate).not.toHaveBeenCalled();
  });
});

describe("cleanText", () => {
  function buildGroup(html: string): Element {
    const group = document.createElement("div");
    const textDiv = document.createElement("div");
    textDiv.className = "chat-text";
    textDiv.innerHTML = html;
    group.append(textDiv);
    return group;
  }

  it("extracts visible text excluding code blocks and tool cards", () => {
    const group = buildGroup(
      '<p>Hello world</p><pre>code here</pre><div class="chat-tool-card">tool output</div>',
    );
    expect(cleanText(group)).toBe("Hello world");
  });

  it("strips urls and markdown punctuation", () => {
    const group = buildGroup("<p>Check https://example.com/path *bold* `code` #tag</p>");
    expect(cleanText(group)).toBe("Check bold code tag");
  });

  it("normalizes repeated commas and semicolons", () => {
    const group = buildGroup("<p>a,,b；；c</p>");
    expect(cleanText(group)).toBe("a，b；c");
  });
});

describe("sentenceHighlights", () => {
  it("returns short text unchanged when it fits in one sentence", () => {
    expect(sentenceHighlights("Hello there")).toBe("Hello there");
  });

  it("picks at most 3 sentences", () => {
    const text = "第一句。第二句！第三句？第四句。";
    expect(sentenceHighlights(text)).toBe("第一句。第二句！第三句？");
  });

  it("stops before exceeding the overall highlight budget", () => {
    const long = "测".repeat(89) + "。";
    const result = sentenceHighlights(long + long);
    expect(result).toBe(long);
  });
});

describe("speechVersion", () => {
  it("returns short text normalized but otherwise unchanged", () => {
    expect(speechVersion("  Hello   world  ")).toBe("Hello world");
  });

  it("summarizes a long bullet list from the first 3 items", () => {
    // Each filler line is under the function's 8-char bullet-candidate
    // threshold, so it pads the text past 230 chars without being picked
    // up as a bogus leading "bullet" ahead of the real numbered items.
    const filler = Array.from({ length: 60 }, () => "占位文字").join("\n");
    const bulletLines = [
      "1. 第一个要点内容足够长不被过滤掉",
      "2. 第二个要点内容足够长不被过滤掉",
      "3. 第三个要点内容足够长不被过滤掉",
      "4. 第四个要点内容足够长不被过滤掉",
    ];
    const raw = `${filler}\n${bulletLines.join("\n")}`;
    expect(speechVersion(raw)).toBe(
      "这段有点长，碧琪只念重点：第一个要点内容足够长不被过滤掉；第二个要点内容足够长不被过滤掉；第三个要点内容足够长不被过滤掉",
    );
  });

  it("falls back to the conclusion marker when there is no bullet list", () => {
    const raw = `${"前言".repeat(150)}总结：这是结论内容。`;
    expect(speechVersion(raw)).toBe("这段有点长，碧琪只念重点：这是结论内容。");
  });
});

describe("parseBang", () => {
  it("treats a bare ! followed by non-whitespace as a command", () => {
    expect(parseBang("!ls -la")).toEqual({ kind: "command", command: "ls -la" });
  });

  it("trims trailing whitespace from the command text", () => {
    expect(parseBang("!git status  ")).toEqual({ kind: "command", command: "git status" });
  });

  it("treats !! as an escaped message, dropping one !", () => {
    expect(parseBang("!!not a command")).toEqual({ kind: "message", text: "!not a command" });
  });

  it("treats ! followed by whitespace as an ordinary message", () => {
    expect(parseBang("! hello")).toEqual({ kind: "message", text: "! hello" });
  });

  it("treats a lone ! as an ordinary message", () => {
    expect(parseBang("!")).toEqual({ kind: "message", text: "!" });
  });

  it("treats plain text with no leading ! as a message", () => {
    expect(parseBang("hello world")).toEqual({ kind: "message", text: "hello world" });
  });

  it("coerces non-string input to a string message", () => {
    expect(parseBang(undefined as unknown as string)).toEqual({ kind: "message", text: "" });
  });
});
