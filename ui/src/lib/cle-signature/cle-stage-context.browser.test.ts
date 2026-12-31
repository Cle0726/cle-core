import { describe, expect, it, vi } from "vitest";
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
      const history = selected.querySelector(".chat-group")!;
      history.before(...Array.from({ length: 39 }, () => history.cloneNode(true)));
      const target: CleStageTarget = {
        document,
        location: window.location,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const controller = startCleStage(target, { loadThree: async () => null });
      const queries = vi.spyOn(selected, "querySelectorAll");
      try {
        controller!.scan();
        expect(foreign.querySelector(".cle-status")).toBeNull();
        if (session === "agent:main:alpha") {
          expect(
            queries.mock.calls.filter(
              ([selector]) => selector === ".chat-group--process details.pinkie-process",
            ),
          ).toHaveLength(1);
          const labels = selected.querySelectorAll(".cle-status");
          expect(labels).toHaveLength(40);
          expect(labels[0].textContent).not.toContain("已发起");
          expect(labels[39].textContent).toContain("已发起 1 张");
          const mutations = new MutationObserver(() => {});
          mutations.observe(selected, { subtree: true, attributes: true, childList: true });
          controller!.scan();
          const changes = mutations.takeRecords();
          mutations.disconnect();
          expect(changes).toEqual([]);
        } else {
          expect(selected.querySelector(".cle-status")).toBeNull();
        }
      } finally {
        queries.mockRestore();
        controller?.dispose();
        foreign.remove();
        selected.remove();
        window.history.replaceState(null, "", path);
        delete root.dataset.pinkieLite;
      }
    },
  );
});

it("coalesces command label updates without reading layout and re-arms after animation", () => {
  const group = document.createElement("div");
  group.className = "chat-group chat-group--process";
  group.innerHTML =
    '<details class="pinkie-process" data-live="1"><summary class="pinkie-process__summary"></summary><div class="pinkie-process__rows"></div></details>';
  document.body.append(group);
  const rows = group.querySelector(".pinkie-process__rows")!;
  const controller = startCleStage(
    {
      document,
      location: window.location,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    { loadThree: async () => null },
  );
  const append = () => {
    rows.insertAdjacentHTML(
      "beforeend",
      '<div class="chat-group tool"><button class="chat-tool-msg-summary" data-tool-kind="exec">pwd</button></div>',
    );
    controller!.scan();
  };
  try {
    append();
    const button = rows.querySelector(".cle-run")!;
    const layout = vi.fn(() => 0);
    Object.defineProperty(button, "offsetWidth", { get: layout });
    append();
    append();
    expect(layout).not.toHaveBeenCalled();
    expect(button.hasAttribute("data-bump")).toBe(true);
    const label = button.querySelector("b")!;
    label.dispatchEvent(new Event("animationend"));
    expect(button.hasAttribute("data-bump")).toBe(false);
    append();
    expect(button.hasAttribute("data-bump")).toBe(true);
    label.dispatchEvent(new Event("animationcancel"));
    expect(button.hasAttribute("data-bump")).toBe(false);
  } finally {
    controller?.dispose();
    group.remove();
  }
});

it("clears data-bump when an active command run folds into the single-line summary", () => {
  const root = document.createElement("div");
  root.className = "chat-thread-inner";
  root.innerHTML =
    '<div class="chat-group chat-group--process"><details class="pinkie-process" open data-live="1"><summary class="pinkie-process__summary"></summary><div class="pinkie-process__rows"></div></details></div>';
  document.body.append(root);
  const rows = root.querySelector(".pinkie-process__rows")!;
  const controller = startCleStage(
    {
      document,
      location: window.location,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    { loadThree: async () => null },
  )!;
  try {
    controller.handleGatewayEvent({
      event: "agent",
      payload: { stream: "lifecycle", data: { phase: "start" } },
    });
    for (let i = 0; i < 2; i++) {
      rows.insertAdjacentHTML(
        "beforeend",
        `<div class="chat-group tool" data-message-id="tool:fixture:run-${i}"><button class="chat-tool-msg-summary" data-tool-kind="exec">pwd</button></div>`,
      );
      controller.scan();
    }
    const button = rows.querySelector(".cle-run")!;
    expect(button.hasAttribute("data-bump")).toBe(true);
    controller.handleGatewayEvent({
      event: "agent",
      payload: {
        stream: "tool",
        data: { phase: "start", name: "exec", toolCallId: "run-1", args: { command: "pwd" } },
      },
    });
    controller.scan();
    expect(button.hasAttribute("data-current-step")).toBe(true);
    expect(button.hasAttribute("data-bump")).toBe(false);
  } finally {
    controller.dispose();
    root.remove();
  }
});

it.each(["main", "learning", "thinking", "project", "unrestricted", "metre"])(
  "shows the purpose, elapsed time, details and a persistent failure in %s",
  (mode) => {
    const root = document.createElement("div");
    root.className = "chat-thread-inner";
    root.innerHTML =
      '<div class="chat-group chat-group--process"><details class="pinkie-process" open data-live="1"><summary class="pinkie-process__summary"></summary><div class="pinkie-process__rows"><div class="chat-group tool" data-message-id="tool:fixture:inspect"><button class="chat-tool-msg-summary">执行命令</button></div></div></details></div>';
    document.body.append(root);
    const sessionKey = "agent:" + mode + ":intent";
    const saved = location.pathname + location.search;
    history.replaceState(null, "", "/chat?session=" + sessionKey);
    const controller = startCleStage(
      {
        document,
        location: window.location,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      { loadThree: async () => null },
    )!;
    const summary = root.querySelector("summary")!;
    const event = (stream: string, data: Record<string, unknown>) => {
      controller.handleGatewayEvent({ event: "agent", payload: { stream, sessionKey, data } });
      controller.scan();
    };
    try {
      event("lifecycle", { phase: "start" });
      event("tool", {
        phase: "start",
        name: "plugin_inspect",
        toolCallId: "inspect",
        args: { command: "python3 check.py", pinkieStatus: "正在核对安装包。" },
      });
      expect(summary.querySelector("b")?.textContent).toBe("正在核对安装包");
      expect(summary.textContent).not.toContain("python3");
      expect(summary.getAttribute("aria-expanded")).toBe("false");
      summary.click();
      expect(summary.getAttribute("aria-expanded")).toBe("true");
      expect(root.querySelector(".cle-args")?.textContent).toBe("python3 check.py");
      summary.click();
      event("tool", { phase: "result", toolCallId: "inspect", isError: true });
      event("lifecycle", { phase: "end" });
      expect(root.querySelector(".cle-run")?.textContent).toContain("1 步未成功");
      expect(root.querySelector(".cle-run")?.hasAttribute("data-current-step")).toBe(false);
      expect(summary.hasAttribute("aria-expanded")).toBe(false);
    } finally {
      controller.dispose();
      root.remove();
      history.replaceState(null, "", saved);
    }
  },
);
