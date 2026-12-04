// K6-18 settings family: pure helpers ported from laolao-memory.js.
import { describe, expect, it } from "vitest";
import {
  formatTags,
  kindLabel,
  listStatus,
  memoryPayload,
  modeLabel,
  panelTitle,
  parseTags,
} from "./memory-panel.ts";

describe("labels", () => {
  it("uses the injection wording for known modes and kinds", () => {
    expect(modeLabel("chat")).toBe("唠嗑模式");
    expect(modeLabel("project")).toBe("项目模式");
    expect(modeLabel("unknown")).toBe("当前模式");
    expect(modeLabel(null)).toBe("当前模式");
    expect(kindLabel("preference")).toBe("偏好");
    expect(kindLabel("weird")).toBe("weird");
  });

  it("gives Metre its own title and subtitle", () => {
    expect(panelTitle("metre")).toEqual({
      title: "Metre · 长期记忆",
      subtitle: "只在 Metre 中保存和使用",
    });
    expect(panelTitle("chat")).toEqual({
      title: "唠嗑模式 · 记忆匣",
      subtitle: "物理独立保存，不会串到其他模式",
    });
  });

  it("adds the project-only note to the status line", () => {
    expect(listStatus(3, "project")).toBe("3 条记忆 · 当前项目独立");
    expect(listStatus(0, "chat")).toBe("0 条记忆");
  });
});

describe("tags", () => {
  it("splits on any comma or semicolon variant and drops blanks", () => {
    expect(parseTags("甲，乙, 丙 ; 丁；")).toEqual(["甲", "乙", "丙", "丁"]);
    expect(parseTags("  ")).toEqual([]);
    expect(parseTags(null)).toEqual([]);
  });

  it("round-trips through the editable field with Chinese commas", () => {
    expect(formatTags(["a", "b"])).toBe("a，b");
    expect(formatTags(parseTags("a, b"))).toBe("a，b");
    expect(formatTags(undefined)).toBe("");
  });
});

describe("memoryPayload", () => {
  const editor = { kind: "preference", key: "", text: "remember me", tags: "a, b", pinned: true };

  it("builds the remember payload with parsed tags and session key", () => {
    expect(memoryPayload(editor, "agent:chat:s1")).toEqual({
      sessionKey: "agent:chat:s1",
      id: undefined,
      kind: "preference",
      key: "",
      text: "remember me",
      tags: ["a", "b"],
      pinned: true,
    });
  });

  it("keeps the original key when editing with an empty key field", () => {
    expect(memoryPayload(editor, "agent:chat:s1", { id: "m1", key: "stable-key" })).toMatchObject({
      id: "m1",
      key: "stable-key",
    });
  });

  it("does not overwrite a newly typed key", () => {
    expect(memoryPayload({ ...editor, key: "new-key" }, "s", { id: "m1", key: "old" }).key).toBe(
      "new-key",
    );
  });
});
