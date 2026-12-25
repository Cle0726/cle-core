import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatProps } from "./chat-view.ts";
import type { createMessageActionsRuntime } from "./message-actions-runtime.ts";
import type { ProcessCardController } from "./process-card-controller.ts";
import type { SideBySideController } from "./side-by-side-controller.ts";

const capture = vi.hoisted(() => vi.fn<(props: ChatProps) => null>(() => null));
const captureMessageActionOptions = vi.hoisted(() =>
  vi.fn<(options: Parameters<typeof createMessageActionsRuntime>[0]) => void>(),
);
vi.mock("./message-actions-runtime.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("./message-actions-runtime.ts")>();
  return {
    ...real,
    createMessageActionsRuntime: (options: Parameters<typeof createMessageActionsRuntime>[0]) => {
      captureMessageActionOptions(options);
      return real.createMessageActionsRuntime(options);
    },
  };
});
vi.mock("./chat-view.ts", () => ({ renderChat: capture, resetChatViewState: () => {} }));
vi.mock("./components/chat-controls.ts", () => ({ renderChatControls: () => null }));
vi.mock("../../lib/rich-math/render-markdown-math.ts", () => ({
  renderMarkdownMath: () => {},
  hasPendingMath: () => false,
}));

// unit tests run with isolate: false, so an earlier file in this worker may have
// already evaluated chat-pane.ts (and with it chat-view.ts / chat-controls.ts),
// which defeats the vi.mock calls above. Re-evaluate the pane graph here; the
// fresh class is registered under the real tag while it is still free and under
// a private tag once an earlier file already took it (chat-pane.ts:1982-1984
// only defines "openclaw-chat-pane" while that tag is free).
const realGet = customElements.get.bind(customElements);
const realDefine = customElements.define.bind(customElements);
let paneCtor: CustomElementConstructor | undefined;
const getSpy = vi
  .spyOn(customElements, "get")
  .mockImplementation((name: string) =>
    name === "openclaw-chat-pane" ? undefined : realGet(name),
  );
const defineSpy = vi
  .spyOn(customElements, "define")
  .mockImplementation((name: string, ctor: CustomElementConstructor) => {
    if (name === "openclaw-chat-pane") {
      paneCtor = ctor;
      return;
    }
    if (!realGet(name)) {
      realDefine(name, ctor);
    }
  });
vi.resetModules();
await import("./chat-pane.ts");
getSpy.mockRestore();
defineSpy.mockRestore();
if (!paneCtor) {
  throw new Error("the freshly evaluated chat-pane.ts did not define openclaw-chat-pane");
}
const PANE_TAG = realGet("openclaw-chat-pane")
  ? "openclaw-chat-pane-process-card"
  : "openclaw-chat-pane";
realDefine(PANE_TAG, paneCtor);

afterEach(() => {
  capture.mockClear();
  captureMessageActionOptions.mockClear();
  localStorage.clear();
});

describe("the real chat pane process-card wiring", () => {
  it("binds its own session and forwards the live snapshot from pane.render to chat props", () => {
    const key = "agent:main:second";
    const pane = document.createElement(PANE_TAG) as unknown as {
      active: boolean;
      state: Record<string, unknown>;
      context: unknown;
      render(): unknown;
      processCardController: ProcessCardController;
      startPaneProcessCards(): ProcessCardController;
    };
    pane.active = true;
    pane.context = { gateway: { snapshot: {} }, agents: { state: {} } };
    pane.state = {
      sessionKey: key,
      chatRunId: null,
      connected: false,
      settings: {},
      sessions: { state: {} },
      chatModelSwitchPromises: {},
      // createPageState always seeds an array; a shared worker can render the real controls.
      chatModelCatalog: [],
      chatMessages: [],
      chatQueue: [],
      chatAttachments: [],
    };
    const controller = pane.startPaneProcessCards();
    pane.processCardController = controller;
    try {
      const emit = (stream: string, data: Record<string, unknown>) =>
        controller.handleGatewayEvent("agent", { sessionKey: key, runId: "r2", stream, data });
      emit("lifecycle", { phase: "start" });
      emit("thinking", { delta: "belongs to the second pane" });
      emit("tool", { phase: "start", name: "read" });
      pane.render();
      const lookup = capture.mock.lastCall?.[0].getProcessSnapshot;
      const own = lookup?.(`pinkie:process:${key}:run:r2`);
      expect(own?.episodes[0].text).toBe("belongs to the second pane");
      expect(own?.statusState).toBe("working");
      const other = lookup?.("pinkie:process:agent:main:other:run:r2");
      expect(other?.episodes).toHaveLength(0);
      expect(other?.statusState).toBe("");
    } finally {
      controller.dispose();
    }
  });
});

describe("the real chat pane message action wiring", () => {
  it("protects active comparisons and scrolls the reloaded message in its owning pane", async () => {
    const key = "agent:main:message-actions";
    const pane = document.createElement(PANE_TAG) as HTMLElement & {
      active: boolean;
      state: { sessionKey: string; chatMessages: unknown[] };
      render(): unknown;
      updateComplete: Promise<boolean>;
      sideBySideController: SideBySideController;
    };
    const subscribe = () => () => {};
    Object.assign(pane, {
      context: {
        basePath: "",
        config: {
          current: { assistantIdentity: { name: "Pinkie" }, localMediaPreviewRoots: [] },
          subscribe,
        },
        agentSelection: { state: { selectedId: "main" } },
        agents: { state: { agentsList: { agents: [] } } },
        sessions: { state: { modelOverrides: {}, deletedSessions: [], result: null }, subscribe },
        gateway: {
          snapshot: { connected: false, client: null, hello: null },
          subscribe,
          subscribeEvents: subscribe,
        },
      },
    });
    const outside = document.createElement("div");
    const message = () => {
      const node = document.createElement("div");
      node.className = "chat-bubble";
      node.dataset.messageId = "msg:user:1000:0";
      node.scrollIntoView = vi.fn();
      return node;
    };
    const own = message();
    const other = message();
    outside.append(other);
    document.body.append(outside, pane);
    try {
      await pane.updateComplete;
      const state = pane.state;
      state.sessionKey = key;
      state.chatMessages = [
        { role: "user", timestamp: 1000, content: "synthetic", __openclaw: { id: "entry" } },
      ];
      const options = captureMessageActionOptions.mock.lastCall?.[0];
      expect(options).toBeDefined();
      const controller = pane.sideBySideController;
      vi.spyOn(controller, "isLegacyActive").mockReturnValue(false);
      const active = vi
        .spyOn(controller, "active")
        .mockImplementation((selected) => selected === key);
      expect(options?.busy()).toBe(true);
      pane.render();
      expect(capture.mock.lastCall?.[0].isPaneBusy).toBe(true);
      const request = vi.fn(async () => ({ ok: true }));
      Object.assign(state, { client: { request } });
      expect(
        await capture.mock.lastCall?.[0].onEditMessage?.({
          messageKey: "msg:entry",
          entryId: "entry",
          text: "changed",
        }),
      ).toBe(false);
      expect(request).not.toHaveBeenCalled();
      Object.assign(state, { client: null });
      active.mockReturnValue(false);
      expect(options?.busy()).toBe(false);
      pane.render();
      expect(capture.mock.lastCall?.[0].isPaneBusy).toBe(false);
      const editFromOldRender = capture.mock.lastCall?.[0].onEditMessage;
      pane.append(own);
      expect(options?.focus).toBeTypeOf("function");
      options?.focus?.(key, "entry", () => true);
      await vi.waitFor(() => expect(own.scrollIntoView).toHaveBeenCalledOnce());
      expect(other.scrollIntoView).not.toHaveBeenCalled();
      options?.focus?.(key, "entry", () => true);
      state.sessionKey = "agent:main:other";
      Object.assign(state, { client: { request } });
      expect(
        await editFromOldRender?.({ messageKey: "msg:entry", entryId: "entry", text: "stale" }),
      ).toBe(false);
      expect(request).not.toHaveBeenCalled();
      Object.assign(state, { client: null });
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      expect(own.scrollIntoView).toHaveBeenCalledOnce();
      pane.remove();
      expect(options?.busy()).toBe(true);
    } finally {
      pane.remove();
      outside.remove();
      vi.restoreAllMocks();
    }
  });
});
