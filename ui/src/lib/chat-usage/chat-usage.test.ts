import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { paint, sessionTotalLine, sessionTotals, usageLine } from "./chat-usage.ts";
import type { ChatUsageMessage } from "./chat-usage.ts";

const cssPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../styles/chat-usage.css",
);

describe("usageLine", () => {
  it("returns null for missing or invalid usage", () => {
    expect(usageLine(null)).toBeNull();
    expect(usageLine(undefined)).toBeNull();
    expect(usageLine({})).toBeNull();
  });

  it("includes only present fields, in input/output/cacheRead/cacheWrite order", () => {
    expect(usageLine({ input: 12300, output: 845 })).toBe("输入 12.3k · 输出 845");
  });

  it("skips missing fields instead of showing a placeholder", () => {
    const line = usageLine({ output: 845 });
    expect(line).toBe("输出 845");
    expect(line).not.toContain("—");
  });

  it("adds a cache hit rate only once a total input figure is available", () => {
    expect(usageLine({ input: 9000, cacheRead: 1000 })).toBe("输入 9k · 缓存读 1k");
    expect(usageLine({ input: 9000, cacheRead: 1000, cacheWrite: 0 })).toBe(
      "输入 9k · 缓存读 1k (10%) · 缓存写 0",
    );
  });

  it("omits the rate when the total input figure is zero", () => {
    expect(usageLine({ input: 0, cacheRead: 0, cacheWrite: 0 })).toBe(
      "输入 0 · 缓存读 0 · 缓存写 0",
    );
  });

  it("shows cacheWrite without a rate", () => {
    expect(usageLine({ cacheWrite: 500 })).toBe("缓存写 500");
  });

  it("formats thousands and millions, trimming a trailing .0", () => {
    expect(usageLine({ input: 1000 })).toBe("输入 1k");
    expect(usageLine({ input: 1500000 })).toBe("输入 1.5M");
    expect(usageLine({ input: 42 })).toBe("输入 42");
  });
});

describe("sessionTotals", () => {
  it("returns null for a non-array", () => {
    expect(sessionTotals(null)).toBeNull();
    expect(sessionTotals(undefined)).toBeNull();
  });

  it("returns null when no assistant message carries usage", () => {
    const messages: ChatUsageMessage[] = [{ role: "user", usage: { input: 10 } }];
    expect(sessionTotals(messages)).toBeNull();
  });

  it("sums only assistant-role usage, ignoring user messages", () => {
    const messages: ChatUsageMessage[] = [
      { role: "user", usage: { input: 999 } },
      { role: "assistant", usage: { input: 100, output: 20 } },
      { role: "assistant", usage: { input: 50, output: 5 } },
    ];
    const totals = sessionTotals(messages);
    expect(totals).not.toBeNull();
    expect(totals?.input).toBe(150);
    expect(totals?.output).toBe(25);
  });

  it("keeps the cache hit rate null when no cache field was ever seen (not 0%)", () => {
    const messages: ChatUsageMessage[] = [{ role: "assistant", usage: { input: 100, output: 20 } }];
    const totals = sessionTotals(messages);
    expect(totals?.rate).toBeNull();
  });

  it("computes the cache hit rate once a cache field is seen", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 80, cacheRead: 20, cacheWrite: 0 } },
    ];
    const totals = sessionTotals(messages);
    expect(totals?.rate).toBeCloseTo(0.2);
  });
});

describe("sessionTotalLine", () => {
  it("returns null when sessionTotals is null", () => {
    expect(sessionTotalLine([])).toBeNull();
  });

  it("formats the session summary and omits the rate when absent", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 1000, output: 500 } },
    ];
    expect(sessionTotalLine(messages)).toBe("本会话 输入 1k · 输出 500");
  });

  it("includes the cache hit rate when present", () => {
    const messages: ChatUsageMessage[] = [
      { role: "assistant", usage: { input: 8000, output: 500, cacheRead: 2000, cacheWrite: 0 } },
    ];
    expect(sessionTotalLine(messages)).toBe("本会话 输入 8k · 输出 500 · 缓存命中 20%");
  });
});

// 右边圆环和它的「上下文」面板，结构照 context-compact 画的。
const RING =
  '<details class="laolao-context-viewer"><summary></summary>' +
  '<section class="laolao-context-viewer__popover"><footer class="lcv-actions"></footer></section></details>';

describe("paint chat usage controls", () => {
  beforeEach(() => {
    // Keep the synthetic pane separate from any custom elements registered by other UI tests.
    const frame = document.body.appendChild(document.createElement("iframe"));
    vi.stubGlobal("document", frame.contentDocument);
    return () => {
      vi.unstubAllGlobals();
      frame.remove();
    };
  });

  function mount() {
    const pane = document.createElement("openclaw-chat-pane");
    const meta = document.createElement("div");
    meta.className = "agent-chat__composer-meta";
    meta.innerHTML = RING;
    pane.append(meta);
    document.body.append(pane);
    return (chatMessages: ChatUsageMessage[]) => {
      Object.assign(pane, { active: true, state: { chatMessages } });
      paint();
      return meta.querySelector<HTMLButtonElement>(".pk-chat-usage-total");
    };
  }

  function mountUsageEntry(selector: string) {
    const shell = document.body.appendChild(document.createElement("openclaw-app-shell"));
    const sidebar = shell.appendChild(document.createElement("aside"));
    sidebar.className = "sidebar";
    sidebar.appendChild(document.createElement("div")).className = "laolao-session-controls";
    mount()([{ role: "assistant", usage: { input: 12 } }]);
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.isNotNull(button);
    return { shell, button };
  }

  describe.each([".pk-chat-usage-nav", ".pk-chat-usage-total"])("%s navigation", (selector) => {
    function router() {
      return {
        route: "chat",
        navigate(route: string) {
          this.route = route;
        },
      };
    }

    it("prefers the shell and calls navigate on the shell itself", () => {
      const { shell, button } = mountUsageEntry(selector);
      const context = router();
      const host = Object.assign(shell, router(), { context });
      button.click();
      expect(host.route).toBe("usage");
      expect(context.route).toBe("chat");
    });

    it("calls the context as receiver when the shell has no navigate method", () => {
      const { shell, button } = mountUsageEntry(selector);
      const context = router();
      Object.assign(shell, { context });
      button.click();
      expect(context.route).toBe("usage");
    });
  });

  it("pushes /usage and signals popstate when neither navigation API is available", () => {
    const { button } = mountUsageEntry(".pk-chat-usage-nav");
    const push = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    const onPopState = vi.fn();
    window.addEventListener("popstate", onPopState);
    try {
      button.click();
      expect(push).toHaveBeenCalledExactlyOnceWith({}, "", "/usage");
      expect(onPopState).toHaveBeenCalledTimes(1);
    } finally {
      push.mockRestore();
      window.removeEventListener("popstate", onPopState);
    }
  });

  it.each([
    [{ input: 0, output: 0 }, "本会话 输入 0 · 输出 0"],
    [{ input: 1678, output: 321, cacheRead: 0 }, "本会话 输入 1.7k · 输出 321 · 缓存命中 0%"],
    [{ input: 200, output: 56, cacheRead: 800 }, "本会话 输入 200 · 输出 56 · 缓存命中 80%"],
  ] as const)(
    "names the button with only the displayed totals and the details hint: %j",
    (usage, line) => {
      const render = mount();
      const button = render([
        { role: "user", usage: { input: 99 } },
        { role: "assistant", id: "synthetic-id", usage },
      ]);
      expect(button?.textContent).toBe(line);
      expect(button?.getAttribute("aria-label")).toBe(`${line}，点开用量页看明细`);
      expect(button?.hasAttribute("aria-live")).toBe(false);
    },
  );

  it("updates the focused button in place for a same-length change", () => {
    const render = mount();
    const button = render([{ role: "assistant", usage: { input: 123, output: 45 } }]);
    expect(button?.textContent).toBe("本会话 输入 123 · 输出 45");
    button?.focus();
    expect(render([{ role: "assistant", usage: { input: 456, output: 78 } }])).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button?.textContent).toBe("本会话 输入 456 · 输出 78");
    expect(button?.getAttribute("aria-label")).toBe("本会话 输入 456 · 输出 78，点开用量页看明细");
  });

  it("does not rewrite the button when the formatted totals stay the same", () => {
    const render = mount();
    const button = render([{ role: "assistant", usage: { input: 1678 } }]);
    assert.isNotNull(button);
    const observer = new MutationObserver(() => {});
    observer.observe(button, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    expect(render([{ role: "assistant", usage: { input: 1679 } }])).toBe(button);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it("leaves composer selection intact and removes stale totals for empty or non-assistant history", () => {
    const render = mount();
    const input = document.body.appendChild(document.createElement("textarea"));
    input.value = "draft";
    input.focus();
    input.setSelectionRange(1, 3);
    expect(render([])).toBeNull();
    expect(render([{ role: "assistant", usage: { input: 123 } }])).not.toBeNull();
    expect(render([{ role: "user", usage: { input: 456 } }])).toBeNull();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  });

  it("keeps session totals in the active pane and removes stale controls when switching to Metre", () => {
    const makePane = (active: boolean, input: number) => {
      const pane = document.createElement("openclaw-chat-pane");
      const meta = document.createElement("div");
      meta.className = "agent-chat__composer-meta";
      meta.innerHTML = RING;
      pane.append(meta);
      document.body.append(pane);
      return Object.assign(pane, {
        active,
        state: { chatMessages: [{ role: "assistant", usage: { input } }] },
      });
    };
    const first = makePane(true, 123);
    const second = makePane(false, 456);
    const nav = document.createElement("aside");
    nav.className = "sidebar";
    nav.innerHTML = '<div class="laolao-session-controls"></div>';
    document.body.append(nav);
    paint();
    expect(first.querySelector(".pk-chat-usage-total")?.textContent).toBe(
      "本会话 输入 123 · 输出 0",
    );
    expect(second.querySelector(".pk-chat-usage-total")).toBeNull();

    first.active = false;
    second.active = true;
    paint();
    expect(first.querySelector(".pk-chat-usage-total")).toBeNull();
    expect(second.querySelector(".pk-chat-usage-total")?.textContent).toBe(
      "本会话 输入 456 · 输出 0",
    );
    document.documentElement.dataset.laolaoMode = "metre";
    paint();
    expect(document.querySelector(".pk-chat-usage-total, .pk-chat-usage-nav")).toBeNull();
  });

  it("puts the session total inside the context panel so the composer gets no extra row", () => {
    const render = mount();
    const button = render([{ role: "assistant", usage: { input: 123 } }]);
    const panel = document.querySelector(".laolao-context-viewer__popover");
    expect(button?.parentElement).toBe(panel);
    expect(button?.nextElementSibling?.className).toBe("lcv-actions");
    const meta = document.querySelector(".agent-chat__composer-meta")!;
    expect([...meta.children].map((child) => child.className)).toEqual(["laolao-context-viewer"]);
  });

  it("follows the panel while it floats on the body and closes it on the way to usage", () => {
    const render = mount();
    const viewer = document.querySelector<HTMLDetailsElement & { __lcvPanel?: Element }>(
      ".laolao-context-viewer",
    )!;
    const panel = viewer.querySelector(".laolao-context-viewer__popover")!;
    viewer["__lcvPanel"] = panel;
    viewer.open = true;
    document.body.append(panel);
    render([{ role: "assistant", usage: { input: 123 } }]);
    render([{ role: "assistant", usage: { input: 456 } }]);
    const buttons = panel.querySelectorAll<HTMLButtonElement>(".pk-chat-usage-total");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("本会话 输入 456 · 输出 0");
    vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    buttons[0]?.click();
    expect(viewer.open).toBe(false);
  });

  it("matches the native exact message id and refuses ambiguous timestamp history", () => {
    const pane = document.createElement("openclaw-chat-pane");
    pane.innerHTML = `<div class="chat-thread-inner"><div class="chat-group assistant">
      <div class="chat-bubble" data-message-id="msg:assistant-id"></div>
      <div class="chat-group-footer__meta"></div></div></div>`;
    document.body.append(pane);
    Object.assign(pane, {
      active: true,
      state: { chatMessages: [{ role: "assistant", id: "assistant-id", usage: { input: 42 } }] },
    });
    paint();
    expect(pane.querySelector(".pk-chat-usage-line")?.textContent).toBe("输入 42");
    pane.querySelector(".chat-bubble")!.setAttribute("data-message-id", "msg:assistant:100:0");
    Object.assign(pane, {
      state: {
        chatMessages: [
          { role: "assistant", timestamp: 100, usage: { input: 42 } },
          { role: "assistant", timestamp: 100, usage: { input: 99 } },
        ],
      },
    });
    paint();
    expect(pane.querySelector(".pk-chat-usage-line")).toBeNull();
  });

  it("does not add the button in Metre", () => {
    document.documentElement.dataset.laolaoMode = "metre";
    const render = mount();
    expect(render([{ role: "assistant", usage: { input: 123 } }])).toBeNull();
  });
});

describe("chat-usage.css hygiene", () => {
  const css = readFileSync(cssPath, "utf8");

  it("never uses !important", () => {
    expect(css).not.toContain("!important");
  });

  it("never uses light-dark(", () => {
    expect(css).not.toContain("light-dark(");
  });
});
