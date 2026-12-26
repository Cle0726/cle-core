import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { t } from "../../../i18n/index.ts";
import { createComposerTrayController } from "../../../lib/composer-extensions/tray.ts";
import { startSideBySideController, type SideBySideBridge } from "../side-by-side-controller.ts";
import { SIDE_BY_SIDE_WORDS } from "../side-by-side-helpers.ts";
import { renderChatRunControls, type ChatRunControlsProps } from "./chat-composer.ts";
import {
  findNativeComparisonAnchorGroup,
  renderChatThread,
  resetChatThreadPresentationState,
} from "./chat-thread.ts";
import { renderSideBySideComposerControls } from "./side-by-side-composer-controls.ts";
import type { SideBySidePanel } from "./side-by-side-panel.ts";
import "./side-by-side-panel.ts";
import sideBySideCss from "../../../styles/boot/858-side-by-side.css?raw";

const roots: HTMLElement[] = [];
const cleanups: Array<() => void> = [];

function fixture() {
  const root = document.createElement("section");
  root.className = "agent-chat__input";
  root.innerHTML = `<div class="agent-chat__composer-combobox"><textarea></textarea></div>
    <div class="agent-chat__composer-actions"></div>`;
  document.body.append(root);
  roots.push(root);
  const onToggle = vi.fn();
  const draw = (on: boolean) =>
    render(
      renderSideBySideComposerControls({
        toggleState: { on, why: "", disabled: false },
        pickRow: null,
        onToggle,
        onPickChange: vi.fn(),
      }),
      root.querySelector(".agent-chat__composer-actions")!,
    );
  draw(false);
  return { root, input: root.querySelector("textarea")!, onToggle, draw };
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) {
    dispose();
  }
  for (const root of roots.splice(0)) {
    root.remove();
  }
});

it("directly arming side-by-side returns focus only to its own composer", async () => {
  const first = fixture();
  const own = fixture();
  await page.getByRole("button", { name: "并排答" }).nth(1).click();
  expect(first.onToggle).not.toHaveBeenCalled();
  expect(own.onToggle).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(own.input);
  own.draw(true);
  await page.getByRole("button", { name: "并排答" }).nth(1).click();
  expect(own.onToggle).toHaveBeenCalledTimes(2);
  expect(document.activeElement).not.toBe(own.input);
});

it("the real native tray forwards the side-by-side toggle without moving focus to the composer", async () => {
  const f = fixture();
  const tray = createComposerTrayController({ document, window });
  cleanups.push(tray.dispose);
  await userEvent.click(f.root.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!);
  const row = document.querySelector<HTMLButtonElement>(
    '.pinkie-tray__row[data-key="sidebyside"] .pinkie-tray__item',
  )!;
  await userEvent.click(row);
  expect(f.onToggle).toHaveBeenCalledOnce();
  expect(document.activeElement).not.toBe(f.input);
  expect(
    document.activeElement?.closest('.pinkie-tray__row[data-key="sidebyside"]'),
  ).not.toBeNull();
});

it("native send accessible name follows the controller through arm, comparison, and exit", async () => {
  const key = "agent:main:send-label";
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  let phase = "running";
  const controller = startSideBySideController({
    isActive: () => true,
    getSessionKey: () => key,
    request: vi.fn(async () => ({
      ok: true,
      active: true,
      id: "comparison",
      phase,
      sides: { left: { status: "running" }, right: { status: "running" } },
    })),
  });
  cleanups.push(controller.dispose);
  const draw = (overrides: Partial<ChatRunControlsProps> = {}) => {
    const snapshot = controller.getSnapshot(key);
    render(
      renderChatRunControls({
        canAbort: false,
        connected: true,
        draft: "a synthetic question",
        hasMessages: true,
        isBusy: false,
        sending: false,
        onExport: vi.fn(),
        onNewSession: vi.fn(),
        onSend: vi.fn(),
        onStoreDraft: vi.fn(),
        sideBySideSendLabel: snapshot.supported ? snapshot.sendLabel : null,
        showSecondary: false,
        ...overrides,
      }),
      root,
    );
  };
  const send = () => root.querySelector<HTMLButtonElement>(".chat-send-btn")!;
  const name = (label: string) => page.getByRole("button", { name: label, exact: true });
  draw();
  await expect.element(name(t("chat.runControls.sendMessage"))).toBeVisible();
  expect(controller.arm(key, true, { currentModel: "p/a", availableModels: ["p/a", "p/b"] })).toBe(
    true,
  );
  draw();
  await expect.element(name("并排发送")).toBeVisible();
  controller.setPick(key, 0, "p/a");
  controller.setPick(key, 1, "p/b");
  expect(await controller.startComparison({ key, text: "synthetic", mode: "" })).toMatchObject({
    ok: true,
  });
  draw();
  const wait = "先在上面的两栏里选一边，或者都不要，再发下一句";
  await expect.element(name(wait)).toBeVisible();
  expect(send().title).toBe(wait);
  phase = "choosing";
  await controller.refresh(key);
  draw({ sending: true });
  await expect.element(name(wait)).toBeDisabled();
  draw({ canAbort: true, isBusy: true, followUpMode: "queue" });
  await expect.element(name(t("chat.runControls.queueMessage"))).toBeVisible();
  await expect.element(name(t("chat.runControls.stopGenerating"))).toBeVisible();
  draw({ draft: "", onToggleVoice: vi.fn() });
  await expect.element(name(t("chat.composer.startVoiceInput"))).toBeVisible();
  expect(await controller.discard(key)).toBe(true);
  draw();
  await expect.element(name(t("chat.runControls.sendMessage"))).toBeVisible();
  expect(send().hasAttribute("title")).toBe(false);
});

// True browser comparison of the extra native host against the old direct
// section in a scrollable column. This isolates the layout seam, not the
// whole Product comparison scene or the active RPC state.
it.each([
  [1440, false],
  [820, true],
] as const)(
  "native comparison and direct-section layout match at %ipx (night=%s)",
  async (width, night) => {
    await page.viewport(width, 800);
    const css = document.createElement("style");
    css.textContent = sideBySideCss;
    document.head.append(css);
    cleanups.push(() => css.remove());
    const wasNight = document.documentElement.hasAttribute("data-pinkie-night");
    document.documentElement.toggleAttribute("data-pinkie-night", night);
    cleanups.push(() => document.documentElement.toggleAttribute("data-pinkie-night", wasNight));
    const makeThread = () => {
      const thread = document.createElement("div");
      thread.style.cssText =
        "width: 100%; max-width: 1100px; height: 300px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;";
      for (let index = 0; index < 3; index++) {
        const row = document.createElement("div");
        row.style.cssText = "height: 60px; flex: 0 0 auto;";
        row.textContent = "Earlier turn";
        thread.append(row);
      }
      roots.push(thread);
      document.body.append(thread);
      return thread;
    };
    const native = makeThread();
    const direct = makeThread();
    const panel = document.createElement("laolao-side-by-side-panel") as SideBySidePanel;
    native.append(panel);
    for (const phase of ["running", "choosing"] as const) {
      const status = phase === "running" ? "running" : "final";
      panel.view = {
        key: "synthetic",
        metre: false,
        busy: false,
        question: "Compare these",
        texts: { left: "First answer\n".repeat(12), right: "Second answer\n".repeat(20) },
        words: SIDE_BY_SIDE_WORDS.default,
        view: { phase, sides: { left: { model: "p/a", status }, right: { model: "p/b", status } } },
      };
      await panel.updateComplete;
      expect(getComputedStyle(panel).display).toBe("contents");
      const section = panel.querySelector<HTMLElement>(".pinkie-sbs")!;
      direct.querySelector(".pinkie-sbs")?.remove();
      direct.append(section.cloneNode(true));
      const old = direct.querySelector<HTMLElement>(".pinkie-sbs")!;
      const geometry = (thread: HTMLElement, box: HTMLElement) => {
        const origin = thread.getBoundingClientRect();
        return [box, ...box.querySelectorAll<HTMLElement>("*")].map((node) => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return {
            x: rect.x - origin.x,
            y: rect.y - origin.y,
            width: rect.width,
            height: rect.height,
            color: style.color,
            background: style.backgroundColor,
          };
        });
      };
      expect(geometry(native, section)).toEqual(geometry(direct, old));
      expect(native.scrollHeight).toBe(direct.scrollHeight);
      native.scrollTop = direct.scrollTop = native.scrollHeight;
      expect(native.scrollTop).toBe(direct.scrollTop);
      native.scrollTop = direct.scrollTop = 0;
    }
  },
);

it("dimmed comparing send affordance stays scoped to its own pane, with stop unaffected", async () => {
  const css = document.createElement("style");
  css.textContent = sideBySideCss;
  document.head.append(css);
  cleanups.push(() => css.remove());
  const makePane = () => {
    const pane = document.createElement("openclaw-chat-pane");
    pane.innerHTML =
      '<div class="agent-chat__input"><button class="chat-send-btn">send</button><button class="chat-send-btn chat-send-btn--stop">stop</button></div>';
    roots.push(pane);
    document.body.append(pane);
    return pane;
  };
  const native = makePane();
  const unrelated = makePane();
  const panel = document.createElement("laolao-side-by-side-panel") as SideBySidePanel;
  native.append(panel);
  for (const phase of ["running", "choosing"] as const) {
    panel.view = {
      key: "sample",
      metre: false,
      busy: false,
      question: "",
      texts: { left: "", right: "" },
      words: SIDE_BY_SIDE_WORDS.default,
      view: { phase },
    };
    await panel.updateComplete;
    expect(getComputedStyle(native.querySelector(".chat-send-btn")!).opacity).toBe("0.45");
    expect(getComputedStyle(native.querySelector(".chat-send-btn--stop")!).opacity).toBe("1");
    expect(getComputedStyle(unrelated.querySelector(".chat-send-btn")!).opacity).toBe("1");
  }
  panel.view = null;
  await panel.updateComplete;
  expect(getComputedStyle(native.querySelector(".chat-send-btn")!).opacity).toBe("1");
});

it("places a native history comparison after its durable assistant group and falls back only when missing", async () => {
  const key = "agent:main:history-anchor";
  const messages = [
    { role: "user", timestamp: 1000, content: "First ask", __openclaw: { id: "u1" } },
    { role: "assistant", timestamp: 2000, content: "First reply", __openclaw: { id: "a1" } },
    { role: "user", timestamp: 3000, content: "Second ask", __openclaw: { id: "u2" } },
    { role: "assistant", timestamp: 4000, content: "Second reply", __openclaw: { id: "a2" } },
  ];
  const root = Object.assign(document.createElement("div"), {
    state: { sessionKey: key, chatMessages: messages },
  });
  roots.push(root);
  document.body.append(root);
  cleanups.push(() => resetChatThreadPresentationState("history-anchor"));
  let phase = "running";
  const request = vi.fn(async () => ({
    ok: true,
    active: true,
    id: "comparison",
    phase,
    sides: { left: { status: "running" }, right: { status: "running" } },
  }));
  const controller = startSideBySideController({
    isActive: () => true,
    getSessionKey: () => key,
    request,
  });
  cleanups.push(controller.dispose);
  const draw = () => {
    const snapshot = controller.getSnapshot(key);
    render(
      renderChatThread({
        paneId: "history-anchor",
        sessionKey: key,
        assistantName: "Assistant",
        assistantAvatar: null,
        loading: false,
        messages: root.state.chatMessages,
        toolMessages: [],
        streamSegments: [],
        stream: null,
        streamStartedAt: null,
        queue: [],
        showThinking: false,
        showToolCalls: false,
        sessions: null,
        onDraftChange: vi.fn(),
        onSend: vi.fn(),
        sideBySidePanel: snapshot.view
          ? {
              key,
              metre: false,
              busy: snapshot.busy,
              question: snapshot.question,
              texts: snapshot.texts,
              words: SIDE_BY_SIDE_WORDS.default,
              view: snapshot.view,
            }
          : null,
      }),
      root,
    );
  };
  draw();
  const thread = root.querySelector(".chat-thread-inner")!;
  const anchor = [...root.querySelectorAll(".chat-group.assistant")].find((group) =>
    group.textContent?.includes("First reply"),
  )!;
  expect(anchor).toBeTruthy();
  const scope = window as unknown as { Pinkie?: { sideBySide?: SideBySideBridge } };
  const bridge = scope.Pinkie?.sideBySide;
  expect(bridge).toBeDefined();
  expect(
    await bridge!.start({ pane: root, key, anchor, entryId: "u1", models: ["p/a", "p/b"] }),
  ).not.toBeNull();
  draw();
  const panel = thread.querySelector("laolao-side-by-side-panel") as SideBySidePanel;
  await panel.updateComplete;
  let direct = anchor;
  while (direct.parentElement !== thread) {
    direct = direct.parentElement!;
  }
  expect(direct.nextElementSibling).toBe(panel);
  expect(thread.querySelectorAll("laolao-side-by-side-panel")).toHaveLength(1);
  // Running to choosing retains the historic position, not the last turn.
  phase = "choosing";
  await controller.refresh(key);
  draw();
  await panel.updateComplete;
  expect(direct.nextElementSibling).toBe(panel);
  expect(panel.querySelector(".pinkie-sbs")?.getAttribute("data-phase")).toBe("choosing");
  root.state.chatMessages = messages.slice(2);
  draw();
  expect(thread.querySelectorAll("laolao-side-by-side-panel")).toHaveLength(1);
  expect(thread.lastElementChild?.tagName).toBe("LAOLAO-SIDE-BY-SIDE-PANEL");
});

it("anchors nested historical replies to their top-level owner and never guesses across duplicate groups", () => {
  const row = {
    kind: "group",
    key: "reply",
    role: "assistant",
    messages: [{ key: "m", message: { __openclaw: { id: "durable" } } }],
  };
  const top = {
    kind: "group",
    key: "process",
    role: "assistant",
    processRows: [{ kind: "group", key: "overflow", role: "assistant", overflowItems: [row] }],
  };
  expect(findNativeComparisonAnchorGroup([top], "durable", new Set())).toBe("process");
  expect(findNativeComparisonAnchorGroup([top, row], "durable", new Set())).toBeUndefined();
  expect(findNativeComparisonAnchorGroup([top], "durable", new Set(["process"]))).toBeUndefined();
  expect(findNativeComparisonAnchorGroup([top], "missing", new Set())).toBeUndefined();
});
