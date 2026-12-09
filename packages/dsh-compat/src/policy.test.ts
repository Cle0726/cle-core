// Tests the compatibility layer's accept/refuse policy helpers.
import { describe, expect, it } from "vitest";
import {
  ALLOWED_SERVICES,
  categorizeEvent,
  categorizeService,
  categoryLabel,
  CORDIS_BUILTIN_SERVICES,
  DEFAULT_DENIED_AGENTS,
  describeRefusedEvent,
  describeRefusedService,
  isAgentAllowed,
  isAllowedService,
} from "./policy.js";

describe("service allow-list", () => {
  it("accepts exactly the four allowed host services", () => {
    expect([...ALLOWED_SERVICES]).toEqual(["tools", "credentials", "fs", "web"]);
    for (const name of ALLOWED_SERVICES) {
      expect(isAllowedService(name)).toBe(true);
    }
  });

  it("rejects other services, including Cordis builtins", () => {
    expect(isAllowedService("llm")).toBe(false);
    expect(isAllowedService("Tools")).toBe(false);
    expect(isAllowedService("")).toBe(false);
    for (const name of CORDIS_BUILTIN_SERVICES) {
      expect(isAllowedService(name)).toBe(false);
    }
  });
});

describe("categorizeService", () => {
  it.each([
    ["llm", "model"],
    ["deepseekAccount", "model"],
    ["agentLoop", "loop"],
    ["systemPrompt", "loop"],
    ["sessions", "session"],
    ["workspaces", "session"],
    ["slots", "ui"],
    ["webServer", "ui"],
    ["shell", "exec"],
    ["sandboxPolicy", "exec"],
  ])("%s -> %s", (name, category) => {
    expect(categorizeService(name)).toBe(category);
  });

  it("treats tui*/ui* prefixed names as ui", () => {
    expect(categorizeService("tuiPanel")).toBe("ui");
    expect(categorizeService("uiAnything")).toBe("ui");
  });

  it("falls back to other for unknown services", () => {
    expect(categorizeService("somethingNew")).toBe("other");
  });
});

describe("categoryLabel and refusal descriptions", () => {
  it("returns a readable label per category", () => {
    expect(categoryLabel("model")).toBe("模型接入");
    expect(categoryLabel("loop")).toBe("对话主循环 / 系统提示词");
    expect(categoryLabel("session")).toBe("会话记录");
    expect(categoryLabel("ui")).toBe("界面");
    expect(categoryLabel("exec")).toBe("执行命令 / 沙盒");
    expect(categoryLabel("other")).toBe("兼容层没有提供的宿主服务");
  });

  it("describes a refused service with its category", () => {
    expect(describeRefusedService("llm")).toBe(
      "需要宿主服务「llm」（模型接入）：兼容层只支持工具类插件，不提供这项服务。",
    );
    expect(describeRefusedService("mystery")).toContain("（兼容层没有提供的宿主服务）");
  });

  it("describes a refused event with its category", () => {
    expect(describeRefusedEvent("llm/stream", "model")).toBe(
      "监听宿主事件「llm/stream」：会介入模型接入，兼容层只支持工具类插件。",
    );
  });
});

describe("categorizeEvent", () => {
  it.each([
    ["agent/start", "loop"],
    ["system-prompt/build", "loop"],
    ["tools/pre-execute", "loop"],
    ["tools/execute", "loop"],
    ["tools/post-execute", "loop"],
    ["llm/chunk", "model"],
    ["session/open", "session"],
    ["webserver/request", "ui"],
  ])("%s -> %s", (event, category) => {
    expect(categorizeEvent(event)).toBe(category);
  });

  it("returns undefined for events that are not refused", () => {
    expect(categorizeEvent("tools/register")).toBeUndefined();
    expect(categorizeEvent("ready")).toBeUndefined();
    expect(categorizeEvent("")).toBeUndefined();
  });
});

describe("isAgentAllowed", () => {
  it("lists unrestricted and metre as default-denied", () => {
    expect([...DEFAULT_DENIED_AGENTS]).toEqual(["unrestricted", "metre"]);
  });

  it("allows ordinary and unknown agents regardless of the allow list", () => {
    expect(isAgentAllowed("coder", [])).toBe(true);
    expect(isAgentAllowed(undefined, [])).toBe(true);
    expect(isAgentAllowed("", [])).toBe(true);
  });

  it("denies default-denied agents unless opted in", () => {
    expect(isAgentAllowed("unrestricted", [])).toBe(false);
    expect(isAgentAllowed("metre", ["unrestricted"])).toBe(false);
    expect(isAgentAllowed("metre", ["metre"])).toBe(true);
  });

  it("normalizes case and whitespace on the agent id and case on the allow list", () => {
    expect(isAgentAllowed("  Metre ", ["METRE"])).toBe(true);
    expect(isAgentAllowed("UNRESTRICTED", [])).toBe(false);
  });
});
