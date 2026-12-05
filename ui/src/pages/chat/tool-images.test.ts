import { describe, expect, it } from "vitest";
import {
  callIdFromMessageId,
  isOpenableThumbnail,
  stripModel,
  toolImagesRefreshDelay,
  TOOL_IMAGES_GONE_TEXT,
  TOOL_IMAGES_MAX_SHOWN,
} from "./tool-images.ts";

describe("K6-19b tool-images pure helpers", () => {
  it("keeps the injection constants", () => {
    expect(TOOL_IMAGES_MAX_SHOWN).toBe(4);
    expect(TOOL_IMAGES_GONE_TEXT).toBe("图片已不在");
  });

  it("filters out entries without a url and shows at most four", () => {
    const model = stripModel([
      { name: "a.png", url: "u1" },
      { name: "no-url" },
      null,
      { name: "b.png", url: "u2" },
    ]);
    expect(model.shown.map((s) => s.name)).toEqual(["a.png", "b.png"]);
    expect(model.more).toBe(0);
    expect(model.name).toBe("a.png");
  });

  it("reports the overflow count beyond four", () => {
    const images = Array.from({ length: 7 }, (_, i) => ({ name: `${i}.png`, url: `u${i}` }));
    const model = stripModel(images);
    expect(model.shown).toHaveLength(4);
    expect(model.more).toBe(3);
  });

  it("marks gone images and folds that into the cache key", () => {
    const model = stripModel([
      { name: "a.png", url: "u1", exists: false },
      { name: "b.png", url: "u2", exists: true },
    ]);
    expect(model.shown[0].gone).toBe(true);
    expect(model.shown[1].gone).toBe(false);
    expect(model.key).toBe("u1#gone|u2");
  });

  it("returns an empty model for non-arrays and empty input", () => {
    expect(stripModel(undefined)).toEqual({ shown: [], more: 0, name: "", key: "" });
    expect(stripModel("x")).toEqual({ shown: [], more: 0, name: "", key: "" });
    expect(stripModel([])).toEqual({ shown: [], more: 0, name: "", key: "" });
  });

  it("produces the same key for the same image set", () => {
    const images = [{ name: "a.png", url: "u1" }];
    expect(stripModel(images).key).toBe(stripModel(images).key);
  });

  it("extracts a call id from a standalone tool message id", () => {
    expect(callIdFromMessageId("tool:abc:call-123")).toBe("call-123");
    expect(callIdFromMessageId("tool:abc:call-123:extra")).toBe("call-123");
    expect(callIdFromMessageId("msg:assistant:1:2")).toBe("");
    expect(callIdFromMessageId(undefined)).toBe("");
  });

  it("maps relevant gateway events to a debounce delay", () => {
    const session = "agent:main:main";
    expect(
      toolImagesRefreshDelay(
        "agent",
        { sessionKey: session, stream: "tool", data: { phase: "start", name: "write" } },
        session,
      ),
    ).toBe(250);
    expect(
      toolImagesRefreshDelay(
        "session.tool",
        { stream: "tool", data: { phase: "result" } },
        session,
      ),
    ).toBe(400);
    expect(
      toolImagesRefreshDelay("agent", { stream: "lifecycle", data: { phase: "end" } }, session),
    ).toBe(600);
    expect(
      toolImagesRefreshDelay("agent", { stream: "lifecycle", data: { phase: "error" } }, session),
    ).toBe(600);
  });

  it("ignores other sessions, other event names and other phases", () => {
    const session = "agent:main:main";
    expect(
      toolImagesRefreshDelay(
        "agent",
        { sessionKey: "other", stream: "tool", data: { phase: "result" } },
        session,
      ),
    ).toBe(0);
    expect(
      toolImagesRefreshDelay("message", { stream: "tool", data: { phase: "result" } }, session),
    ).toBe(0);
    expect(
      toolImagesRefreshDelay(
        "agent",
        { stream: "tool", data: { phase: "start", name: "read" } },
        session,
      ),
    ).toBe(0);
    expect(toolImagesRefreshDelay("agent", null, session)).toBe(0);
  });

  it("only opens thumbnails that still have a source", () => {
    expect(isOpenableThumbnail({ hasThumbClass: true, hasSrc: true, gone: false })).toBe(true);
    expect(isOpenableThumbnail({ hasThumbClass: true, hasSrc: true, gone: true })).toBe(false);
    expect(isOpenableThumbnail({ hasThumbClass: true, hasSrc: false, gone: false })).toBe(false);
    expect(isOpenableThumbnail({ hasThumbClass: false, hasSrc: true, gone: false })).toBe(false);
  });
});
