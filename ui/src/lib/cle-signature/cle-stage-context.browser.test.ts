import { describe, expect, it } from "vitest";
import { startCleStage, type CleStageTarget } from "./cle-stage-boot.ts";

describe("C.le. stage split pane context", () => {
  it.each(["agent:main:alpha", "agent:main:missing"])(
    "only decorates the selected route %s with its own messages",
    (session) => {
      const root = document.documentElement;
      root.dataset.pinkieLite = "1";
      const path = location.pathname + location.search;
      window.history.replaceState(null, "", `/chat?session=${session}`);
      function pane(key: string, count: number) {
        const node = document.createElement("openclaw-chat-pane") as HTMLElement & {
          state?: unknown;
        };
        node.state = {
          sessionKey: key,
          chatMessages: [
            { role: "user", content: "synthetic image request" },
            ...Array.from({ length: count }, () => ({
              role: "toolResult",
              content: "Background task started for image generation",
              timestamp: Date.now(),
            })),
          ],
        };
        node.innerHTML =
          '<div class="chat-thread-inner"><div class="chat-group chat-group--process"><details class="pinkie-process"><summary class="pinkie-process__summary"><span class="pinkie-process__meta">已完成</span></summary><div class="pinkie-process__rows"></div></details></div></div>';
        document.body.append(node);
        return node;
      }
      const foreign = pane("agent:main:beta", 2);
      const selected = pane("agent:main:alpha", 1);
      const target: CleStageTarget = {
        document,
        location: window.location,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const controller = startCleStage(target, { loadThree: async () => null });
      try {
        controller!.scan();
        expect(foreign.querySelector(".cle-status")).toBeNull();
        if (session === "agent:main:alpha") {
          expect(selected.querySelector(".cle-status")?.textContent).toContain("已发起 1 张");
        } else {
          expect(selected.querySelector(".cle-status")).toBeNull();
        }
      } finally {
        controller?.dispose();
        foreign.remove();
        selected.remove();
        window.history.replaceState(null, "", path);
        delete root.dataset.pinkieLite;
      }
    },
  );
});
