// K6-14 phrases: pure UI-localization engine ported from
// super-pinkie ui/injections/laolao-phrases.js. Tests pin the exact-phrase and
// scoped-label rules that replaced the injected DOM rewriter in native UI.
import { describe, expect, it } from "vitest";
import {
  FAILURE_SENTINEL,
  TOOL_LABELS,
  localizedChromeValue,
  resolveToolLabel,
  scrubBrand,
  translateTextNode,
} from "./phrases.ts";

type FakeEl = {
  nodeType: number;
  tagName: string;
  dataset: Record<string, string | undefined>;
  classSet: Set<string>;
  parentElement: unknown;
  attrs: Map<string, string>;
  readonly classList: { contains: (name: string) => boolean };
  matches: (selector: string) => boolean;
  closest: (selector: string) => FakeEl | null;
  getAttribute: (name: string) => string | null;
};

const el = (tag: string, className = "", parent?: unknown): FakeEl => ({
  nodeType: 1,
  tagName: tag.toUpperCase(),
  dataset: {},
  classSet: new Set(className.split(/\s+/).filter(Boolean)),
  parentElement: parent,
  attrs: new Map<string, string>(),
  get classList() {
    return { contains: (name: string) => Boolean(this.classSet.has(name)) };
  },
  matches(selector: string) {
    return selector.split(",").some((alt) => {
      const m = /^([a-z]*)((?:\.[\w-]+)*)$/i.exec(alt.trim());
      if (!m) {
        return false;
      }
      if (m[1] && m[1].toUpperCase() !== this.tagName) {
        return false;
      }
      return m[2]
        .split(".")
        .filter(Boolean)
        .every((n) => this.classSet.has(n));
    });
  },
  closest(selector: string): FakeEl | null {
    if (this.matches(selector)) {
      return this;
    }
    const up = this.parentElement as FakeEl | undefined;
    return up ? up.closest(selector) : null;
  },
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  },
});

describe("phrases engine: exact chrome phrases and scoped labels", () => {
  it("localizes exact chrome phrases regardless of surrounding whitespace", () => {
    expect(localizedChromeValue("New messages")).toBe("有新消息");
    expect(localizedChromeValue("Search messages...")).toBe("搜索消息…");
    expect(localizedChromeValue("Gateway status: Online")).toBe("网关状态：在线");
    expect(translateTextNode("  New messages\n")).toBe("  有新消息\n");
  });

  it("keeps status and tool words English unless the element is in the scoped surface", () => {
    const status = el("span", "chat-activity-group__summary");
    const tool = el("span", "chat-tool-card", status);
    expect(localizedChromeValue("Thinking", el("span"))).toBe("Thinking");
    expect(localizedChromeValue("Thinking", status)).toBe("碧琪在转着卷卷鬃毛想呀想…");
    expect(localizedChromeValue("Tool output", el("span"))).toBe("Tool output");
    expect(localizedChromeValue("Tool output", tool)).toBe("工具结果");
  });

  it("localizes nested pagination and theme labels using their closest chrome scope", () => {
    const pagination = el("div", "data-table-pagination__info");
    expect(translateTextNode("of", el("span", "", pagination))).toBe("条，共");
    expect(translateTextNode("rows", el("span", "", pagination))).toBe("条");
    expect(translateTextNode("of", el("span"))).toBe("of");
    const toggle = el("button", "theme-mode-toggle");
    expect(localizedChromeValue("颜色模式：系统", el("span", "", toggle))).toBe("配色：跟随系统");
    expect(localizedChromeValue("颜色模式：系统", el("span"))).toBe("颜色模式：系统");
  });

  it("scrubs the brand in brand chrome but never in ordinary strings", () => {
    expect(scrubBrand("OpenClaw")).toBe("C.le.");
    expect(scrubBrand("OPENCLAW_STATE_DIR")).toBe("CLE_STATE_DIR");
    expect(scrubBrand("the word is openclaw.json")).toBe("the word is openclaw.json");
  });

  it("maps tool ids to the native Chinese tool labels", () => {
    expect(resolveToolLabel("web_search")).toBe("搜索网页");
    expect(resolveToolLabel("pinkie_session_message")).toBe("给子会话发消息");
    expect(resolveToolLabel("unknown_tool")).toBeNull();
    expect(Object.keys(TOOL_LABELS).length).toBeGreaterThan(30);
  });

  it("uses a failure notice for the reserved gateway sentinel", () => {
    expect(localizedChromeValue(FAILURE_SENTINEL)).toBe("这次模型调用失败，碧琪暂时没能完成回复。");
  });

  it("localizes dynamic narrow patterns without touching chat prose", () => {
    expect(localizedChromeValue("Message context for abc")).toBe("消息信息：abc");
    expect(localizedChromeValue("2 consecutive identical messages collapsed")).toBe(
      "连续 2 条相同消息已折叠",
    );
    expect(translateTextNode("Showing last 12 messages (3 hidden).")).toBe(
      "显示最近 12 条消息（已隐藏 3 条）",
    );
  });

  it("leaves unrelated text unchanged (protected-content filtering is the caller's job)", () => {
    expect(translateTextNode("Message from a friend")).toBe("Message from a friend");
    expect(translateTextNode("Showing 3 messages")).toBe("Showing 3 messages");
  });
});
