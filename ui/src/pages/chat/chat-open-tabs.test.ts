import { afterEach, expect, it, vi } from "vitest";
import { createArtifactHostContext } from "./artifact-dialogs.ts";
import { ChatTabSet, createChatTabs } from "./chat-open-tabs.ts";

const garden = { id: "one", path: "/mock/one.html", title: "花园" };
const scope = window as unknown as Window & Record<string, unknown>;
afterEach(() => {
  document.body.replaceChildren();
});

it("keeps the conversation pinned and de-duplicates by artifact identity", () => {
  const tabs = new ChatTabSet();
  tabs.add(garden);
  tabs.select("");
  tabs.add({ ...garden, title: "新版" });
  expect(tabs.works).toEqual([garden]);
  tabs.close("");
  expect(tabs.active).toBe("one");
  tabs.close("one");
  expect(tabs.active).toBe("");
});

it("keeps a live conversation, unsent attachments, scroll and draft while previewing", async () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><main class="chat-main"><div class="chat-thread"><button class="markdown-file-link" data-file-path="/mock/one.html">打开</button></div><textarea>没发</textarea></main></div>';
  const pane = Object.assign(document.querySelector("main")!, {
    state: { sessionKey: "chat", chatAttachments: [{ name: "hello" }], chatStream: "正在生成" },
  });
  const thread = pane.querySelector<HTMLElement>(".chat-thread")!;
  thread.scrollTop = 128;
  const input = pane.querySelector("textarea");
  const ctx = createArtifactHostContext({ win: scope, doc: document });
  const view = vi.fn(async () => {});
  const tabs = createChatTabs(
    ctx,
    view,
    () => ({ key: "chat", items: [garden] }),
    () => pane,
  );
  try {
    tabs.sync();
    expect(document.querySelector(".pinkie-tab-label")?.textContent).toBe("新对话");
    thread.querySelector("button")!.click();
    expect(view).toHaveBeenCalledOnce();
    expect(thread.inert).toBe(true);
    pane.state.chatStream += "…";
    thread.scrollTop = 504;
    tabs.reply();
    expect(document.querySelector(".pinkie-tab.has-reply")).toBeTruthy();
    document.querySelector<HTMLButtonElement>(".pinkie-tab-label")!.click();
    expect(pane.querySelector("textarea")).toBe(input);
    expect(input?.value).toBe("没发");
    expect(pane.state.chatAttachments).toEqual([{ name: "hello" }]);
    expect(pane.state.chatStream).toBe("正在生成…");
    expect(thread.scrollTop).toBe(128);
    expect(document.querySelector(".has-reply")).toBeNull();
    pane.state.sessionKey = "other";
    tabs.sync();
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(1);
    pane.state.sessionKey = "chat";
    tabs.sync();
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(2);
  } finally {
    tabs.dispose();
  }
});
