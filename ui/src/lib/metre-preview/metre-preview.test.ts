import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMetrePreview,
  type MetrePreviewDeps,
  type MetrePreviewMessage,
  type MacAppBrowserBridge,
  type WindowsBrowserApi,
} from "./metre-preview.ts";

function createDeps(overrides: Partial<MetrePreviewDeps> = {}): MetrePreviewDeps {
  return {
    doc: document,
    win: window,
    requestAnimationFrame: (cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb),
    cancelAnimationFrame: (id: number) => globalThis.cancelAnimationFrame(id),
    ...overrides,
  };
}

function enterMetre(): void {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
}

function buildPane(): {
  pane: HTMLElement;
  setHistory: (history: readonly MetrePreviewMessage[]) => void;
} {
  const pane = document.createElement("openclaw-chat-pane") as unknown as HTMLElement & {
    state?: { chatMessages?: readonly MetrePreviewMessage[] };
  };
  pane.setAttribute("active", "");
  document.body.append(pane);
  const setHistory = (history: readonly MetrePreviewMessage[]): void => {
    pane.state = { chatMessages: history };
  };
  return { pane, setHistory };
}

function buildGroup(pane: HTMLElement, messageId: string): HTMLElement {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  const messages = document.createElement("div");
  messages.className = "chat-group-messages";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.dataset.messageId = messageId;
  messages.append(bubble);
  const footer = document.createElement("div");
  footer.className = "chat-group-footer";
  group.append(messages, footer);
  pane.append(group);
  return group;
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-platform");
  vi.restoreAllMocks();
});

describe("normalize", () => {
  it("accepts http/https localhost URLs", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("http://localhost:5173/")?.href).toBe("http://localhost:5173/");
  });

  it("rejects non-http(s) protocols", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("ftp://localhost:21/")).toBeNull();
  });

  it("rejects an out-of-range port", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("http://localhost:99999/")).toBeNull();
  });

  it("rejects the blocked port 18789", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("http://localhost:18789/")).toBeNull();
  });

  it("normalizes 0.0.0.0 to 127.0.0.1", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("http://0.0.0.0:4000/")?.hostname).toBe("127.0.0.1");
  });

  it("returns null for an unparsable string", () => {
    const lib = createMetrePreview(createDeps());
    expect(lib.normalize("not a url")).toBeNull();
  });

  it("strips a trailing punctuation character and clears the hash", () => {
    const lib = createMetrePreview(createDeps());
    const url = lib.normalize("http://localhost:4000/path#frag。");
    expect(url?.pathname).toBe("/path");
    expect(url?.hash).toBe("");
  });

  it("rejects a loopback URL that matches the app's own origin", () => {
    const fakeWin = { location: { hostname: "localhost", port: "5173" } } as unknown as Window;
    const lib = createMetrePreview(createDeps({ win: fakeWin }));
    expect(lib.normalize("http://localhost:5173/")).toBeNull();
  });

  it("still accepts a loopback URL on a different port than the app's own origin", () => {
    const fakeWin = { location: { hostname: "localhost", port: "5173" } } as unknown as Window;
    const lib = createMetrePreview(createDeps({ win: fakeWin }));
    expect(lib.normalize("http://localhost:4000/")).not.toBeNull();
  });
});

describe("urlsFor", () => {
  it("collects URLs only from toolresult messages since the last real user turn", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "第一轮" },
      { role: "toolresult", text: "http://localhost:4000/" },
      { role: "user", text: "第二轮" },
      { role: "toolresult", text: "http://localhost:5000/" },
    ];
    expect(lib.urlsFor(history, 3).map((u) => u.href)).toEqual(["http://localhost:5000/"]);
  });

  it("skips an internal boundary message and keeps looking further back for a real user turn", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "真实这一轮" },
      { role: "user", text: "【子会话简报】不算边界" },
      { role: "toolresult", text: "http://localhost:4000/" },
    ];
    expect(lib.urlsFor(history, 2).map((u) => u.href)).toEqual(["http://localhost:4000/"]);
  });

  it("parses a 'Serving HTTP on ... port N' line from plain log text", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "go" },
      { role: "toolresult", text: "Serving HTTP on 0.0.0.0 port 8080\n" },
    ];
    expect(lib.urlsFor(history, 1).map((u) => u.href)).toEqual(["http://127.0.0.1:8080/"]);
  });

  it("dedupes repeated URLs", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "go" },
      { role: "toolresult", text: "http://localhost:4000/ 再来一次 http://localhost:4000/" },
    ];
    expect(lib.urlsFor(history, 1).map((u) => u.href)).toEqual(["http://localhost:4000/"]);
  });

  it("caps results at 3 chips", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "go" },
      {
        role: "toolresult",
        text: "http://localhost:4001/ http://localhost:4002/ http://localhost:4003/ http://localhost:4004/",
      },
    ];
    expect(lib.urlsFor(history, 1)).toHaveLength(3);
  });

  it("does not pick up a URL mentioned only in a user message", () => {
    const lib = createMetrePreview(createDeps());
    const history: MetrePreviewMessage[] = [
      { role: "user", text: "http://localhost:4000/ 别理这个" },
    ];
    expect(lib.urlsFor(history, 0)).toHaveLength(0);
  });
});

describe("paint", () => {
  it("adds a preview row with a chip for each URL in the latest assistant group", () => {
    const { pane, setHistory } = buildPane();
    // groupIndex() resolves a bubble to a history entry via the msg:<id>: convention
    // that findMessageForId expects.
    buildGroup(pane, "msg:t1:0");
    const history: MetrePreviewMessage[] = [
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "http://localhost:4000/" },
    ];
    setHistory(history);
    const lib = createMetrePreview(createDeps());
    lib.paint();
    const row = pane.querySelector(".pk-mprev-row");
    expect(row).not.toBeNull();
    expect(row?.querySelectorAll(".pk-mprev-chip")).toHaveLength(1);
  });

  it("removes a stale row once there are no more URLs for that group", () => {
    const { pane, setHistory } = buildPane();
    buildGroup(pane, "msg:t1:0");
    const history: MetrePreviewMessage[] = [
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "http://localhost:4000/" },
    ];
    setHistory(history);
    const lib = createMetrePreview(createDeps());
    lib.paint();
    expect(pane.querySelector(".pk-mprev-row")).not.toBeNull();

    setHistory([
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "没有地址了" },
    ]);
    lib.paint();
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
  });

  it("does nothing when there is no chat history yet", () => {
    const { pane } = buildPane();
    buildGroup(pane, "m1");
    const lib = createMetrePreview(createDeps());
    expect(() => lib.paint()).not.toThrow();
    expect(pane.querySelector(".pk-mprev-row")).toBeNull();
  });
});

describe("openUrl", () => {
  it("prefers the Mac app browser bridge when present", () => {
    const macAppBrowser: MacAppBrowserBridge = { postMessage: vi.fn() };
    const lib = createMetrePreview(createDeps({ macAppBrowser }));
    const outcome = lib.openUrl("http://localhost:4000/");
    expect(outcome).toBe("app-browser");
    expect(macAppBrowser.postMessage).toHaveBeenCalledWith({
      action: "open",
      url: "http://localhost:4000/",
    });
  });

  it("uses the Windows in-app browser when the platform is windows and it is available", () => {
    document.documentElement.setAttribute("data-pinkie-platform", "windows");
    const windowsApi: WindowsBrowserApi = { browser_workspace: vi.fn() };
    const lib = createMetrePreview(createDeps({ windowsApi }));
    const outcome = lib.openUrl("http://localhost:4000/");
    expect(outcome).toBe("app-browser");
    expect(windowsApi.browser_workspace).toHaveBeenCalledWith({
      action: "open",
      url: "http://localhost:4000/",
    });
  });

  it("falls back to the Windows system browser when only open_external is available", () => {
    document.documentElement.setAttribute("data-pinkie-platform", "windows");
    const windowsApi: WindowsBrowserApi = { open_external: vi.fn() };
    const lib = createMetrePreview(createDeps({ windowsApi }));
    const outcome = lib.openUrl("http://localhost:4000/");
    expect(outcome).toBe("system-browser");
    expect(windowsApi.open_external).toHaveBeenCalledWith("http://localhost:4000/");
  });

  it("falls back to a new tab when no platform bridge is available", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const lib = createMetrePreview(createDeps());
    const outcome = lib.openUrl("http://localhost:4000/");
    expect(outcome).toBe("tab");
    expect(openSpy).toHaveBeenCalledWith("http://localhost:4000/", "_blank", "noopener");
  });
});

describe("start / dispose", () => {
  it("opens a clicked preview chip through openUrl while in metre mode, preventing the default navigation", () => {
    enterMetre();
    const { pane, setHistory } = buildPane();
    const group = buildGroup(pane, "msg:t1:0");
    setHistory([
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "http://localhost:4000/" },
    ]);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const lib = createMetrePreview(createDeps());
    lib.start();
    lib.paint();

    const chip = group.querySelector(".pk-mprev-chip") as HTMLAnchorElement;
    expect(chip).not.toBeNull();
    const event = new MouseEvent("click", { button: 0, bubbles: true, cancelable: true });
    chip.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(openSpy).toHaveBeenCalledWith("http://localhost:4000/", "_blank", "noopener");
    lib.dispose();
  });

  it("ignores a modified click (e.g. ctrl/cmd-click) so the browser's own handling applies", () => {
    enterMetre();
    const { pane, setHistory } = buildPane();
    const group = buildGroup(pane, "msg:t1:0");
    setHistory([
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "http://localhost:4000/" },
    ]);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const lib = createMetrePreview(createDeps());
    lib.start();
    lib.paint();

    const chip = group.querySelector(".pk-mprev-chip") as HTMLAnchorElement;
    const event = new MouseEvent("click", {
      button: 0,
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    chip.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(openSpy).not.toHaveBeenCalled();
    lib.dispose();
  });

  it("removes every preview row and detaches listeners on dispose", () => {
    enterMetre();
    const { pane, setHistory } = buildPane();
    const group = buildGroup(pane, "msg:t1:0");
    setHistory([
      { role: "user", id: "u1", text: "go" },
      { role: "toolresult", id: "t1", text: "http://localhost:4000/" },
    ]);
    const lib = createMetrePreview(createDeps());
    lib.start();
    lib.paint();
    expect(group.querySelector(".pk-mprev-row")).not.toBeNull();

    lib.dispose();
    expect(group.querySelector(".pk-mprev-row")).toBeNull();

    // A click after dispose should no longer be intercepted (no listener left to call openUrl).
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    document.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true }));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("is idempotent: calling start twice does not double-register listeners", () => {
    const lib = createMetrePreview(createDeps());
    lib.start();
    expect(() => lib.start()).not.toThrow();
    lib.dispose();
  });

  it("is idempotent: calling dispose without start, or twice, does not throw", () => {
    const lib = createMetrePreview(createDeps());
    expect(() => lib.dispose()).not.toThrow();
    lib.start();
    lib.dispose();
    expect(() => lib.dispose()).not.toThrow();
  });
});

describe("preview observation lifetime", () => {
  it("disconnects the native watcher exactly once per start", () => {
    const disconnect = vi.fn();
    const lib = createMetrePreview(createDeps({ domWatch: { watch: () => ({ disconnect }) } }));
    lib.start();
    lib.dispose();
    lib.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("ignores old callbacks after disposal and restart even without a disconnect handle", () => {
    const callbacks: Array<() => void> = [];
    const frame = vi.fn(() => 1);
    const lib = createMetrePreview(
      createDeps({
        requestAnimationFrame: frame,
        cancelAnimationFrame: vi.fn(),
        domWatch: {
          watch: (_, callback) => {
            callbacks.push(callback);
          },
        },
      }),
    );
    lib.start();
    lib.dispose();
    callbacks[0]();
    expect(frame).not.toHaveBeenCalled();
    lib.start();
    callbacks[0]();
    expect(frame).not.toHaveBeenCalled();
    callbacks[1]();
    expect(frame).toHaveBeenCalledTimes(1);
    lib.dispose();
  });
});
