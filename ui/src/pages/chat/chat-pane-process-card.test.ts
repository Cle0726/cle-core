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
