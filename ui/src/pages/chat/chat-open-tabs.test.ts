import { afterEach, expect, it, vi } from "vitest";
import { installMaterialPreview } from "../config/material-preview-boot.ts";
import { createArtifactHostContext } from "./artifact-dialogs.ts";
import { createArtifactPreviewHelpers } from "./artifact-viewer.ts";
import { ChatTabSet, createChatTabs } from "./chat-open-tabs.ts";
import { forgetWorkTabs } from "./chat-tab-context.ts";
import { formatDisplayPath } from "./chat-work-bar.ts";

const garden = { id: "one", path: "/mock/one.html", title: "花园" };
const scope = window as unknown as Window & Record<string, unknown>;

afterEach(() => {
  sessionStorage.clear();
  document.documentElement.removeAttribute("data-work-active");
  document.documentElement.removeAttribute("data-work-fullscreen");
  document.documentElement.removeAttribute("data-work-chat-overlay");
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

it("aligns replacement tabs after layout rather than flushing a session swap", () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><div class="chat-main"><div class="chat-thread"></div></div></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, {
    state: { sessionKey: "one" },
  });
  const observed = new Set<Element>();
  let deliver: () => void = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        deliver = callback;
      }
      observe(el: Element) {
        observed.add(el);
      }
      unobserve(el: Element) {
        observed.delete(el);
      }
      disconnect() {
        observed.clear();
      }
    },
  );
  const tabs = createChatTabs(
    createArtifactHostContext({ win: scope, doc: document }),
    vi.fn(async () => {}),
    () => ({ key: pane.state.sessionKey, items: [] }),
    () => pane,
  );
  try {
    tabs.sync();
    const strip = document.querySelector<HTMLElement>(".pinkie-tabs")!;
    const previous = strip.querySelector(".is-current")!;
    const measure = vi
      .spyOn(strip, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 20));
    pane.state.sessionKey = "two";
    tabs.sync();
    const current = strip.querySelector(".is-current")!;
    expect(observed.has(previous)).toBe(false);
    expect(observed.has(current)).toBe(true);
    expect(measure).not.toHaveBeenCalled();
    vi.spyOn(current, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 130, 20));
    deliver();
    expect(strip.scrollLeft).toBe(30);
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
  }
});

it("keeps a live conversation, unsent attachments, scroll and draft while previewing", async () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><main class="content"><openclaw-router-outlet><div class="chat-main"><div class="chat-thread"><button class="markdown-file-link" data-file-path="/mock/one.html">打开</button></div><div class="agent-chat__composer-combobox"><textarea>没发</textarea></div></div></openclaw-router-outlet></main></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, {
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
    expect(document.querySelector(".pinkie-tab-label")?.textContent?.trim()).toBe("新对话");
    expect(document.documentElement.hasAttribute("data-work-active")).toBe(false);
    thread.querySelector("button")!.click();
    expect(view).toHaveBeenCalledOnce();
    expect(document.documentElement.hasAttribute("data-work-active")).toBe(true);
    expect(document.querySelector("main.content > .pinkie-tab-panel")).toBeTruthy();
    expect(document.querySelector("main.content")?.hasAttribute("data-pinkie-tab-host")).toBe(true);
    expect(thread.inert).toBe(true);
    pane.state.chatStream += "…";
    thread.scrollTop = 504;
    tabs.reply();
    expect(document.querySelector(".pinkie-tab.has-reply")).toBeTruthy();
    document.querySelector<HTMLButtonElement>(".pinkie-tab-label")!.click();
    expect(document.documentElement.hasAttribute("data-work-active")).toBe(false);
    expect(document.querySelector("main.content")?.hasAttribute("data-pinkie-tab-host")).toBe(
      false,
    );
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

it("moves a work in either direction without moving or closing the conversation", () => {
  const tabs = new ChatTabSet();
  for (const id of ["a", "b", "c"]) {
    tabs.add({ ...garden, id });
  }
  tabs.move("a", "c");
  tabs.move("b", "");
  expect(tabs.works.map((w) => w.id)).toEqual(["b", "c", "a"]);
  tabs.move("a", "b");
  expect(tabs.works.map((w) => w.id)).toEqual(["a", "b", "c"]);
  tabs.close("b");
  expect(tabs.active).toBe("c");
  tabs.close("c");
  expect(tabs.active).toBe("a");
});

function mounted() {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><main class="content"><openclaw-router-outlet><div class="chat-main"><div class="chat-thread"></div><div class="agent-chat__composer-combobox"><textarea></textarea></div></div></openclaw-router-outlet></main></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, { state: { sessionKey: "a" } });
  const item = {
    ...garden,
    kind: "html",
    sessionKey: "a",
    version: 1,
    exists: true,
    versions: [{ v: 1, snapshot: true, size: 100 }],
  };
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "pinkie.artifacts.get") {
      return { ok: true, item };
    }
    if (method === "pinkie.artifacts.rename") {
      item.title = String(params?.["title"] ?? item.title);
      return { ok: true };
    }
    return { ok: true, data: "<h1>Garden</h1>", encoding: "utf8" };
  });
  const ctx = createArtifactHostContext({ win: scope, doc: document, request });
  const view = createArtifactPreviewHelpers(ctx);
  const mount = () =>
    createChatTabs(
      ctx,
      view.openViewer,
      () => ({ key: "a", items: [item] }),
      () => pane,
    );
  const tabs = mount();
  tabs.sync();
  return { tabs, mount, item, request, view };
}

it("restores only work IDs and titles and forgets deleted sessions", async () => {
  const { tabs, mount, view } = mounted();
  await tabs.open(garden.id);
  tabs.dispose();
  expect(sessionStorage.getItem("pinkie.openWorks.v1:a")).not.toContain(garden.path);
  const next = mount();
  try {
    next.sync();
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(2);
    expect(document.querySelector(".pinkie-tab-panel")).toBeTruthy();
    forgetWorkTabs("a");
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(1);
    expect(sessionStorage.getItem("pinkie.openWorks.v1:a")).toBeNull();
  } finally {
    next.dispose();
    view.dispose();
  }
});

it("handles shortcuts only once and consumes Ctrl+W even on the pinned tab", async () => {
  const { tabs, view } = mounted();
  const press = (key: string, handled = false) => {
    const event = new KeyboardEvent("keydown", {
      key,
      cancelable: true,
      bubbles: true,
      ctrlKey: true,
    });
    if (handled) {
      event.preventDefault();
    }
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    await tabs.open("one");
    press("w", true);
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(2);
    expect(press("Tab")).toBe(true);
    expect(document.querySelector(".pinkie-tab-panel")).toBeNull();
    expect(press("w")).toBe(true);
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(2);
    expect(press("Tab")).toBe(true);
    expect(press("w")).toBe(true);
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(1);
    await tabs.open("one");
    document
      .querySelector(".pinkie-tab-track button")!
      .dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(1);
  } finally {
    tabs.dispose();
    view.dispose();
  }
});

it("resolves missing copies and refreshes the latest version", async () => {
  const { tabs, view, item, request } = mounted();
  try {
    item.exists = false;
    await tabs.open("one");
    expect(document.querySelector(".pinkie-art-status")?.textContent).toContain("已移动或删除");
    expect(document.querySelector(".pinkie-art-status")?.textContent).toContain("找回");
    item.exists = true;
    item.version = 2;
    item.versions.push({ v: 2, snapshot: true, size: 120 });
    tabs.refresh();
    await vi.waitFor(() =>
      expect(document.querySelector(".pinkie-art-versions__label")?.textContent).toContain("2 / 2"),
    );
    expect(request.mock.calls.filter(([method]) => method === "pinkie.artifacts.get")).toHaveLength(
      2,
    );
  } finally {
    tabs.dispose();
    view.dispose();
  }
});

it("renders v2 topbar fullscreen toggle, artifact sub-toolbar with decoded path, and keeps chat untouched", async () => {
  const { tabs, view, item, request } = mounted();
  item.path = "/mock/%E6%98%A5%E6%97%A5%E8%8A%B1%E5%9B%AD.html";
  const root = document.documentElement;
  try {
    expect(root.hasAttribute("data-work-active")).toBe(false);
    expect(document.querySelector(".pinkie-tab-sep")).toBeNull();
    expect(document.querySelector(".pinkie-work-bar")).toBeNull();
    expect(document.querySelector<HTMLElement>(".pinkie-tab-work-actions")?.hidden).toBe(true);

    await tabs.open("one");

    expect(root.hasAttribute("data-work-active")).toBe(true);
    expect(document.querySelector(".pinkie-tab-sep")).toBeTruthy();
    expect(document.querySelector(".pinkie-art-inline .pinkie-art-view__head")).toBeNull();

    // Topbar right end shows ONLY the fullscreen pill button.
    const actions = document.querySelector<HTMLElement>(
      ".dashboard-header .pinkie-tab-work-actions",
    )!;
    expect(actions.hidden).toBe(false);
    const fsBtn = actions.querySelector<HTMLButtonElement>(".pinkie-tab-fullscreen")!;
    expect(fsBtn.textContent?.trim()).toBe("全屏视图");
    expect(fsBtn.getAttribute("aria-pressed")).toBe("false");
    expect(root.hasAttribute("data-work-fullscreen")).toBe(false);

    fsBtn.click();
    expect(root.hasAttribute("data-work-fullscreen")).toBe(true);
    expect(fsBtn.textContent?.trim()).toBe("退出全屏视图");
    expect(fsBtn.getAttribute("aria-pressed")).toBe("true");

    // Row 2 artifact sub-toolbar: nav pill, 批注, decoded path + ↗, ⋯ menu.
    const bar = document.querySelector<HTMLElement>(".pinkie-work-bar")!;
    expect(bar).toBeTruthy();
    expect(bar.querySelector<HTMLButtonElement>(".pinkie-work-nav__back")?.disabled).toBe(true);
    expect(bar.querySelector<HTMLButtonElement>(".pinkie-work-nav__fwd")?.disabled).toBe(true);
    const reloadBtn = bar.querySelector<HTMLButtonElement>(".pinkie-work-nav__reload")!;
    expect(reloadBtn.disabled).toBe(false);
    const pickBtn = bar.querySelector<HTMLButtonElement>(".pinkie-art-pick")!;
    expect(pickBtn.textContent?.trim()).toBe("批注");
    expect(bar.querySelector(".pinkie-work-addr__text")?.textContent).toBe("/mock/春日花园.html");
    expect(
      formatDisplayPath("file:///Volumes/w%20w/%E6%8A%80%E8%83%BD%E5%A4%A7%E8%B5%9B.html"),
    ).toBe("file:///Volumes/w w/技能大赛.html");
    expect(bar.querySelector<HTMLButtonElement>(".pinkie-work-addr__open")).toBeTruthy();

    // Reload button re-reads the artifact preview cleanly.
    const readCountBefore = request.mock.calls.filter(
      ([m]) => m === "pinkie.artifacts.read",
    ).length;
    reloadBtn.click();
    await vi.waitFor(() =>
      expect(
        request.mock.calls.filter(([m]) => m === "pinkie.artifacts.read").length,
      ).toBeGreaterThan(readCountBefore),
    );

    const more = bar.querySelector(".pinkie-work-more")!;
    expect(more.textContent).toContain("版本 1 / 1");
    expect(more.textContent).toContain("下载这个版本");
    expect(more.textContent).toContain("重命名");

    // Rename inside full-page tab mode updates the tab title via popover.
    const renameBtn = [...more.querySelectorAll("button")].find((b) => b.textContent === "重命名")!;
    renameBtn.click();
    const renameInput = document.querySelector<HTMLInputElement>(".pinkie-work-rename input")!;
    expect(renameInput).toBeTruthy();
    renameInput.value = "春日新花园";
    renameInput.form!.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() =>
      expect(
        document.querySelector(".pinkie-tab-track .pinkie-tab-label")?.textContent?.trim(),
      ).toBe("春日新花园"),
    );

    // Switching back to chat exits fullscreen, removes sub-toolbar, and hides topbar work actions.
    document.querySelector<HTMLButtonElement>(".pinkie-tab-label")!.click();
    expect(root.hasAttribute("data-work-active")).toBe(false);
    expect(root.hasAttribute("data-work-fullscreen")).toBe(false);
    expect(actions.hidden).toBe(true);
    expect(document.querySelector(".pinkie-work-bar")).toBeNull();
    expect(document.querySelector(".pinkie-tab-panel")).toBeNull();
  } finally {
    tabs.dispose();
    view.dispose();
  }
});

it("toggles floating quick-chat overlay over artifact, handles unread badge, Esc minimize, and 批注 -> overlay flow", async () => {
  const { tabs, view } = mounted();
  const root = document.documentElement;
  const outlet = document.querySelector<HTMLElement>("openclaw-router-outlet")!;
  const thread = document.querySelector<HTMLElement>(".chat-thread")!;
  const textarea = document.querySelector<HTMLTextAreaElement>(".chat-main textarea")!;
  try {
    await tabs.open("one");
    const fab = document.querySelector<HTMLButtonElement>(".pinkie-work-chat-fab")!;
    expect(fab).toBeTruthy();
    expect(outlet.inert).toBe(true);
    expect(thread.inert).toBe(true);
    expect(root.getAttribute("data-work-chat-overlay")).toBeNull();

    // Unread reply shows badge on both chat tab and floating bubble.
    tabs.reply();
    expect(fab.classList.contains("has-reply")).toBe(true);
    expect(document.querySelector(".pinkie-tab.has-reply")).toBeTruthy();

    // Click FAB -> opens live quick-chat overlay, clears unread, lifts inert.
    fab.click();
    expect(root.getAttribute("data-work-chat-overlay")).toBe("open");
    expect(fab.classList.contains("has-reply")).toBe(false);
    expect(outlet.inert).toBe(false);
    expect(thread.inert).toBe(false);
    const head = document.querySelector<HTMLElement>(".pinkie-work-chat-head")!;
    expect(head).toBeTruthy();
    expect(head.querySelector(".pinkie-work-chat-head__title")?.textContent?.trim()).toBe("新对话");

    // Esc minimizes the overlay and restores inert on thread/outlet.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true }),
    );
    expect(root.getAttribute("data-work-chat-overlay")).toBeNull();
    expect(outlet.inert).toBe(true);
    expect(thread.inert).toBe(true);

    // Click FAB again, then minimize via [−] button.
    fab.click();
    expect(root.getAttribute("data-work-chat-overlay")).toBe("open");
    document.querySelector<HTMLButtonElement>(".pinkie-work-chat-head__min")!.click();
    expect(root.getAttribute("data-work-chat-overlay")).toBeNull();

    // Clicking 批注 while overlay is open closes overlay first; picking opens overlay + prefills composer without closing artifact tab.
    await vi.waitFor(() => expect(document.querySelector("iframe.pinkie-art-frame")).toBeTruthy());
    fab.click();
    expect(root.getAttribute("data-work-chat-overlay")).toBe("open");
    const pickBtn = document.querySelector<HTMLButtonElement>(".pinkie-art-pick")!;
    const frame = document.querySelector<HTMLIFrameElement>("iframe.pinkie-art-frame")!;
    pickBtn.click();
    expect(root.getAttribute("data-work-chat-overlay")).toBeNull();
    expect(pickBtn.getAttribute("aria-pressed")).toBe("true");
    // Simulate iframe load with contentDocument and click element in pick layer.
    const fakeDoc = document.implementation.createHTMLDocument("pick");
    fakeDoc.body.innerHTML = '<h1 id="hero">Garden</h1>';
    const hero = fakeDoc.getElementById("hero")!;
    Object.defineProperty(hero, "getClientRects", { value: () => [{}] });
    Object.defineProperty(hero, "innerText", { value: "Garden" });
    Object.defineProperty(fakeDoc, "elementFromPoint", { value: () => hero });
    Object.defineProperty(frame, "contentDocument", { value: fakeDoc, configurable: true });
    frame.dispatchEvent(new Event("load"));
    const layer = document.querySelector<HTMLElement>(".pinkie-art-pick-layer")!;
    expect(layer).toBeTruthy();
    layer.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );

    // Artifact tab stayed open AND floating quick-chat overlay opened with prefilled text!
    expect(document.querySelector(".pinkie-tab-panel")).toBeTruthy();
    expect(root.getAttribute("data-work-active")).toBe("");
    expect(root.getAttribute("data-work-chat-overlay")).toBe("open");
    expect(textarea.value).toContain("h1#hero");
    expect(textarea.value).toContain("改成：");
    expect(document.activeElement).toBe(textarea);

    // Clicking session title in overlay header switches to the full chat tab.
    document.querySelector<HTMLButtonElement>(".pinkie-work-chat-head__title")!.click();
    expect(root.hasAttribute("data-work-active")).toBe(false);
    expect(root.getAttribute("data-work-chat-overlay")).toBeNull();
    expect(document.querySelector(".pinkie-tab-panel")).toBeNull();
  } finally {
    tabs.dispose();
    view.dispose();
  }
});

it("keeps the viewer action row connected for library listeners, which can hand back to the chat", async () => {
  const { tabs, view } = mounted();
  let actions: HTMLElement | undefined;
  const listen = (event: Event) => {
    actions = (event as CustomEvent<{ actions: HTMLElement }>).detail.actions;
  };
  window.addEventListener("pinkie:art-viewer", listen);
  try {
    await tabs.open("one");
    await vi.waitFor(() => expect(actions?.isConnected).toBe(true));
    expect(actions!.parentElement?.classList.contains("pinkie-work-more")).toBe(true);
    expect(actions!.closest(".pinkie-art-view")?.querySelector(".pinkie-work-bar")).toBeTruthy();
    document.querySelector(".pinkie-art-inline")!.dispatchEvent(new CustomEvent("pinkie:art-exit"));
    await vi.waitFor(() => expect(document.querySelector(".pinkie-tab-panel")).toBeNull());
    expect(document.querySelectorAll(".pinkie-tab")).toHaveLength(2);
    expect(document.querySelector('.pinkie-tab-label[aria-selected="true"]')?.parentElement).toBe(
      document.querySelector(".pinkie-tabs > .pinkie-tab"),
    );
  } finally {
    window.removeEventListener("pinkie:art-viewer", listen);
    tabs.dispose();
    view.dispose();
  }
});

it("jumps relative non-artifact markdown file links and external-engine links straight into chat tabs without opening the popup menu", async () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><main class="content"><openclaw-router-outlet><div class="chat-main"><div class="chat-thread"><div class="chat-bubble"><button type="button" class="markdown-file-link" data-file-path="备赛记录/柳州设备调研与参赛费用.md"><code>备赛记录/柳州设备调研与参赛费用.md</code></button><button type="button" class="markdown-file-link" data-file-path="T1-T5证据总览/manifest.json"><code>T1-T5证据总览/manifest.json</code></button></div></div><section class="pk-eng-stage"><div class="pk-eng-reply"><button type="button" class="markdown-file-link" data-file-path="README.md"><code>README.md</code></button></div></section><div class="agent-chat__composer-combobox"><div id="laolao-project-scope">当前项目 · /Volumes/w w/技能大赛</div><textarea>保留草稿</textarea></div></div></openclaw-router-outlet></main></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, {
    state: { sessionKey: "chat" },
  });
  const mdPath = "/Volumes/w w/技能大赛/备赛记录/柳州设备调研与参赛费用.md";
  const jsonPath = "/Volumes/w w/技能大赛/T1-T5证据总览/manifest.json";
  const readmePath = "/Volumes/w w/技能大赛/README.md";
  const nativeCalls: Array<{ action: string; path: string }> = [];
  const postMessage = vi.fn((payload: { action: string; path: string; requestId: string }) => {
    nativeCalls.push({ action: payload.action, path: payload.path });
    const reply = scope["__laolaoMaterialPreviewResult"] as ((res: unknown) => void) | undefined;
    queueMicrotask(() => {
      if (payload.action === "check") {
        reply?.({
          requestId: payload.requestId,
          ok: [mdPath, jsonPath, readmePath].includes(payload.path),
        });
      } else if (payload.action === "workspace") {
        reply?.({
          requestId: payload.requestId,
          ok: true,
          url: `clekk-material://workspace/tok/${encodeURIComponent(payload.path.split("/").pop() || "file")}.html`,
          kind: "text",
        });
      } else {
        reply?.({ requestId: payload.requestId, ok: true });
      }
    });
  });
  vi.stubGlobal("webkit", { messageHandlers: { laolaoMaterialPreview: { postMessage } } });
  const material = installMaterialPreview({ win: scope, doc: document });
  const ctx = createArtifactHostContext({ win: scope, doc: document });
  const view = vi.fn(async () => {});
  const tabs = createChatTabs(
    ctx,
    view,
    () => ({ key: "chat", items: [] }),
    () => pane,
  );
  try {
    tabs.sync();
    // 1. Click relative Markdown link in normal chat thread -> opens chat tab directly, NO popup menu!
    const mdBtn = document.querySelector<HTMLButtonElement>(
      'button.markdown-file-link[data-file-path="备赛记录/柳州设备调研与参赛费用.md"]',
    )!;
    mdBtn.click();
    await vi.waitFor(() =>
      expect(
        document.querySelector(".pinkie-tab-track .pinkie-tab.is-current .pinkie-tab-label")
          ?.textContent,
      ).toContain("柳州设备调研与参赛费用.md"),
    );
    expect(document.querySelector('[role="menu"].laolao-material-menu')).toBeNull();
    expect(document.documentElement.hasAttribute("data-work-active")).toBe(true);
    expect(document.querySelector(".pinkie-work-addr__text")?.textContent).toBe(mdPath);
    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLIFrameElement>(".pinkie-tab-panel iframe.pinkie-art-frame")?.src,
      ).toMatch(/^clekk-material:\/\/workspace\/tok\//),
    );
    // Local file paths must never be persisted to sessionStorage.
    expect(sessionStorage.getItem("pinkie.openWorks.v1:chat")).toBeNull();

    // 2. Switch back to chat tab -> draft stays intact.
    document
      .querySelector<HTMLButtonElement>(".pinkie-tabs > .pinkie-tab .pinkie-tab-label")!
      .click();
    expect(document.documentElement.hasAttribute("data-work-active")).toBe(false);
    expect(document.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("保留草稿");

    // 3. Click relative file link inside external-engine stage (.pk-eng-stage) -> also jumps to chat tab!
    const engBtn = document.querySelector<HTMLButtonElement>(
      '.pk-eng-stage button.markdown-file-link[data-file-path="README.md"]',
    )!;
    engBtn.click();
    await vi.waitFor(() =>
      expect(
        document.querySelector(".pinkie-tab-track .pinkie-tab.is-current .pinkie-tab-label")
          ?.textContent,
      ).toContain("README.md"),
    );
    expect(document.querySelectorAll(".pinkie-tab-track .pinkie-tab")).toHaveLength(2);

    // 4. Material action menu "预览" event (pinkie:open-file-tab) also routes straight to chat tab bar!
    const openEvt = new CustomEvent("pinkie:open-file-tab", {
      detail: { path: jsonPath },
      cancelable: true,
    });
    expect(document.dispatchEvent(openEvt)).toBe(false);
    await vi.waitFor(() =>
      expect(
        document.querySelector(".pinkie-tab-track .pinkie-tab.is-current .pinkie-tab-label")
          ?.textContent,
      ).toContain("manifest.json"),
    );
    expect(document.querySelectorAll(".pinkie-tab-track .pinkie-tab")).toHaveLength(3);
    expect(nativeCalls.some((c) => c.action === "workspace" && c.path === jsonPath)).toBe(true);
  } finally {
    tabs.dispose();
    material?.dispose();
    vi.unstubAllGlobals();
  }
});

it("matches relative markdown links to existing indexed artifacts by path resolution", async () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><main class="content"><openclaw-router-outlet><div class="chat-main"><div class="chat-thread"><button type="button" class="markdown-file-link" data-file-path="备赛记录/柳州设备调研与参赛费用.md"><code>备赛记录/柳州设备调研与参赛费用.md</code></button></div><div class="agent-chat__composer-combobox"><div id="laolao-project-scope">当前项目 · /Volumes/w w/技能大赛</div><textarea></textarea></div></div></openclaw-router-outlet></main></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, {
    state: { sessionKey: "chat" },
  });
  const artifact = {
    id: "art-liuzhou",
    path: "/Volumes/w w/技能大赛/备赛记录/柳州设备调研与参赛费用.md",
    title: "柳州设备调研与参赛费用.md",
  };
  const ctx = createArtifactHostContext({ win: scope, doc: document });
  const view = vi.fn(async () => {});
  const tabs = createChatTabs(
    ctx,
    view,
    () => ({ key: "chat", items: [artifact] }),
    () => pane,
  );
  try {
    tabs.sync();
    document.querySelector<HTMLButtonElement>("button.markdown-file-link")!.click();
    expect(view).toHaveBeenCalledOnce();
    expect(view.mock.calls[0]?.[0]).toBe("art-liuzhou");
  } finally {
    tabs.dispose();
  }
});

it("never displays raw agent session keys in the conversation tab pill", () => {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="dashboard-header"></div><div class="session-row-host" data-session-key="agent:learning:1798866105"><span class="sidebar-recent-session__name">agent:learning:1798866105</span></div><div class="chat-main"><div class="chat-thread"></div></div></div>';
  const pane = Object.assign(document.querySelector(".chat-main")!, {
    state: {
      sessionKey: "agent:learning:1798866105",
      sessionsResult: {
        sessions: [
          {
            key: "agent:learning:1798866105",
            label: "agent:learning:1798866105",
            displayName: "agent:learning:main",
          },
        ],
      },
    },
  });
  const tabs = createChatTabs(
    createArtifactHostContext({ win: scope, doc: document }),
    vi.fn(async () => {}),
    () => ({ key: pane.state.sessionKey, items: [] }),
    () => pane,
  );
  try {
    tabs.sync();
    expect(document.querySelector(".pinkie-tab-label")?.textContent?.trim()).toBe("新对话");
  } finally {
    tabs.dispose();
  }
});
