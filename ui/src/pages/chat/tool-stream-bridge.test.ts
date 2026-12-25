// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { hasLegacyToolStreamOwner, installToolStreamBridge } from "./tool-stream-bridge.ts";

it("recognizes an installed native bridge after a module reload", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const win = frame.contentWindow!;
    installToolStreamBridge(win);
    const native = Reflect.get(win, "__laolaoToolStream");
    expect(native).toBeDefined();
    expect(hasLegacyToolStreamOwner(win)).toBe(false);
    vi.resetModules();
    const reloaded = await import("./tool-stream-bridge.ts");
    expect(reloaded.hasLegacyToolStreamOwner(win)).toBe(false);
    reloaded.installToolStreamBridge(win);
    expect(Reflect.get(win, "__laolaoToolStream")).toBe(native);
    Reflect.set(win, "__laolaoToolStream", { refresh: vi.fn() });
    expect(reloaded.hasLegacyToolStreamOwner(win)).toBe(true);
  } finally {
    frame.remove();
  }
});

it("decorates only the last expanded independent activity group, without remounting or touching Lit/history", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  const markup = (expanded = true) => `
    <section class="chat-activity-group ${expanded ? "is-open" : ""}">
      <button class="chat-activity-group__summary" aria-expanded="${expanded}">Activity: 2 tools</button>
      <div class="chat-activity-group__body">
        <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__icon">icon</span><span class="chat-tool-msg-summary__label">搜索网页</span></button>
        <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span></button>
      </div>
    </section>`;
  doc.body.innerHTML = `
    <button class="chat-send-btn--stop">Stop</button>
    <div id="history">${markup()}</div>
    <openclaw-chat-pane>${markup()}</openclaw-chat-pane>
    <div id="compat">${markup()}</div>`;
  const compatibility = doc.querySelector("#compat .chat-activity-group")!;
  const [search, read] = compatibility.querySelectorAll(".chat-tool-msg-summary");
  const body = compatibility.querySelector(".chat-activity-group__body")!;
  const disclosure = compatibility.querySelector(".chat-activity-group__summary")!;
  const click = vi.fn();
  compatibility.addEventListener("click", click);
  const setUpdate = vi.fn();
  Object.assign(doc.querySelector("openclaw-chat-pane")!, { requestUpdate: setUpdate });
  const refresh = () => Reflect.get(win, "__laolaoToolStream").refresh();
  try {
    installToolStreamBridge(win);
    refresh();
    refresh();
    await vi.waitFor(() => expect(body.querySelector(".laolao-tool-stream-footer")).not.toBeNull());
    expect(setUpdate).toHaveBeenCalledTimes(1);
    expect(search.querySelector(".laolao-tool-dot")?.getAttribute("data-kind")).toBe("search");
    expect(search.firstElementChild?.className).toBe("laolao-tool-dot");
    expect(read.querySelector(".laolao-tool-dot")?.getAttribute("data-kind")).toBe("read");
    expect(search.querySelector(".laolao-tool-live-badge")).toBeNull();
    expect(read.firstElementChild?.className).toBe("laolao-tool-live-badge");
    expect(read.firstElementChild?.textContent).toBe("进行中");
    expect(read.classList.contains("laolao-tool-active")).toBe(true);
    const footer = body.querySelector(".laolao-tool-stream-footer")!;
    expect(footer.classList.contains("laolao-tool-stream-footer--live")).toBe(true);
    expect(footer.textContent).toBe("工具实时输出 · 已完成 2 项 · 搜索 1 · 读取 1");
    expect(compatibility.querySelectorAll(".laolao-tool-dot")).toHaveLength(2);
    expect(doc.querySelector("#history .laolao-tool-dot")).toBeNull();
    expect(doc.querySelector("openclaw-chat-pane .laolao-tool-dot")).toBeNull();

    // Explicit refresh reuses the exact visible nodes, even after the run ends
    // and Stage refines an existing row's kind.
    const dot = search.querySelector(".laolao-tool-dot");
    doc.querySelector(".chat-send-btn--stop")!.remove();
    search.setAttribute("data-tool-kind", "git");
    refresh();
    await vi.waitFor(() => expect(setUpdate).toHaveBeenCalledTimes(2));
    expect(search.querySelector(".laolao-tool-dot")).toBe(dot);
    expect(dot?.getAttribute("data-kind")).toBe("git");
    expect(body.querySelector(".laolao-tool-stream-footer")).toBe(footer);
    expect(footer.textContent).toBe("共 2 项工具调用 · git 1 · 读取 1");
    expect(footer.classList.contains("laolao-tool-stream-footer--live")).toBe(false);
    expect(read.querySelector(".laolao-tool-live-badge")).toBeNull();
    expect(read.classList.contains("laolao-tool-active")).toBe(false);

    // The collapsed body is deliberately still in this compatibility DOM.
    // Neither it nor the earlier groups may be scanned/reopened.
    compatibility.classList.remove("is-open");
    disclosure.setAttribute("aria-expanded", "false");
    refresh();
    await vi.waitFor(() => expect(setUpdate).toHaveBeenCalledTimes(3));
    expect(compatibility.querySelector(".laolao-tool-dot")).toBeNull();
    expect(compatibility.querySelector(".laolao-tool-stream-footer")).toBeNull();
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    expect(click).not.toHaveBeenCalled();
    expect(doc.querySelector("#history .laolao-tool-dot")).toBeNull();
    expect(doc.querySelector("openclaw-chat-pane .laolao-tool-dot")).toBeNull();
    expect(compatibility.querySelector(".chat-activity-group__body")).toBe(body);
  } finally {
    frame.remove();
  }
});

it("does not paint a pending compatibility refresh after the legacy owner takes over", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const win = frame.contentWindow!;
  win.document.body.innerHTML = `
    <div class="chat-activity-group is-open"><button class="chat-activity-group__summary" aria-expanded="true"></button>
      <div class="chat-activity-group__body"><button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span></button></div>
    </div>`;
  try {
    installToolStreamBridge(win);
    const native = Reflect.get(win, "__laolaoToolStream");
    native.refresh();
    const legacy = { refresh: vi.fn() };
    Reflect.set(win, "__laolaoToolStream", legacy);
    await new Promise((resolve) => {
      setTimeout(resolve, 120);
    });
    expect(win.document.querySelector(".laolao-tool-dot")).toBeNull();
    expect(win.document.querySelector(".laolao-tool-stream-footer")).toBeNull();
    expect(Reflect.get(win, "__laolaoToolStream")).toBe(legacy);

    // The pane repaint hook is another opportunity for a foreign owner to
    // arrive synchronously, between the timer guard and DOM projection.
    Reflect.set(win, "__laolaoToolStream", native);
    const pane = win.document.createElement("openclaw-chat-pane");
    Object.assign(pane, {
      requestUpdate: () => {
        Reflect.set(win, "__laolaoToolStream", legacy);
      },
    });
    win.document.body.prepend(pane);
    native.refresh();
    await vi.waitFor(() => expect(Reflect.get(win, "__laolaoToolStream")).toBe(legacy));
    expect(win.document.querySelector(".laolao-tool-dot")).toBeNull();
    expect(win.document.querySelector(".laolao-tool-stream-footer")).toBeNull();
  } finally {
    frame.remove();
  }
});

it("releases the previous projection when a later native group exists, preserving its native owner", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const win = frame.contentWindow!;
  win.document.body.innerHTML = `
    <div class="chat-activity-group is-open" id="previous"><button class="chat-activity-group__summary" aria-expanded="true"></button>
      <div class="chat-activity-group__body"><button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span></button></div>
    </div>`;
  const previous = win.document.querySelector("#previous")!;
  try {
    installToolStreamBridge(win);
    const api = Reflect.get(win, "__laolaoToolStream");
    api.refresh();
    await vi.waitFor(() => expect(previous.querySelector(".laolao-tool-dot")).not.toBeNull());
    // Native markup rendered in an embedding host, outside the custom
    // element: existing native decorations prove its ownership.
    const next = win.document.createElement("div");
    next.className = "chat-activity-group is-open";
    next.innerHTML = `
      <button class="chat-activity-group__summary" aria-expanded="true">Activity</button>
      <div class="chat-activity-group__body">
        <button class="chat-tool-msg-summary"><span class="chat-tool-dot" data-kind="search"></span><span class="chat-tool-msg-summary__label">搜索网页</span></button>
        <div class="chat-tool-stream-footer">native owner</div>
      </div>`;
    const nativeMarkup = next.innerHTML;
    win.document.body.append(next);
    api.refresh();
    await vi.waitFor(() => expect(previous.querySelector(".laolao-tool-dot")).toBeNull());
    expect(previous.querySelector(".laolao-tool-stream-footer")).toBeNull();
    expect(next.innerHTML).toBe(nativeMarkup);
    expect(
      previous.querySelector(".chat-activity-group__summary")?.getAttribute("aria-expanded"),
    ).toBe("true");
  } finally {
    frame.remove();
  }
});
