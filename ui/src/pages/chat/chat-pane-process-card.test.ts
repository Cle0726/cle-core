import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatProps } from "./chat-view.ts";
import type { ProcessCardController } from "./process-card-controller.ts";

const capture = vi.hoisted(() => vi.fn<(props: ChatProps) => null>(() => null));
vi.mock("./chat-view.ts", () => ({ renderChat: capture, resetChatViewState: () => {} }));
vi.mock("./components/chat-controls.ts", () => ({ renderChatControls: () => null }));
vi.mock("../../lib/rich-math/render-markdown-math.ts", () => ({
  renderMarkdownMath: () => {},
  hasPendingMath: () => false,
}));
import "./chat-pane.ts";

afterEach(() => {
  capture.mockClear();
  localStorage.clear();
});

describe("the real chat pane process-card wiring", () => {
  it("binds its own session and forwards the live snapshot from pane.render to chat props", () => {
    const key = "agent:main:second";
    const pane = document.createElement("openclaw-chat-pane") as unknown as {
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
