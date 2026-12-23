// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installToolKind, rowCallId } from "./tool-kind-bridge.ts";

function pane(messages: unknown[]) {
  const node = document.createElement("openclaw-chat-pane");
  Object.assign(node, { state: { chatMessages: messages } });
  document.body.append(node);
  return node;
}
function row(parent: Element, id: string) {
  const wrapper = document.createElement("div");
  wrapper.dataset.messageId = id;
  const button = document.createElement("button");
  wrapper.append(button);
  parent.append(wrapper);
  return button;
}

afterEach(() => document.body.replaceChildren());
describe("tool-kind consumer compatibility", () => {
  it("keeps the first owner; the native bridge has all legacy members", () => {
    const legacy = { rowCallId: () => "legacy" };
    const target = { __pinkieToolKind: legacy };
    installToolKind(target);
    expect(Reflect.get(target, "__pinkieToolKind")).toBe(legacy);
    const native = {};
    installToolKind(native);
    const first = Reflect.get(native, "__pinkieToolKind");
    expect(first).toMatchObject({
      KINDS: expect.any(Array),
      ING: expect.any(Object),
      DONE: expect.any(Object),
      GIT_ING: expect.any(Object),
      IMAGE_EXT: expect.any(RegExp),
      ofCommand: expect.any(Function),
      gitSub: expect.any(Function),
      refine: expect.any(Function),
      ing: expect.any(Function),
      done: expect.any(Function),
      runKind: expect.any(Function),
      baseName: expect.any(Function),
      isImagePath: expect.any(Function),
      rowCallId,
    });
    installToolKind(native);
    expect(Reflect.get(native, "__pinkieToolKind")).toBe(first);
  });

  it("resolves the original mixed content index in the row's own pane, including nested splits", () => {
    const message = (id: string) => ({
      id: "a",
      role: "assistant",
      content: [
        { type: "text", text: "note" },
        { type: "tool_use", id },
        { type: "tool_result", toolCallId: id },
      ],
    });
    pane([message("wrong")]);
    const right = pane([message("right")]);
    expect(rowCallId(row(right, "msg:a:timeline:tool:1:timeline:result:9"))).toBe("right");
    expect(rowCallId(row(right, "msg:a:timeline:result:2"))).toBe("right");
    expect(rowCallId(row(right, "msg:a:timeline:tool:0"))).toBe("");
    expect(rowCallId(row(right, "msg:a:timeline:tool:fallback:0"))).toBe("");
    expect(rowCallId(row(document.body, "msg:a:timeline:tool:1"))).toBe("");
    expect(rowCallId(row(right, "tool:session:standalone"))).toBe("standalone");
  });

  it("supports single-call fallback and timestamp keys, but never guesses ambiguous records", () => {
    const msg = {
      role: "assistant",
      timestamp: 41,
      toolCallId: "fallback",
      id: "dup",
      content: [],
    };
    const root = pane([{}, msg]);
    expect(rowCallId(row(root, "msg:assistant:41:1:timeline:tool:fallback:0"))).toBe("fallback");
    expect(rowCallId(row(root, "msg:assistant:41:1:timeline:tool:fallback:1"))).toBe("");
    Object.assign(root, { state: { chatMessages: [msg, msg] } });
    expect(rowCallId(row(root, "msg:dup:timeline:tool:fallback:0"))).toBe("");
    expect(rowCallId(row(root, "msg:assistant:41:9:timeline:tool:fallback:0"))).toBe("");
  });
});

describe("tool-kind early boot for historical tool-image rows", () => {
  const steps = import.meta.glob("../../boot/215-tool-kind.ts", { eager: true });
  it("publishes the row resolver before lazy chat/tool modules are imported", () => {
    const target = window as unknown as Record<string, unknown>;
    const previous = target["__pinkieToolKind"];
    delete target["__pinkieToolKind"];
    try {
      const step = steps["../../boot/215-tool-kind.ts"] as { install?: () => void } | undefined;
      expect(typeof step?.install).toBe("function");
      step?.install?.();
      const api = target["__pinkieToolKind"] as { rowCallId: typeof rowCallId };
      const message = {
        role: "assistant",
        id: "historical",
        content: [
          { type: "text", text: "fixture" },
          { type: "toolCall", id: "picture-1", name: "read", arguments: {} },
          { type: "toolCall", id: "picture-2", name: "read", arguments: {} },
        ],
      };
      const root = pane([message]);
      expect(api.rowCallId(row(root, "msg:historical:timeline:tool:1"))).toBe("picture-1");
      expect(api.rowCallId(row(root, "msg:historical:timeline:tool:2"))).toBe("picture-2");
      expect(api.rowCallId(row(root, "msg:historical:timeline:tool:0"))).toBe("");
      const other = pane([
        {
          ...message,
          content: [{ type: "toolCall", id: "other-pane", name: "read", arguments: {} }],
        },
      ]);
      expect(api.rowCallId(row(other, "msg:historical:timeline:tool:0"))).toBe("other-pane");
      expect(api.rowCallId(row(root, "tool:read:standalone-picture"))).toBe("standalone-picture");
    } finally {
      if (previous === undefined) {
        delete target["__pinkieToolKind"];
      } else {
        target["__pinkieToolKind"] = previous;
      }
    }
  });
});
