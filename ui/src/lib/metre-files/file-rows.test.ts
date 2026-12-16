// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installMetreFileRows } from "./file-rows.ts";
import type { MetreHistoryItem } from "./index.ts";

const call = (path: string, name = "read") => ({ type: "toolCall", name, arguments: { path } });
function fixture() {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML =
    '<openclaw-chat-pane></openclaw-chat-pane><openclaw-chat-pane active><div class="chat-group assistant"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="first"></div><div class="chat-bubble" data-message-id="last"></div></div><footer class="chat-group-footer"></footer></div></openclaw-chat-pane>';
  const history: MetreHistoryItem[] = [
    { role: "assistant", content: [call("/p/a"), call("/p/b", "write")] },
  ];
  const pane = Object.assign(document.querySelector("[active]")!, {
    state: { sessionKey: "s", chatMessages: history },
  });
  const bench = {
    state: { root: "/p" },
    show: vi.fn(async () => true),
    rel: (p: string) => p.slice(3),
    open: vi.fn(),
    diff: vi.fn(),
  };
  const host = {
    document,
    Pinkie: {},
    __pinkieMessageActions: { historyItem: (id: string) => (id === "last" ? history[0] : null) },
    __pinkieWorkbench: bench,
  };
  const api = installMetreFileRows(host)!;
  api.paint();
  const chips = () => Array.from(pane.querySelectorAll<HTMLButtonElement>("button"));
  return { api, host, history, pane, bench, chips };
}
afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.useRealTimers();
});

it("ignores unavailable or occupied hosts", () => {
  expect(installMetreFileRows({})).toBeUndefined();
  expect(installMetreFileRows({ document, Pinkie: Object.freeze({}) })).toBeUndefined();
  const { host, api } = fixture();
  expect(installMetreFileRows(host)).toBeUndefined();
  expect(host.Pinkie).toEqual({ metreFileRows: api });
});
it("preserves focused buttons and clears stale rows on history loss", () => {
  const { pane, api, chips, history, bench } = fixture();
  expect(pane.querySelector("footer")?.previousElementSibling?.getAttribute("aria-label")).toBe(
    "这一轮的文件",
  );
  const first = chips()[0];
  first.focus();
  api.paint();
  expect(document.activeElement).toBe(first);
  expect(bench.show).not.toHaveBeenCalled();
  history.length = 0;
  api.paint();
  expect(chips()).toHaveLength(0);
});
it("handles delimiter paths, overflow and a missing footer", () => {
  const { api, chips, history, pane } = fixture();
  pane.querySelector("footer")?.remove();
  pane.querySelector(".pk-mfile-row")?.remove();
  history[0].content = [call("/p/a|*/p/b")];
  api.paint();
  expect(pane.querySelector(".chat-group-messages .pk-mfile-row")).toBeTruthy();
  history[0].content = [call("/p/a"), call("/p/b", "edit")];
  api.paint();
  expect(chips()).toHaveLength(2);
  history[0].content = Array.from({ length: 8 }, (_, i) => call("/p/" + i));
  api.paint();
  expect(chips()).toHaveLength(6);
  expect(pane.querySelector(".pk-mfile-row__more")?.textContent).toBe("还有 2 个");
});
it("coalesces pending clicks and routes writes to diff", async () => {
  const { api, chips, bench } = fixture();
  const [read, write] = chips();
  await Promise.all([api.openChip(read), api.openChip(read)]);
  expect(bench.open).toHaveBeenCalledExactlyOnceWith("a", { pinned: true });
  expect(await api.openChip(write)).toBe("diff");
  expect(bench.diff).toHaveBeenCalledWith("b");
  Reflect.deleteProperty(bench, "diff");
  expect(await api.openChip(write)).toBe("open");
});
it.each(["session", "project", "pane", "mode", "removed", "workbench"])(
  "cancels after a change to %s while showing",
  async (change) => {
    const { api, chips, bench, pane, host } = fixture();
    const task = api.openChip(chips()[1]);
    switch (change) {
      case "session":
        pane.state.sessionKey = "other";
        break;
      case "project":
        bench.state.root = "/new";
        break;
      case "pane":
        pane.removeAttribute("active");
        break;
      case "mode":
        document.documentElement.removeAttribute("data-laolao-mode");
        break;
      case "removed":
        chips()[1].remove();
        break;
      case "workbench":
        Object.assign(host, { __pinkieWorkbench: { ...bench } });
        break;
    }
    expect(await task).toBe("stale");
    expect(bench.diff).not.toHaveBeenCalled();
  },
);
it("renews a single live notice after failures and allows retry", async () => {
  vi.useFakeTimers();
  const { api, chips, bench, pane } = fixture();
  bench.show.mockResolvedValueOnce(false);
  expect(await api.openChip(chips()[0])).toBe("unavailable");
  vi.advanceTimersByTime(3000);
  bench.diff.mockRejectedValueOnce(new Error("offline"));
  expect(await api.openChip(chips()[1])).toBe("unavailable");
  vi.advanceTimersByTime(1000);
  expect(pane.querySelectorAll('[role="status"]')).toHaveLength(1);
  vi.advanceTimersByTime(3000);
  expect(pane.querySelector('[role="status"]')).toBeNull();
  expect(await api.openChip(chips()[1])).toBe("diff");
});

it("rejects a previous session's button before repaint even when files match", async () => {
  const { api, chips, bench, pane } = fixture();
  const old = chips()[0];
  pane.state.sessionKey = "another";
  expect(await api.openChip(old)).toBe("stale");
  expect(bench.show).not.toHaveBeenCalled();
  api.paint();
  expect(chips()[0]).not.toBe(old);
  expect(await api.openChip(chips()[0])).toBe("open");
  expect(bench.open).toHaveBeenCalledExactlyOnceWith("a", { pinned: true });
});
it("does not reuse buttons across messages with identical files", async () => {
  const { api, chips, bench, pane, history, host } = fixture();
  const old = chips()[1];
  const bubble = pane.querySelector<HTMLElement>('[data-message-id="last"]')!;
  bubble.dataset.messageId = "next";
  Object.assign(host, {
    __pinkieMessageActions: { historyItem: (id: string) => (id === "next" ? history[0] : null) },
  });
  expect(await api.openChip(old)).toBe("stale");
  expect(bench.show).not.toHaveBeenCalled();
  api.paint();
  expect(chips()[1]).not.toBe(old);
  expect(await api.openChip(chips()[1])).toBe("diff");
  expect(bench.diff).toHaveBeenCalledExactlyOnceWith("b");
});
it.each(["clear", "replace", "change action", "lose message", "reader error"])(
  "discards a pending click when history changes: %s",
  async (change) => {
    const { api, chips, bench, pane, history, host } = fixture();
    const task = api.openChip(chips()[1]);
    expect(bench.show).toHaveBeenCalledTimes(1);
    switch (change) {
      case "clear":
        pane.state.chatMessages = [];
        break;
      case "replace":
        history[0].content = [call("/p/c", "write")];
        break;
      case "change action":
        history[0].content = [call("/p/b")];
        break;
      case "reader error":
        Object.assign(host, {
          __pinkieMessageActions: {
            historyItem: () => {
              throw new Error("history unavailable");
            },
          },
        });
        break;
      case "lose message":
        pane.querySelector('[data-message-id="last"]')?.remove();
        break;
    }
    expect(await task).toBe("stale");
    expect(bench.open).not.toHaveBeenCalled();
    expect(bench.diff).not.toHaveBeenCalled();
    expect(pane.querySelector('[role="status"]')).toBeNull();
  },
);
it("does not use a file removed before a click", async () => {
  const { api, chips, bench, history } = fixture();
  history[0].content = [call("/p/b", "write")];
  expect(await api.openChip(chips()[0])).toBe("stale");
  expect(bench.show).not.toHaveBeenCalled();
  expect(bench.open).not.toHaveBeenCalled();
});
it("keeps the same focused button valid during a streaming append", async () => {
  const { api, chips, bench, history } = fixture();
  const button = chips()[0];
  button.focus();
  const task = api.openChip(button);
  history.push({ role: "assistant", content: "more text" });
  api.paint();
  expect(document.activeElement).toBe(button);
  expect(await task).toBe("open");
  expect(bench.open).toHaveBeenCalledExactlyOnceWith("a", { pinned: true });
});
