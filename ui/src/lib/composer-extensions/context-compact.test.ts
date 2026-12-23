import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ContextCompactionController,
  ContextCompactionSnapshot,
} from "../../pages/chat/context-compaction-controller.ts";
import type { CompactionState, ContextRow } from "../../pages/chat/context-compaction.ts";
import { createContextCompactDom } from "./context-compact.ts";

function baseSnapshot(
  overrides: Partial<ContextCompactionSnapshot> = {},
): ContextCompactionSnapshot {
  return {
    sessionKey: "agent:main:main",
    usage: null,
    compactionState: null,
    busy: false,
    viewer: {
      headTitle: "上下文",
      percentText: "12%",
      usedText: "12万",
      amountText: "/ 100万",
      sourceText: "来源：本地统计",
      level: "",
      ariaLabel: "上下文已使用 12%",
      notes: "",
      compactButton: { text: "整理上下文", disabled: false },
      rows: [],
      thresholdText: "",
    },
    notice: null,
    ...overrides,
  };
}

function makeController(
  initial: ContextCompactionSnapshot = baseSnapshot(),
): ContextCompactionController & {
  emit: (next: ContextCompactionSnapshot) => void;
  listenerCount: () => number;
} {
  const listeners = new Set<(snapshot: ContextCompactionSnapshot) => void>();
  let snapshot = initial;
  const controller: ContextCompactionController & {
    emit: (next: ContextCompactionSnapshot) => void;
    listenerCount: () => number;
  } = {
    start: vi.fn(),
    dispose: vi.fn(),
    currentSessionKey: vi.fn(() => snapshot.sessionKey),
    currentUsage: vi.fn(() => snapshot.usage),
    readCompactionState: vi.fn(() => snapshot.compactionState),
    seedUsage: vi.fn(() => null),
    handleGatewayEvent: vi.fn(() => false),
    fetchContextCapacity: vi.fn(async () => snapshot.usage),
    compact: vi.fn(async () => ({ ok: true, outcome: "complete", state: null })),
    getSnapshot: vi.fn(() => snapshot),
    subscribe: vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    emit(next) {
      snapshot = next;
      for (const listener of listeners) {
        listener(next);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return controller;
}

function makeRow(overrides: Partial<ContextRow> = {}): ContextRow {
  return { id: "messages", label: "对话", tokens: 1000, ...overrides };
}

const handles: Array<{ dispose: () => void }> = [];

function mountDom(
  controller: ContextCompactionController,
  overrides: Partial<{
    isMetre: () => boolean;
    isStreaming: () => boolean;
    isLegacyActive: () => boolean;
  }> = {},
) {
  const handle = createContextCompactDom({
    controller,
    isMetre: overrides.isMetre ?? (() => false),
    isStreaming: overrides.isStreaming ?? (() => false),
    isLegacyActive: overrides.isLegacyActive ?? (() => false),
  });
  handle.mount();
  handles.push(handle);
  return handle;
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()?.dispose();
  }
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("createContextCompactDom — legacy coexistence", () => {
  it("renders nothing while the legacy injection owns the DOM", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"></div><div class="agent-chat__composer-meta"></div>';
    const controller = makeController(
      baseSnapshot({ notice: { message: "m", description: "d", elapsed: "e" } }),
    );
    mountDom(controller, { isLegacyActive: () => true });
    expect(document.querySelector(".laolao-context-compact-btn")).toBeNull();
    expect(document.querySelector(".laolao-context-viewer")).toBeNull();
    expect(document.querySelector(".laolao-compaction-notice")).toBeNull();
  });

  it("withdraws previously-rendered DOM once the legacy script takes over", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    let legacyActive = false;
    const controller = makeController();
    mountDom(controller, { isLegacyActive: () => legacyActive });
    expect(document.querySelector(".laolao-context-compact-btn")).not.toBeNull();
    legacyActive = true;
    controller.emit(baseSnapshot());
    expect(document.querySelector(".laolao-context-compact-btn")).toBeNull();
  });

  // Legacy laolao-context-compact.js renders DOM with the very same classes.
  // C7 "M5 b6 real page: K2 Esc": native must leave that DOM entirely alone,
  // or the double-Esc handler sees no open layer and clears the composer.
  const legacyMarkup = () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"><button class="laolao-context-compact-btn"></button></div>' +
      '<div class="agent-chat__composer-meta"><details class="laolao-context-viewer" open><summary></summary>' +
      '<section class="laolao-context-viewer__popover" role="dialog"></section></details></div>' +
      '<div class="laolao-compaction-notice"></div><div id="outside"></div>';
    return document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
  };

  it("never removes legacy-rendered button, viewer or notice while legacy is active", () => {
    const viewer = legacyMarkup();
    const controller = makeController(
      baseSnapshot({ notice: { message: "m", description: "d", elapsed: "e" } }),
    );
    mountDom(controller, { isLegacyActive: () => true });
    controller.emit(baseSnapshot());
    expect(viewer.isConnected).toBe(true);
    expect(viewer.open).toBe(true);
    expect(document.querySelectorAll(".laolao-context-compact-btn")).toHaveLength(1);
    expect(document.querySelectorAll(".laolao-compaction-notice")).toHaveLength(1);
  });

  it("does not close the legacy viewer on Escape while legacy is active", () => {
    const viewer = legacyMarkup();
    mountDom(makeController(), { isLegacyActive: () => true });
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(viewer.hasAttribute("open")).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it("does not close the legacy viewer on an outside pointerdown while legacy is active", () => {
    const viewer = legacyMarkup();
    mountDom(makeController(), { isLegacyActive: () => true });
    const outside = document.getElementById("outside") as HTMLElement;
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(viewer.hasAttribute("open")).toBe(true);
  });

  it("leaves a legacy confirmation open and expanded across native render and disposal", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"><button class="laolao-context-compact-btn" aria-expanded="true"></button></div>' +
      '<section id="laolao-context-compact-popover" role="dialog"></section>';
    const button = document.querySelector("button")!;
    const dialog = document.querySelector('[role="dialog"]')!;
    const controller = makeController();
    const handle = mountDom(controller, { isLegacyActive: () => true });
    controller.emit(baseSnapshot());
    handle.dispose();
    expect(button.isConnected && dialog.isConnected).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("dispose() leaves a legacy floating panel in place", () => {
    document.body.innerHTML =
      '<section class="laolao-context-viewer__popover is-floating" role="dialog"></section>';
    const handle = mountDom(makeController(), { isLegacyActive: () => true });
    handle.dispose();
    expect(document.querySelector(".laolao-context-viewer__popover.is-floating")).not.toBeNull();
  });
});

describe("createContextCompactDom — composer button", () => {
  it("inserts the button before the deep-think button when one is present", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"><button class="laolao-deep-think-btn"></button></div>';
    mountDom(makeController());
    const actions = document.querySelector(".agent-chat__composer-actions") as HTMLElement;
    const button = actions.querySelector(".laolao-context-compact-btn");
    const deepThink = actions.querySelector(".laolao-deep-think-btn");
    expect(button).not.toBeNull();
    expect(button?.nextElementSibling).toBe(deepThink);
  });

  it("appends the button at the end when there is no deep-think button", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    mountDom(makeController());
    const actions = document.querySelector(".agent-chat__composer-actions") as HTMLElement;
    expect(actions.lastElementChild?.className).toBe("laolao-context-compact-btn");
  });

  it("does not duplicate the button across repeated renders", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController();
    mountDom(controller);
    controller.emit(baseSnapshot());
    controller.emit(baseSnapshot());
    expect(document.querySelectorAll(".laolao-context-compact-btn")).toHaveLength(1);
  });
});

describe("createContextCompactDom — confirm popover + compact", () => {
  function clickButton(): HTMLButtonElement {
    const button = document.querySelector(".laolao-context-compact-btn") as HTMLButtonElement;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return button;
  }

  it("shows only the title and the two actions in the rendered confirmation", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    mountDom(makeController());
    clickButton();
    const dialog = document.querySelector('[role="dialog"][aria-label="手动整理上下文"]');
    expect(dialog?.querySelector("strong")?.textContent).toBe("整理上下文");
    expect(
      Array.from(dialog?.querySelectorAll("button") ?? [], (button) => button.textContent),
    ).toEqual(["取消", "开始整理"]);
    expect(dialog?.textContent?.replace(/\s+/gu, "")).toBe("整理上下文取消开始整理");
  });

  it("opens a confirm popover with cancel and start actions, closing on cancel", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    mountDom(makeController());
    const button = clickButton();
    const popover = document.getElementById("laolao-context-compact-popover");
    expect(popover).not.toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const cancel = popover?.querySelector("button:not(.is-primary)") as HTMLButtonElement;
    cancel.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("laolao-context-compact-popover")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("toggles the popover closed when the button is clicked again", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    mountDom(makeController());
    clickButton();
    expect(document.getElementById("laolao-context-compact-popover")).not.toBeNull();
    clickButton();
    expect(document.getElementById("laolao-context-compact-popover")).toBeNull();
  });

  it("confirming the popover compacts the current session and resets button state", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController(baseSnapshot({ sessionKey: "agent:main:main" }));
    mountDom(controller);
    const button = clickButton();
    const confirm = document.querySelector(
      "#laolao-context-compact-popover button.is-primary",
    ) as HTMLButtonElement;
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.getElementById("laolao-context-compact-popover")).toBeNull();
    await flush();
    expect(controller.compact).toHaveBeenCalledWith({ sessionKey: "agent:main:main" });
    expect(button.classList.contains("is-running")).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-label")).toBe("手动整理上下文");
    expect(button.hasAttribute("title")).toBe(false);
  });

  it("shows a toast and skips compacting when no session is connected", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController(baseSnapshot({ sessionKey: "" }));
    const toast = vi.fn();
    window.addEventListener("laolao:toast", (event) => toast((event as CustomEvent).detail));
    mountDom(controller);
    const confirm1 = (): void => {
      clickButton();
      const confirm = document.querySelector(
        "#laolao-context-compact-popover button.is-primary",
      ) as HTMLButtonElement;
      confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    };
    confirm1();
    await flush();
    expect(controller.compact).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({ message: "当前会话还没连接好" });
  });

  it("shows a toast and skips compacting while a reply is streaming", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController();
    const toast = vi.fn();
    window.addEventListener("laolao:toast", (event) => toast((event as CustomEvent).detail));
    mountDom(controller, { isStreaming: () => true });
    clickButton();
    const confirm = document.querySelector(
      "#laolao-context-compact-popover button.is-primary",
    ) as HTMLButtonElement;
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(controller.compact).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({ message: "当前回复完成后再整理上下文" });
  });

  it("does nothing when the snapshot already reports a busy compaction", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController(baseSnapshot({ busy: true }));
    mountDom(controller);
    clickButton();
    const confirm = document.querySelector(
      "#laolao-context-compact-popover button.is-primary",
    ) as HTMLButtonElement;
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(controller.compact).not.toHaveBeenCalled();
  });
});

describe("createContextCompactDom — context-ring viewer", () => {
  it("builds the ring viewer in the single composer-meta slot, reflecting percent/aria/level", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    mountDom(
      makeController(
        baseSnapshot({
          usage: { percent: 40 } as never,
          viewer: {
            ...baseSnapshot().viewer,
            percentText: "40%",
            ariaLabel: "上下文已使用 40%",
            level: "mid",
          },
        }),
      ),
    );
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLElement;
    expect(viewer).not.toBeNull();
    expect(viewer.querySelector(".laolao-context-viewer__percent")?.textContent).toBe("40%");
    expect(viewer.querySelector("summary")?.getAttribute("aria-label")).toBe("上下文已使用 40%");
    expect(viewer.dataset.level).toBe("mid");
  });

  it("does not render a viewer when there is no composer-meta slot", () => {
    mountDom(makeController());
    expect(document.querySelector(".laolao-context-viewer")).toBeNull();
  });

  it("does not render a viewer when more than one composer-meta slot exists", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-meta"></div><div class="agent-chat__composer-meta"></div>';
    mountDom(makeController());
    expect(document.querySelector(".laolao-context-viewer")).toBeNull();
  });

  it("keeps an already-built viewer through a transient re-render that briefly yields a second composer-meta slot", () => {
    // Regression for cle-core#437 C7 (M5 b6 real page: K2 Esc): a Lit
    // re-render (meta swap, Metre board toggling, a model-switch rebuild)
    // can momentarily leave more than one `.agent-chat__composer-meta` node
    // in the document without ever detaching the original meta -- or the
    // viewer still mounted inside it -- from the DOM. The old `metas.length
    // !== 1` deletion check nuked that still-valid, still-attached viewer
    // during the transient window, so a closed viewer could vanish and no
    // longer intercept Esc. Only an orphaned viewer (whose owning meta left
    // the document) may be pruned; a viewer still inside a live meta must
    // survive even while the slot count is momentarily not exactly one.
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    const controller = makeController();
    mountDom(controller);
    const viewer = document.querySelector(".laolao-context-viewer");
    expect(viewer).not.toBeNull();
    const stray = document.createElement("div");
    stray.className = "agent-chat__composer-meta";
    document.body.append(stray);
    controller.emit(baseSnapshot());
    expect(document.querySelector(".laolao-context-viewer")).toBe(viewer);
    expect(document.querySelectorAll(".laolao-context-viewer").length).toBe(1);
  });

  it("leaves a previously-built viewer in place (stops updating it) once the session key goes empty", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    const controller = makeController();
    mountDom(controller);
    const viewer = document.querySelector(".laolao-context-viewer");
    expect(viewer).not.toBeNull();
    controller.emit(baseSnapshot({ sessionKey: "" }));
    // renderViewer() only prunes viewers outside the single composer-meta slot;
    // an empty sessionKey makes it return early instead, so the existing node
    // is neither rebuilt nor removed.
    expect(document.querySelector(".laolao-context-viewer")).toBe(viewer);
  });

  it("opens the floating detail panel on toggle, fetching fresh capacity and rendering rows", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    const rows = [
      makeRow({ id: "messages", label: "对话", tokens: 4000, count: "12 条" }),
      makeRow({ id: "tools", label: "工具", tokens: 2000 }),
      makeRow({ id: "free", label: "空闲", tokens: 500 }),
    ];
    const controller = makeController(
      baseSnapshot({
        usage: { limit: 10000 } as never,
        viewer: {
          ...baseSnapshot().viewer,
          headTitle: "上下文",
          usedText: "6000",
          amountText: "/ 10000",
          sourceText: "本地",
          notes: "注释",
          rows,
        },
      }),
    );
    mountDom(controller);
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    expect(controller.fetchContextCapacity).toHaveBeenCalledWith({ force: true });
    const panel = document.querySelector(".laolao-context-viewer__popover") as HTMLElement;
    expect(panel.parentElement).toBe(document.body);
    expect(panel.classList.contains("is-floating")).toBe(true);
    // "free" is excluded from the usage bar but still listed in the row list.
    expect(panel.querySelectorAll(".lcv-bar > i")).toHaveLength(2);
    expect(panel.querySelectorAll(".lcv-rows > li")).toHaveLength(3);
    expect(panel.querySelector(".lcv-used")?.textContent).toBe("6000");
    expect(panel.querySelector(".lcv-note")?.textContent).toBe("注释");
  });

  it("clicking the inline compact button inside the panel closes the viewer and compacts", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    const controller = makeController(baseSnapshot({ sessionKey: "agent:main:main" }));
    mountDom(controller);
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    const panel = document.querySelector(".laolao-context-viewer__popover") as HTMLElement;
    const compactBtn = panel.querySelector(".laolao-context-viewer__compact") as HTMLButtonElement;
    compactBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(viewer.hasAttribute("open")).toBe(false);
    await flush();
    expect(controller.compact).toHaveBeenCalledWith({ sessionKey: "agent:main:main" });
  });

  it("docks the panel back into the viewer element once it is closed", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-meta"></div>';
    mountDom(makeController());
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    const panel = document.querySelector(".laolao-context-viewer__popover") as HTMLElement;
    expect(panel.parentElement).toBe(document.body);
    viewer.open = false;
    viewer.dispatchEvent(new Event("toggle"));
    expect(panel.parentElement).toBe(viewer);
    expect(panel.classList.contains("is-floating")).toBe(false);
  });

  it("closes an open viewer on Escape and returns focus to its summary only when owned", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-meta"></div><textarea id="draft">合成草稿</textarea>';
    mountDom(makeController());
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    const summary = viewer.querySelector("summary") as HTMLElement;
    const draft = document.getElementById("draft") as HTMLTextAreaElement;

    // Escape while focus is in the external draft closes the passive panel without stealing focus.
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    draft.focus();
    const externalEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    draft.dispatchEvent(externalEsc);
    expect(viewer.hasAttribute("open")).toBe(false);
    expect(externalEsc.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(draft);
    expect(draft.value).toBe("合成草稿");
    // Browser dispatches toggle after closing <details>, docking the panel back into viewer.
    viewer.dispatchEvent(new Event("toggle"));

    // Focus inside the nested panel before docking is preserved when dockPanel moves panel to body.
    viewer.open = true;
    const panel = viewer.querySelector(".laolao-context-viewer__popover") as HTMLElement;
    const compactBtn = panel.querySelector(".laolao-context-viewer__compact") as HTMLButtonElement;
    expect(panel.parentElement).toBe(viewer);
    compactBtn.focus();
    expect(document.activeElement).toBe(compactBtn);
    viewer.dispatchEvent(new Event("toggle"));
    expect(panel.parentElement).toBe(document.body);
    expect(document.activeElement).toBe(compactBtn);

    // IME composing Escape does not close the panel or prevent default.
    const imeEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    compactBtn.dispatchEvent(imeEsc);
    expect(imeEsc.defaultPrevented).toBe(false);
    expect(viewer.hasAttribute("open")).toBe(true);

    // Real Escape from inside the owned floating panel closes it and returns focus to summary.
    const ownedEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    compactBtn.dispatchEvent(ownedEsc);
    expect(ownedEsc.defaultPrevented).toBe(true);
    expect(viewer.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(summary);
  });

  it("closes an open viewer when pointerdown lands outside it", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-meta"></div><div id="outside"></div>';
    mountDom(makeController());
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    const outside = document.getElementById("outside") as HTMLElement;
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(viewer.hasAttribute("open")).toBe(false);
  });
});

describe("createContextCompactDom — compaction notice", () => {
  it("mounts the notice into the matching data-pinkie-compaction host", () => {
    document.body.innerHTML = '<div data-pinkie-compaction="agent:main:main"></div>';
    mountDom(
      makeController(
        baseSnapshot({
          sessionKey: "agent:main:main",
          compactionState: { phase: "active" } as unknown as CompactionState,
          notice: { message: "正在整理上下文", description: "保留最近的工作", elapsed: "3s" },
        }),
      ),
    );
    const host = document.querySelector(
      '[data-pinkie-compaction="agent:main:main"]',
    ) as HTMLElement;
    const notice = host.querySelector(".laolao-compaction-notice") as HTMLElement;
    expect(notice).not.toBeNull();
    expect(notice.dataset.phase).toBe("active");
    expect(notice.querySelector(".laolao-compaction-notice__copy")?.textContent).toBe(
      "正在整理上下文",
    );
    const note = notice.querySelector(".laolao-compaction-notice__note") as HTMLElement;
    expect(note.textContent).toBe("保留最近的工作");
    expect(note.hasAttribute("title")).toBe(false);
    expect(notice.querySelector(".laolao-compaction-notice__elapsed")?.textContent).toBe("3s");
  });

  it("keeps another native pane's compaction notice intact on render and dispose", () => {
    document.body.innerHTML =
      '<div data-pinkie-compaction="agent:main:a"></div><div data-pinkie-compaction="agent:main:b"></div>';
    const notice = { message: "a is compacting", description: "d", elapsed: "1s" };
    const a = makeController(baseSnapshot({ sessionKey: "agent:main:a", notice }));
    const b = makeController(baseSnapshot({ sessionKey: "agent:main:b", notice: null }));
    const aHandle = mountDom(a);
    const aNotice = document.querySelector(
      '[data-pinkie-compaction="agent:main:a"] .laolao-compaction-notice',
    );
    expect(aNotice).not.toBeNull();
    mountDom(b);
    expect(aNotice?.isConnected).toBe(true);
    b.emit(
      baseSnapshot({
        sessionKey: "agent:main:b",
        notice: { ...notice, message: "b is compacting" },
      }),
    );
    a.emit(baseSnapshot({ sessionKey: "agent:main:a", notice: { ...notice, elapsed: "2s" } }));
    const bNotice = document.querySelector(
      '[data-pinkie-compaction="agent:main:b"] .laolao-compaction-notice',
    );
    expect(aNotice?.isConnected).toBe(true);
    expect(bNotice?.textContent).toContain("b is compacting");
    aHandle.dispose();
    expect(bNotice?.isConnected).toBe(true);
  });

  it("does nothing when there is no notice on the snapshot", () => {
    document.body.innerHTML = '<div data-pinkie-compaction="agent:main:main"></div>';
    mountDom(makeController(baseSnapshot({ sessionKey: "agent:main:main", notice: null })));
    expect(document.querySelector(".laolao-compaction-notice")).toBeNull();
  });

  it("removes the notice once it no longer matches the current session", () => {
    document.body.innerHTML = '<div data-pinkie-compaction="agent:main:main"></div>';
    const controller = makeController(
      baseSnapshot({
        sessionKey: "agent:main:main",
        notice: { message: "m", description: "d", elapsed: "e" },
      }),
    );
    mountDom(controller);
    expect(document.querySelector(".laolao-compaction-notice")).not.toBeNull();
    controller.emit(baseSnapshot({ sessionKey: "agent:main:main", notice: null }));
    expect(document.querySelector(".laolao-compaction-notice")).toBeNull();
  });
});

describe("createContextCompactDom — compaction divider localization", () => {
  it("replaces the divider label text and rule aria-label with the localized copy", () => {
    document.body.innerHTML =
      '<div class="chat-divider"><div class="chat-divider__rule" aria-label="stale"></div>' +
      '<span class="chat-divider__label">stale label</span></div>';
    mountDom(makeController());
    const label = document.querySelector(".chat-divider__label") as HTMLElement;
    const rule = document.querySelector(".chat-divider__rule") as HTMLElement;
    expect(label.textContent).toBe("已整理");
    expect(rule.getAttribute("aria-label")).toBe("已整理");
  });
});

describe("createContextCompactDom — native pane ownership", () => {
  function pane(key: string) {
    const host = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey: key },
    });
    host.innerHTML =
      '<div class="agent-chat__composer-actions"></div><div class="agent-chat__composer-meta"></div>';
    document.body.append(host);
    return host;
  }

  const manual = (host: HTMLElement) =>
    host.querySelector<HTMLButtonElement>(".laolao-context-compact-btn");

  it("binds different-key native panes to their own buttons, viewers and confirmation", async () => {
    const a = pane("agent:main:a");
    const b = pane("agent:main:b");
    const ac = makeController(baseSnapshot({ sessionKey: "agent:main:a" }));
    const bc = makeController(baseSnapshot({ sessionKey: "agent:main:b" }));
    mountDom(bc);
    mountDom(ac);
    expect(manual(a)).not.toBeNull();
    expect(manual(b)).not.toBeNull();
    expect(a.querySelector(".laolao-context-viewer")).not.toBeNull();
    expect(b.querySelector(".laolao-context-viewer")).not.toBeNull();
    manual(b)!.click();
    document
      .querySelector<HTMLButtonElement>("#laolao-context-compact-popover .is-primary")!
      .click();
    await flush();
    expect(ac.compact).not.toHaveBeenCalled();
    expect(bc.compact).toHaveBeenCalledExactlyOnceWith({ sessionKey: "agent:main:b" });
  });

  it("withdraws ambiguous same-key controls and refuses an already-open confirmation", async () => {
    const a = pane("agent:main:a");
    const ac = makeController(baseSnapshot({ sessionKey: "agent:main:a" }));
    mountDom(ac);
    manual(a)!.click();
    const confirm = document.querySelector<HTMLButtonElement>(
      "#laolao-context-compact-popover .is-primary",
    )!;
    const b = pane("agent:main:a");
    confirm.click();
    await flush();
    expect(ac.compact).not.toHaveBeenCalled();
    ac.emit(baseSnapshot({ sessionKey: "agent:main:a" }));
    expect(manual(a)).toBeNull();
    expect(manual(b)).toBeNull();
    expect(document.querySelector(".laolao-context-viewer")).toBeNull();
    expect(document.querySelector("#laolao-context-compact-popover")).toBeNull();
  });

  it("does not confirm an old session after the controller and its pane switch keys", async () => {
    const a = pane("agent:main:a");
    const ac = makeController(baseSnapshot({ sessionKey: "agent:main:a" }));
    mountDom(ac);
    manual(a)!.click();
    const confirm = document.querySelector<HTMLButtonElement>(
      "#laolao-context-compact-popover .is-primary",
    )!;
    a.state.sessionKey = "agent:main:new";
    ac.emit(baseSnapshot({ sessionKey: "agent:main:new" }));
    confirm.click();
    await flush();
    expect(ac.compact).not.toHaveBeenCalled();
    expect(manual(a)).not.toBeNull();
  });
});

describe("createContextCompactDom — mount/dispose lifecycle", () => {
  it("mount() is idempotent: a second call does not re-subscribe or duplicate the button", () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController();
    const handle = createContextCompactDom({ controller, isLegacyActive: () => false });
    handle.mount();
    handle.mount();
    handles.push(handle);
    expect(controller.subscribe).toHaveBeenCalledOnce();
    expect(document.querySelectorAll(".laolao-context-compact-btn")).toHaveLength(1);
  });

  it("rebinds the manual and viewer controls to the new pane when composer slots persist", async () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"></div><div class="agent-chat__composer-meta"></div>';
    const a = makeController(baseSnapshot({ sessionKey: "agent:main:old" }));
    const b = makeController(baseSnapshot({ sessionKey: "agent:main:new" }));
    mountDom(a).dispose();
    mountDom(b);

    document.querySelector<HTMLButtonElement>(".laolao-context-compact-btn")!.click();
    document
      .querySelector<HTMLButtonElement>("#laolao-context-compact-popover .is-primary")!
      .click();
    await flush();
    const viewer = document.querySelector<HTMLDetailsElement>(".laolao-context-viewer")!;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    document.querySelector<HTMLButtonElement>(".laolao-context-viewer__compact")!.click();
    await flush();
    expect(a.compact).not.toHaveBeenCalled();
    expect(b.compact).toHaveBeenCalledTimes(2);
    expect(b.compact).toHaveBeenCalledWith({ sessionKey: "agent:main:new" });
  });

  it("does not recreate controls after a disposed pane's pending compact settles", async () => {
    document.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
    const controller = makeController();
    let finish!: (result: Awaited<ReturnType<typeof controller.compact>>) => void;
    vi.mocked(controller.compact).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const handle = mountDom(controller);
    document.querySelector<HTMLButtonElement>(".laolao-context-compact-btn")!.click();
    document
      .querySelector<HTMLButtonElement>("#laolao-context-compact-popover .is-primary")!
      .click();
    handle.dispose();
    finish({ ok: true, outcome: "complete", state: null });
    await flush();
    expect(document.querySelector(".laolao-context-compact-btn")).toBeNull();
  });

  it("dispose() tears down the popover, floating panel, and subscription so a repeat dispose is a no-op", () => {
    document.body.innerHTML =
      '<div class="agent-chat__composer-actions"></div><div class="agent-chat__composer-meta"></div>';
    const controller = makeController();
    const handle = createContextCompactDom({ controller, isLegacyActive: () => false });
    handle.mount();
    const button = document.querySelector(".laolao-context-compact-btn") as HTMLButtonElement;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const viewer = document.querySelector(".laolao-context-viewer") as HTMLDetailsElement;
    viewer.open = true;
    viewer.dispatchEvent(new Event("toggle"));
    expect(document.getElementById("laolao-context-compact-popover")).not.toBeNull();
    expect(document.querySelector(".laolao-context-viewer__popover.is-floating")).not.toBeNull();
    handle.dispose();
    expect(document.getElementById("laolao-context-compact-popover")).toBeNull();
    expect(document.querySelector(".laolao-context-viewer__popover.is-floating")).toBeNull();
    expect(controller.listenerCount()).toBe(0);
    expect(() => handle.dispose()).not.toThrow();
  });
});
