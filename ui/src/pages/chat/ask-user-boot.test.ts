import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ASK_USER_GLOBAL,
  attachAskUserController,
  createAskUserBridge,
  installAskUserBridge,
  resetAskUserBridgeForTest,
} from "./ask-user-boot.ts";
import { createAskUserController } from "./ask-user-controller.ts";

const RESULT =
  '[[PINKIE_ASK_V1]]{"id":"ask-1","question":"用哪个配色？","options":[' +
  '{"label":"暖粉"},{"label":"冷蓝"}]}\n已把问题展示给用户，正在等用户选择。';

const RECORD = {
  id: "ask-2",
  question: "先做哪一步？",
  options: [{ label: "整理" }, { label: "出图" }],
};

function liveController() {
  let closed: string | null = null;
  return createAskUserController({
    getSessionKey: () => "agent:main:main",
    readClosed: () => closed,
    writeClosed: (raw) => {
      closed = raw;
    },
  });
}

afterEach(() => {
  resetAskUserBridgeForTest();
});

describe("installAskUserBridge", () => {
  it("publishes window.__laolaoAskUser with the injection's shape", () => {
    const target: Record<string, unknown> = {};
    const bridge = installAskUserBridge(target);
    expect(bridge).not.toBeNull();
    expect(target[ASK_USER_GLOBAL]).toBe(bridge);
    expect(Object.keys(target[ASK_USER_GLOBAL] as object).toSorted()).toEqual([
      "close",
      "current",
      "parseRecord",
      "show",
    ]);
  });

  it("stays inert when the legacy injection already owns the global", () => {
    const legacy = { parseRecord: vi.fn(), show: vi.fn(), close: vi.fn(), current: null };
    const target: Record<string, unknown> = { [ASK_USER_GLOBAL]: legacy };
    expect(installAskUserBridge(target)).toBeNull();
    expect(target[ASK_USER_GLOBAL]).toBe(legacy);
  });

  it("does not double-install", () => {
    const target: Record<string, unknown> = {};
    const first = installAskUserBridge(target);
    expect(installAskUserBridge(target)).toBeNull();
    expect(target[ASK_USER_GLOBAL]).toBe(first);
  });
});

describe("parseRecord", () => {
  const bridge = createAskUserBridge();

  it("parses the ask_user tool-result text laolao-native.js reads", () => {
    expect(bridge.parseRecord(RESULT)).toEqual({
      id: "ask-1",
      question: "用哪个配色？",
      options: [{ label: "暖粉" }, { label: "冷蓝" }],
    });
    expect(bridge.parseRecord(RESULT)?.question).toBe("用哪个配色？");
  });

  it("returns null like the injection for missing marker, bad JSON or < 2 options", () => {
    expect(bridge.parseRecord("普通工具结果")).toBeNull();
    expect(bridge.parseRecord(undefined)).toBeNull();
    expect(bridge.parseRecord("[[PINKIE_ASK_V1]]{oops")).toBeNull();
    expect(
      bridge.parseRecord('[[PINKIE_ASK_V1]]{"question":"q","options":[{"label":"a"}]}'),
    ).toBeNull();
  });
});

describe("show / close / current", () => {
  it("are no-ops / null before chat-pane attaches a controller", () => {
    const bridge = createAskUserBridge();
    expect(() => bridge.show(RECORD)).not.toThrow();
    expect(() => bridge.close()).not.toThrow();
    expect(bridge.current).toBeNull();
  });

  it("forward to the attached native controller", () => {
    const bridge = createAskUserBridge();
    const controller = liveController();
    attachAskUserController(controller, () => "agent:main:main");

    bridge.show(RECORD);
    expect(controller.getSnapshot().card?.record.question).toBe("先做哪一步？");
    expect(bridge.current).toEqual({ ...RECORD, sessionKey: "agent:main:main" });

    bridge.close("dismiss");
    expect(controller.getSnapshot().card).toBeNull();
    expect(bridge.current).toBeNull();
  });

  it("ignores records the injection would reject", () => {
    const bridge = createAskUserBridge();
    const controller = liveController();
    attachAskUserController(controller);
    bridge.show({ question: "q", options: [{ label: "only" }] });
    expect(controller.getSnapshot().card).toBeNull();
  });

  it("detach only clears its own controller", () => {
    const bridge = createAskUserBridge();
    const first = liveController();
    const second = liveController();
    const detachFirst = attachAskUserController(first);
    const detachSecond = attachAskUserController(second);
    detachFirst();
    bridge.show(RECORD);
    expect(second.getSnapshot().card?.record.id).toBe("ask-2");
    expect(first.getSnapshot().card).toBeNull();
    detachSecond();
    expect(bridge.current).toBeNull();
  });
});

it("never relabels a question from A as belonging to C after an A/B/C switch", () => {
  let key = "agent:main:A";
  const controller = createAskUserController({ getSessionKey: () => key });
  const bridge = createAskUserBridge();
  attachAskUserController(controller, () => key);
  bridge.show(RECORD);
  expect(bridge.current?.sessionKey).toBe(key);
  key = "agent:main:B";
  key = "agent:main:C";
  expect(bridge.current).toBeNull();
});
