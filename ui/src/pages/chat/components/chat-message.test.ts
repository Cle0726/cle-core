/* @vitest-environment jsdom */

import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  sessionMentionBlock,
  sessionMentionLabel,
} from "../../../../../src/shared/chat-mention-refs.js";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { normalizeMessage } from "../../../lib/chat/message-normalizer.ts";
import { setUiTimeFormatPreference } from "../../../lib/format.ts";
import { STREAM_CURSOR_CLASS, STREAMING_ATTR } from "../stream-fx.ts";
import {
  formatChatTimestampForDisplay,
  laolaoDeliveryAttachments,
  laolaoDeliveryPath,
  renderMessageGroup,
  renderStreamGroup,
  resetAssistantAttachmentAvailabilityCacheForTest,
} from "./chat-message.ts";

const localStorageValues = vi.hoisted(() => new Map<string, string>());
const markdownRenderMock = vi.hoisted(() =>
  vi.fn(
    (value: string, _options?: { codeBlockChrome?: "copy" | "none"; fileLinks?: boolean }) => value,
  ),
);
const streamingTextRenderMock = vi.hoisted(() =>
  vi.fn((value: string) => `<div class="markdown-plain-text-fallback">${value}</div>`),
);
const streamingMarkdownRenderMock = vi.hoisted(() =>
  vi.fn(
    (value: string): Array<{ html: string } | { text: string }> => [
      { html: `<div class="streaming-markdown">${value}</div>` },
    ],
  ),
);

vi.mock("../../../local-storage.ts", () => ({
  getSafeLocalStorage: () => ({
    getItem: (key: string) => localStorageValues.get(key) ?? null,
    removeItem: (key: string) => localStorageValues.delete(key),
    setItem: (key: string, value: string) => localStorageValues.set(key, value),
  }),
}));

vi.mock("../../../components/markdown.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../components/markdown.ts")>();
  return {
    ...actual,
    toSanitizedMarkdownHtml: markdownRenderMock,
    streamingMarkdownChunks: streamingMarkdownRenderMock,
    toStreamingPlainTextHtml: streamingTextRenderMock,
  };
});

vi.mock("../../../components/icons.ts", () => ({
  icons: {},
}));

function requireFirstMockArg(
  mock: ReturnType<typeof vi.fn>,
  label: string,
): Record<string, unknown> {
  const [call] = mock.mock.calls;
  if (!call) {
    throw new Error(`expected ${label} call`);
  }
  const [arg] = call;
  if (!arg || typeof arg !== "object" || Array.isArray(arg)) {
    throw new Error(`expected ${label} payload`);
  }
  return arg;
}

function selectText(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function pointerClick(element: Element) {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
}

vi.mock("./chat-avatar.ts", () => ({
  renderChatAvatar: (role: string) => {
    const element = document.createElement("div");
    element.className = `chat-avatar ${role}`;
    return element;
  },
}));

vi.mock("../../../lib/chat/tool-display.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/chat/tool-display.ts")>();
  return {
    ...actual,
    formatToolDetail: () => undefined,
    resolveToolDisplay: ({ name, args }: { name: string; args?: unknown }) => ({
      name,
      label:
        {
          sessions_spawn: "Sub-agent",
          skill_workshop: "Skill Workshop",
          web_search: "Web Search",
        }[name] ?? name,
      icon: "zap",
      detail:
        args && typeof args === "object" && "detail" in args
          ? String((args as { detail: unknown }).detail)
          : args && typeof args === "object" && name === "skill_workshop" && "action" in args
            ? String((args as { action: unknown }).action)
            : undefined,
    }),
  };
});

type RenderMessageGroupOptions = Parameters<typeof renderMessageGroup>[1];

function expectElement<T extends Element>(
  container: Element,
  selector: string,
  constructor: new () => T,
): T {
  const element = container.querySelector<T>(selector);
  expect(element).toBeInstanceOf(constructor);
  if (!(element instanceof constructor)) {
    throw new Error(`Expected ${selector} to match ${constructor.name}`);
  }
  return element;
}

function requireFetchCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const call = fetchMock.mock.calls[index] as unknown as [string, RequestInit?] | undefined;
  if (!call) {
    throw new Error(`Expected fetch call ${index}`);
  }
  return call;
}

function requireFetchCallForUrl(fetchMock: ReturnType<typeof vi.fn>, expectedUrl: string) {
  const call = fetchMock.mock.calls.find(([url]) => url === expectedUrl) as
    | [string, RequestInit?]
    | undefined;
  if (!call) {
    throw new Error(`Expected fetch call for ${expectedUrl}`);
  }
  return call;
}

function expectSameOriginGet(init: RequestInit | undefined) {
  expect(init?.credentials).toBe("same-origin");
  expect(init?.method).toBe("GET");
}

function renderAssistantMessage(
  container: HTMLElement,
  message: unknown,
  opts: Partial<RenderMessageGroupOptions> = {},
) {
  renderGroupedMessage(container, message, "assistant", opts);
}

function renderAssistantMessages(
  container: HTMLElement,
  messages: unknown[],
  opts: Partial<RenderMessageGroupOptions> = {},
) {
  const timestamp =
    typeof messages[0] === "object" &&
    messages[0] !== null &&
    typeof (messages[0] as { timestamp?: unknown }).timestamp === "number"
      ? (messages[0] as { timestamp: number }).timestamp
      : Date.now();
  const group: MessageGroup = {
    kind: "group",
    key: "assistant-group",
    role: "assistant",
    messages: messages.map((message, index) => ({
      key: `assistant-message-${index}`,
      message,
    })),
    timestamp,
    isStreaming: false,
  };
  render(
    renderMessageGroup(group, {
      showReasoning: true,
      showToolCalls: true,
      assistantName: "OpenClaw",
      assistantAvatar: null,
      ...opts,
    }),
    container,
  );
}

function renderAssistantMessageEntries(
  container: HTMLElement,
  entries: MessageGroup["messages"],
  opts: Partial<RenderMessageGroupOptions> = {},
) {
  const group: MessageGroup = {
    kind: "group",
    key: "assistant-group",
    role: "assistant",
    messages: entries,
    timestamp: Date.now(),
    isStreaming: false,
  };
  render(
    renderMessageGroup(group, {
      showReasoning: true,
      showToolCalls: true,
      assistantName: "OpenClaw",
      assistantAvatar: null,
      ...opts,
    }),
    container,
  );
}

function renderGroupedMessage(
  container: HTMLElement,
  message: unknown,
  role: string,
  opts: Partial<RenderMessageGroupOptions> = {},
) {
  const timestamp =
    typeof message === "object" &&
    message !== null &&
    typeof (message as { timestamp?: unknown }).timestamp === "number"
      ? (message as { timestamp: number }).timestamp
      : Date.now();
  const group: MessageGroup = {
    kind: "group",
    key: `${role}-group`,
    role,
    messages: [{ key: `${role}-message`, message }],
    timestamp,
    isStreaming: false,
  };
  render(
    renderMessageGroup(group, {
      showReasoning: true,
      showToolCalls: true,
      assistantName: "OpenClaw",
      assistantAvatar: null,
      ...opts,
    }),
    container,
  );
}

function createMessageGroup(message: unknown, role: string): MessageGroup {
  const timestamp =
    typeof message === "object" &&
    message !== null &&
    typeof (message as { timestamp?: unknown }).timestamp === "number"
      ? (message as { timestamp: number }).timestamp
      : Date.now();
  return {
    kind: "group",
    key: `${role}:${timestamp}`,
    role,
    messages: [{ key: `${role}:${timestamp}:message`, message }],
    timestamp,
    isStreaming: false,
  };
}

function createAssistantCanvasBlock(params: {
  suffix: string;
  title?: string;
  url?: string;
  preferredHeight?: number;
  presentationTarget?: "assistant_message" | "tool_card";
}) {
  const viewId = `cv_inline_${params.suffix}`;
  const url = params.url ?? `/__openclaw__/canvas/documents/${viewId}/index.html`;
  const title = params.title ?? "Inline demo";
  const preferredHeight = params.preferredHeight ?? 360;
  return {
    type: "canvas",
    preview: {
      kind: "canvas",
      surface: "assistant_message",
      render: "url",
      viewId,
      title,
      url,
      preferredHeight,
    },
    rawText: JSON.stringify({
      kind: "canvas",
      view: {
        backend: "canvas",
        id: viewId,
        url,
        title,
        preferred_height: preferredHeight,
      },
      presentation: {
        target: params.presentationTarget ?? "assistant_message",
      },
    }),
  };
}

function renderMessageGroups(
  container: HTMLElement,
  groups: MessageGroup[],
  opts: Partial<RenderMessageGroupOptions> = {},
) {
  render(
    html`${groups.map((group) =>
      renderMessageGroup(group, {
        showReasoning: true,
        showToolCalls: true,
        assistantName: "OpenClaw",
        assistantAvatar: null,
        ...opts,
      }),
    )}`,
    container,
  );
}

function clearDeleteConfirmSkip() {
  localStorageValues.delete("openclaw:skipDeleteConfirm");
}

function stubAnimationFrameQueue() {
  const callbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  return () => {
    const pending = callbacks.splice(0);
    for (const callback of pending) {
      callback(performance.now());
    }
  };
}

function getLastCaptureClickListener(calls: readonly unknown[][]) {
  for (let index = calls.length - 1; index >= 0; index--) {
    const [type, listener, options] = calls[index] ?? [];
    if (type === "click" && options === true && listener) {
      return listener;
    }
  }
  return null;
}

function expectLastCaptureClickListener(calls: readonly unknown[][]): unknown {
  const listener = getLastCaptureClickListener(calls);
  expect(typeof listener).toBe("function");
  if (typeof listener !== "function") {
    throw new Error("Expected capture click listener");
  }
  return listener;
}

function countCaptureClickListenerRemovals(calls: readonly unknown[][], listener: unknown) {
  return calls.filter(
    ([type, removedListener, options]) =>
      type === "click" && options === true && removedListener === listener,
  ).length;
}

function renderDeleteConfirmFixture() {
  const container = document.createElement("div");
  container.dataset.deleteConfirmFixture = "true";
  document.body.appendChild(container);
  const onDelete = vi.fn();
  clearDeleteConfirmSkip();
  renderMessageGroups(
    container,
    [
      createMessageGroup(
        {
          role: "assistant",
          content: "hello from assistant",
          timestamp: 1000,
        },
        "assistant",
      ),
    ],
    { onDelete },
  );
  const deleteButton = container.querySelector<HTMLButtonElement>(".chat-group-delete");
  expect(deleteButton).toBeInstanceOf(HTMLButtonElement);
  return { container, deleteButton: deleteButton!, onDelete };
}

function openDeleteConfirm(deleteButton: HTMLButtonElement) {
  deleteButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function domRect(params: {
  left?: number;
  top?: number;
  width?: number;
  height?: number;
}): DOMRect {
  const left = params.left ?? 0;
  const top = params.top ?? 0;
  const width = params.width ?? 0;
  const height = params.height ?? 0;
  const rect = {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => rect,
  };
  return rect as DOMRect;
}

function stubDeleteConfirmGeometry(params: {
  trigger: { left: number; top: number; width: number; height: number };
  popover: { width: number; height: number };
  viewport: { left?: number; top?: number; width: number; height: number };
}) {
  vi.stubGlobal("innerWidth", params.viewport.width);
  vi.stubGlobal("innerHeight", params.viewport.height);
  vi.stubGlobal("visualViewport", {
    height: params.viewport.height,
    offsetLeft: params.viewport.left ?? 0,
    offsetTop: params.viewport.top ?? 0,
    width: params.viewport.width,
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("chat-group-delete")) {
        return domRect(params.trigger);
      }
      if (this.classList.contains("chat-delete-confirm")) {
        return domRect(params.popover);
      }
      return domRect({});
    },
  );
}

function clickDeleteButtonIconPath(deleteButton: HTMLButtonElement) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.appendChild(path);
  deleteButton.appendChild(icon);
  path.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function setupArmedDeleteConfirm() {
  const flushAnimationFrames = stubAnimationFrameQueue();
  const addListenerSpy = vi.spyOn(document, "addEventListener");
  const removeListenerSpy = vi.spyOn(document, "removeEventListener");
  const fixture = renderDeleteConfirmFixture();

  openDeleteConfirm(fixture.deleteButton);
  flushAnimationFrames();

  const outsideClickListener = expectLastCaptureClickListener(addListenerSpy.mock.calls);
  expect(fixture.container.querySelectorAll(".chat-delete-confirm")).toHaveLength(1);

  return { ...fixture, outsideClickListener, removeListenerSpy };
}

function expectDeleteConfirmDismissed(params: {
  container: HTMLElement;
  outsideClickListener: unknown;
  removeListenerSpy: ReturnType<typeof vi.spyOn>;
}) {
  expect(params.container.querySelector(".chat-delete-confirm")).toBeNull();
  expect(
    countCaptureClickListenerRemovals(
      params.removeListenerSpy.mock.calls,
      params.outsideClickListener,
    ),
  ).toBe(1);
}

async function flushAssistantAttachmentAvailabilityChecks() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function mediaTicketPayload(mediaTicket: string, ttlMs = 5 * 60 * 1000) {
  return {
    available: true,
    mediaTicket,
    mediaTicketExpiresAt: new Date(Date.now() + ttlMs).toISOString(),
  };
}

afterEach(() => {
  markdownRenderMock.mockClear();
  document.querySelectorAll("[data-delete-confirm-fixture]").forEach((element) => {
    element.remove();
  });
  clearDeleteConfirmSkip();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("grouped chat rendering", () => {
  it("renders a compact count for collapsed duplicate messages", () => {
    const container = document.createElement("div");
    renderAssistantMessageEntries(container, [
      {
        key: "assistant-heartbeat",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "HEARTBEAT_OK" }],
          timestamp: 1,
        },
        duplicateCount: 4,
      },
    ]);

    const badge = container.querySelector(".chat-duplicate-count");
    expect(badge?.textContent?.trim()).toBe("×4");
    expect(badge?.getAttribute("aria-label")).toBe("4 consecutive identical messages collapsed");
  });

  it("does not render the stale assistant read-aloud footer action", () => {
    const container = document.createElement("div");
    renderAssistantMessage(container, {
      role: "assistant",
      content: "hello from assistant",
      timestamp: 1000,
    });

    expect(container.querySelector(".chat-tts-btn")).toBeNull();
    expect(container.querySelector('[aria-label="Read aloud"]')).toBeNull();
  });

  it("renders assistant message actions in the footer row", () => {
    const container = document.createElement("div");
    renderAssistantMessage(container, {
      role: "assistant",
      content: "Short reply",
      timestamp: 1000,
    });

    const assistantGroup = expectElement(container, ".chat-group.assistant", HTMLElement);
    expect(assistantGroup.querySelector(".chat-bubble-actions")).toBeNull();
    expect(
      assistantGroup.querySelector(".chat-group-footer-actions .chat-copy-btn"),
    ).toBeInstanceOf(HTMLElement);

    renderGroupedMessage(
      container,
      {
        role: "user",
        content: "Short reply",
        timestamp: 1001,
      },
      "user",
    );

    const userBubble = expectElement(container, ".chat-group.user .chat-bubble", HTMLElement);
    expect(userBubble.classList.contains("has-copy")).toBe(false);
    expect(userBubble.querySelector(".chat-bubble-actions")).toBeNull();
  });

  it("uses the displayed answer for assistant message actions", () => {
    const container = document.createElement("div");
    const onOpenSidebar = vi.fn();
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "<think>internal reasoning</think>\nVisible answer",
        timestamp: 1000,
      },
      {
        onOpenSidebar,
        showReasoning: false,
      },
    );

    container.querySelector<HTMLButtonElement>(".chat-expand-btn")?.click();

    expect(requireFirstMockArg(onOpenSidebar, "sidebar open")).toMatchObject({
      kind: "markdown",
      content: "Visible answer",
    });
  });

  it("renders user markdown without code-block copy chrome", () => {
    const container = document.createElement("div");
    const markdown = "```bash\npython3 - <<'PY'\nprint('ok')\nPY\n```";

    renderGroupedMessage(
      container,
      {
        role: "user",
        content: markdown,
        timestamp: 1001,
      },
      "user",
    );

    expect(markdownRenderMock).toHaveBeenCalledWith(markdown, {
      codeBlockChrome: "none",
      fileLinks: true,
      shortFileLinks: false,
    });
  });

  it("keeps assistant markdown code-block copy chrome enabled", () => {
    const container = document.createElement("div");
    const markdown = "```bash\necho ok\n```";

    renderAssistantMessage(container, {
      role: "assistant",
      content: markdown,
      timestamp: 1000,
    });

    expect(markdownRenderMock).toHaveBeenCalledWith(markdown, {
      codeBlockChrome: "copy",
      fileLinks: true,
      shortFileLinks: true,
    });
  });

  it("positions delete confirm by message side", () => {
    const container = document.createElement("div");
    clearDeleteConfirmSkip();
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            role: "user",
            content: "hello from user",
            timestamp: 1000,
          },
          "user",
        ),
        createMessageGroup(
          {
            role: "assistant",
            content: "hello from assistant",
            timestamp: 1001,
          },
          "assistant",
        ),
      ],
      { onDelete: vi.fn() },
    );

    const userDeleteButton = container.querySelector<HTMLButtonElement>(
      ".chat-group.user .chat-group-delete",
    );
    expect(userDeleteButton).toBeInstanceOf(HTMLButtonElement);
    userDeleteButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const userConfirm = container.querySelector<HTMLElement>(
      ".chat-group.user .chat-delete-confirm",
    );
    expect(userConfirm).toBeInstanceOf(HTMLElement);
    expect([...userConfirm!.classList]).toEqual([
      "chat-delete-confirm",
      "chat-delete-confirm--left",
    ]);

    const assistantDeleteButton = container.querySelector<HTMLButtonElement>(
      ".chat-group.assistant .chat-group-delete",
    );
    expect(assistantDeleteButton).toBeInstanceOf(HTMLButtonElement);
    assistantDeleteButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    const assistantConfirm = container.querySelector<HTMLElement>(
      ".chat-group.assistant .chat-delete-confirm",
    );
    expect(assistantConfirm).toBeInstanceOf(HTMLElement);
    expect([...assistantConfirm!.classList]).toEqual([
      "chat-delete-confirm",
      "chat-delete-confirm--right",
    ]);
  });

  it("places the delete confirm below the trigger near the top viewport edge", () => {
    stubDeleteConfirmGeometry({
      trigger: { left: 20, top: 4, width: 24, height: 24 },
      popover: { width: 200, height: 96 },
      viewport: { width: 320, height: 240 },
    });
    const fixture = renderDeleteConfirmFixture();

    openDeleteConfirm(fixture.deleteButton);

    const popover = expectElement(fixture.container, ".chat-delete-confirm", HTMLElement);
    expect(popover.dataset.placement).toBe("below");
    expect(popover.style.top).toBe("34px");
    expect(popover.style.left).toBe("20px");
  });

  it("places the delete confirm above the trigger near the bottom viewport edge", () => {
    stubDeleteConfirmGeometry({
      trigger: { left: 20, top: 190, width: 24, height: 24 },
      popover: { width: 200, height: 80 },
      viewport: { width: 320, height: 240 },
    });
    const fixture = renderDeleteConfirmFixture();

    openDeleteConfirm(fixture.deleteButton);

    const popover = expectElement(fixture.container, ".chat-delete-confirm", HTMLElement);
    expect(popover.dataset.placement).toBe("above");
    expect(popover.style.top).toBe("104px");
    expect(popover.style.left).toBe("20px");
  });

  it("clamps the delete confirm horizontally inside narrow viewports", () => {
    stubDeleteConfirmGeometry({
      trigger: { left: 260, top: 120, width: 24, height: 24 },
      popover: { width: 200, height: 80 },
      viewport: { width: 320, height: 240 },
    });
    const fixture = renderDeleteConfirmFixture();

    openDeleteConfirm(fixture.deleteButton);

    const popover = expectElement(fixture.container, ".chat-delete-confirm", HTMLElement);
    expect(popover.style.left).toBe("112px");
  });

  it("clamps the delete confirm inside shifted visual viewports", () => {
    stubDeleteConfirmGeometry({
      trigger: { left: 620, top: 540, width: 24, height: 24 },
      popover: { width: 200, height: 80 },
      viewport: { left: 320, top: 300, width: 320, height: 240 },
    });
    const fixture = renderDeleteConfirmFixture();

    openDeleteConfirm(fixture.deleteButton);

    const popover = expectElement(fixture.container, ".chat-delete-confirm", HTMLElement);
    expect(popover.dataset.placement).toBe("above");
    expect(popover.style.left).toBe("432px");
    expect(popover.style.top).toBe("452px");
  });

  it("removes the delete confirm outside-click listener when Cancel dismisses it", () => {
    const fixture = setupArmedDeleteConfirm();
    const cancel = fixture.container.querySelector<HTMLButtonElement>(
      ".chat-delete-confirm__cancel",
    );

    expect(cancel).toBeInstanceOf(HTMLButtonElement);
    cancel!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expectDeleteConfirmDismissed(fixture);
    expect(fixture.onDelete).not.toHaveBeenCalled();
  });

  it("removes the delete confirm outside-click listener when Delete dismisses it", () => {
    const fixture = setupArmedDeleteConfirm();
    const confirm = fixture.container.querySelector<HTMLButtonElement>(".chat-delete-confirm__yes");

    expect(confirm).toBeInstanceOf(HTMLButtonElement);
    confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expectDeleteConfirmDismissed(fixture);
    expect(fixture.onDelete).toHaveBeenCalledTimes(1);
  });

  it("removes the delete confirm outside-click listener when an outside click dismisses it", () => {
    const fixture = setupArmedDeleteConfirm();

    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expectDeleteConfirmDismissed(fixture);
    expect(fixture.onDelete).not.toHaveBeenCalled();
  });

  it("removes the delete confirm outside-click listener when the delete button toggles it", () => {
    const fixture = setupArmedDeleteConfirm();

    openDeleteConfirm(fixture.deleteButton);

    expectDeleteConfirmDismissed(fixture);
    expect(fixture.onDelete).not.toHaveBeenCalled();
  });

  it("removes the delete confirm outside-click listener when the delete button icon toggles it", () => {
    const fixture = setupArmedDeleteConfirm();

    clickDeleteButtonIconPath(fixture.deleteButton);

    expectDeleteConfirmDismissed(fixture);
    expect(fixture.onDelete).not.toHaveBeenCalled();
  });

  it("does not attach the delete confirm outside-click listener after an immediate toggle", () => {
    const flushAnimationFrames = stubAnimationFrameQueue();
    const addListenerSpy = vi.spyOn(document, "addEventListener");
    const fixture = renderDeleteConfirmFixture();

    openDeleteConfirm(fixture.deleteButton);
    openDeleteConfirm(fixture.deleteButton);
    flushAnimationFrames();

    expect(fixture.container.querySelector(".chat-delete-confirm")).toBeNull();
    expect(getLastCaptureClickListener(addListenerSpy.mock.calls)).toBeNull();
    expect(fixture.onDelete).not.toHaveBeenCalled();
  });

  it("renders assistant context usage from input and cache tokens", () => {
    const renderUsage = (usage: Record<string, number>, contextWindow: number) => {
      const container = document.createElement("div");
      renderAssistantMessage(
        container,
        {
          role: "assistant",
          content: "Done",
          usage,
          model: "anthropic/claude-opus-4-7",
          timestamp: 1000,
        },
        { contextWindow },
      );
      return container;
    };

    const cached = renderUsage(
      {
        input: 1,
        output: 1200,
        cacheRead: 438_400,
        cacheWrite: 307,
      },
      1_000_000,
    );
    const meta = cached.querySelector<HTMLDetailsElement>("details.msg-meta");
    expect(meta?.open).toBe(false);
    const summary = meta?.querySelector<HTMLElement>(".msg-meta__summary");
    const time = summary?.querySelector<HTMLTimeElement>(".chat-group-timestamp");
    expect(time).not.toBeNull();
    expect(time?.title).toBe("");
    expect(summary?.textContent).not.toContain("Context");
    expect(summary?.getAttribute("aria-label")).toContain("Message context for");
    expect(cached.querySelector(".msg-meta__ctx")?.textContent).toBe("44% ctx");
    expect(
      Array.from(cached.querySelectorAll(".msg-meta__cache")).map((node) => node.textContent),
    ).toEqual(["R438.4k", "W307"]);

    const outputHeavy = renderUsage(
      {
        input: 1_000,
        output: 9_000,
        cacheRead: 0,
        cacheWrite: 0,
      },
      10_000,
    );
    expect(outputHeavy.querySelector(".msg-meta__ctx")?.textContent).toBe("10% ctx");
  });

  it("previews message context from the timestamp and pins it on click", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "Done",
        usage: { input: 12_000, output: 300 },
        model: "openai/gpt-5.5",
        timestamp: 1000,
      },
      { contextWindow: 100_000 },
    );

    const details = container.querySelector<HTMLDetailsElement>("details.msg-meta")!;
    const summary = details.querySelector<HTMLElement>("summary")!;
    const pointerEnter = new Event("pointerenter");
    Object.defineProperty(pointerEnter, "pointerType", { value: "mouse" });
    details.dispatchEvent(pointerEnter);
    expect(details.open).toBe(true);

    details.dispatchEvent(new Event("pointerleave"));
    expect(details.open).toBe(false);

    details.dispatchEvent(pointerEnter);
    summary.click();
    details.dispatchEvent(new Event("pointerleave"));
    expect(details.open).toBe(true);

    summary.click();
    expect(details.open).toBe(false);
  });

  it("shows the deep-think tier badge from the session thinkingLevel", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "Done",
        usage: { input: 10, output: 5 },
        model: "anthropic/claude-opus-5-5",
        timestamp: 1000,
      },
      { contextWindow: 200_000, deepThinkTier: "full" },
    );
    const badge = container.querySelector(".msg-meta__tier");
    expect(badge?.textContent?.trim()).toBe("全开档");
    expect(badge?.getAttribute("aria-label")).toBe("深度思考：全开档");
  });

  it("omits the tier badge when the session has no deep-think tier", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "Done",
        usage: { input: 10, output: 5 },
        model: "anthropic/claude-opus-5-5",
        timestamp: 1000,
      },
      { contextWindow: 200_000 },
    );
    expect(container.querySelector(".msg-meta__tier")).toBeNull();
  });

  it("shows a readable model name in message metadata instead of the raw slug", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "Done",
        usage: { input: 1, output: 1 },
        model: "mm/aws-quick/claude-opus-4-6-20260514",
        timestamp: 1000,
      },
      { contextWindow: 200_000 },
    );
    // K6-5c: the raw provider slug must not leak into the message footer.
    const model = container.querySelector(".msg-meta__model");
    expect(model?.textContent).toBe("Claude Opus 4.6 · mm");
    // K6-5c follow-up: the model name belongs on the meta row next to the
    // timestamp, not in the absolutely-positioned hover popover that straddles
    // the assistant bubble's bottom edge.
    expect(model?.closest("summary.msg-meta__summary")).not.toBeNull();
    expect(model?.closest(".msg-meta__details")).toBeNull();
    expect(container.textContent).not.toContain("aws-quick");
    expect(container.textContent).not.toContain("20260514");
  });

  it("does not render an empty context popover when only a model label is present", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: "Done",
        model: "openai/gpt-5.5",
        timestamp: 1000,
      },
      { contextWindow: 200_000 },
    );
    expect(container.querySelector(".msg-meta__model")?.textContent).toBe("GPT-5.5 · openai");
    // No usage/cost/context parts: the hover details box would be empty and
    // shows as a stray rounded outline above the timestamp in Pinkie mode.
    expect(container.querySelector(".msg-meta__details")).toBeNull();
    expect(container.querySelector("details.msg-meta")).toBeNull();
  });

  it("keeps timestamps without context metadata non-interactive", () => {
    const container = document.createElement("div");
    renderAssistantMessage(container, {
      role: "assistant",
      content: "Done",
      timestamp: 1000,
    });

    const time = container.querySelector<HTMLTimeElement>(".chat-group-timestamp");
    expect(time).not.toBeNull();
    expect(time?.closest("details.msg-meta")).toBeNull();
    expect(time?.title).not.toBe("");
  });

  it("uses the largest single assistant call for grouped context usage", () => {
    const container = document.createElement("div");

    renderAssistantMessages(
      container,
      [
        {
          role: "assistant",
          content: "Checking",
          usage: { input: 105_944, output: 100 },
          timestamp: 1000,
        },
        {
          role: "assistant",
          content: "Done",
          usage: { input: 108_577, output: 100 },
          timestamp: 1001,
        },
      ],
      { contextWindow: 258_400 },
    );

    expect(container.querySelector(".msg-meta__ctx")?.textContent).toBe("42% ctx");
    expect(container.querySelector(".msg-meta__tokens")?.textContent).toBe("↑214.5k");
  });

  it("renders full dates with message and streaming timestamps", () => {
    const container = document.createElement("div");
    const timestamp = Date.UTC(2026, 3, 24, 18, 30);

    renderAssistantMessage(container, {
      role: "assistant",
      content: "Done",
      timestamp,
    });

    const time = container.querySelector<HTMLTimeElement>(".chat-group-timestamp");
    const display = formatChatTimestampForDisplay(timestamp);
    expect(time?.dateTime).toBe(display.dateTime);
    expect(time?.textContent?.trim()).toBe(display.label);

    render(
      renderStreamGroup([
        {
          kind: "stream",
          key: `stream:${timestamp}`,
          text: "Working",
          startedAt: timestamp,
          isStreaming: true,
        },
      ]),
      container,
    );

    const streamingTime = container.querySelector<HTMLTimeElement>(".chat-group-timestamp");
    expect(streamingTime?.textContent?.trim()).toBe(display.label);
  });

  it("collapses long quoted replies in user bubbles while keeping full quote expandable", () => {
    const container = document.createElement("div");
    const quotedReply = [
      "> **碧琪:**",
      "> 现在看系统边界这页，碧琪分三步带您想。",
      "> 第一步：边界到底是什么。",
      "> 第二步：三件事，每件都按“为什么不做 -> 不做带来什么好处”想。",
      "",
      "不是让你讲ppt啊是带我先像这个一样学习的",
    ].join("\n");

    render(
      renderMessageGroup(
        {
          kind: "group",
          key: "user:quote",
          role: "user",
          messages: [{ message: { role: "user", content: quotedReply }, key: "m-quote" }],
          timestamp: 1000,
          isStreaming: false,
        },
        { showReasoning: false },
      ),
      container,
    );

    const details = container.querySelector<HTMLDetailsElement>("details.chat-user-quote");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(details?.querySelector(".chat-user-quote__label")?.textContent).toContain("引用 碧琪");
    expect(details?.querySelector(".chat-user-quote__preview")?.textContent).toContain(
      "现在看系统边界这页",
    );
    expect(container.querySelector(".chat-user-quoted-reply")?.textContent).toContain(
      "不是让你讲ppt啊是带我先像这个一样学习的",
    );
  });

  it("omits streaming bubble class for completed stream segments", () => {
    const container = document.createElement("div");

    render(
      renderStreamGroup([
        {
          kind: "stream",
          key: "stream:1",
          text: "Completed segment",
          startedAt: 1,
          isStreaming: false,
        },
      ]),
      container,
    );

    const bubble = container.querySelector(".chat-bubble");
    expect(bubble?.classList.contains("streaming")).toBe(false);
  });

  it("renders the stream-fx marker and one trailing cursor only while streaming", () => {
    const container = document.createElement("div");
    const part = (isStreaming: boolean) =>
      renderStreamGroup([
        { kind: "stream", key: "stream:fx", text: "还在写", startedAt: 1, isStreaming },
      ]);

    render(part(true), container);
    const bubble = container.querySelector<HTMLElement>(".chat-bubble.streaming")!;
    expect(bubble.getAttribute(STREAMING_ATTR)).toBe("true");
    const cursors = bubble.querySelectorAll(`.${STREAM_CURSOR_CLASS}`);
    expect(cursors).toHaveLength(1);
    expect(bubble.lastElementChild).toBe(cursors[0]);
    expect(cursors[0].getAttribute("aria-hidden")).toBe("true");
    expect(cursors[0].hasAttribute("data-cle-cursor")).toBe(true);

    render(part(false), container);
    const done = container.querySelector<HTMLElement>(".chat-bubble")!;
    expect(done.classList.contains("streaming")).toBe(false);
    expect(done.hasAttribute(STREAMING_ATTR)).toBe(false);
    expect(done.querySelector(`.${STREAM_CURSOR_CLASS}`)).toBeNull();
  });

  it("renders streaming text through the streaming markdown renderer", () => {
    const container = document.createElement("div");
    markdownRenderMock.mockClear();
    streamingMarkdownRenderMock.mockClear();
    streamingTextRenderMock.mockClear();

    render(
      renderStreamGroup([
        {
          kind: "stream",
          key: "stream:1",
          text: "**live**\nreply",
          startedAt: 1,
          isStreaming: true,
        },
      ]),
      container,
    );

    expect(markdownRenderMock).not.toHaveBeenCalled();
    expect(streamingTextRenderMock).not.toHaveBeenCalled();
    expect(streamingMarkdownRenderMock).toHaveBeenCalledWith("**live**\nreply", {
      codeBlockChrome: "copy",
      fileLinks: true,
      shortFileLinks: true,
    });
    const text = container.querySelector(".streaming-markdown");
    expect(text?.textContent).toBe("**live**\nreply");
  });

  it("keeps unfinished model output in the same live text node", async () => {
    const actual = await vi.importActual<typeof import("../../../components/markdown.ts")>(
      "../../../components/markdown.ts",
    );
    const host = document.createElement("div");
    const show = (text: string) => {
      streamingMarkdownRenderMock.mockImplementationOnce(actual.streamingMarkdownChunks);
      render(
        renderStreamGroup([
          { kind: "stream", key: "stream:1", text, startedAt: 1, isStreaming: true },
        ]),
        host,
      );
      return host.querySelector(".chat-bubble.streaming .markdown-plain-text-fallback");
    };
    const text = "未完成 & <em>不是标签</em>";
    const node = show(text)?.lastChild;
    expect(node?.nodeType).toBe(3);
    const tail = show(text + "继续");
    expect(tail?.lastChild).toBe(node);
    expect(tail?.textContent).toBe(text + "继续");
    expect(tail?.querySelector("em")).toBeNull();
  });

  it("renders a multi-segment stream run as one group with one avatar/footer", () => {
    const container = document.createElement("div");

    render(
      renderStreamGroup([
        { kind: "stream", key: "stream-seg:s:0", text: "first", startedAt: 20, isStreaming: false },
        {
          kind: "stream",
          key: "stream-seg:s:1",
          text: "second",
          startedAt: 10,
          isStreaming: false,
        },
        { kind: "stream", key: "stream:s:live", text: "third", startedAt: 30, isStreaming: true },
      ]),
      container,
    );

    expect(container.querySelectorAll(".chat-group.assistant")).toHaveLength(1);
    expect(container.querySelectorAll(".chat-avatar.assistant")).toHaveLength(1);
    expect(container.querySelectorAll(".chat-group-footer")).toHaveLength(1);
    // One bubble per segment, all under the single group.
    expect(container.querySelectorAll(".chat-bubble")).toHaveLength(3);
    // Footer time anchors to the earliest segment start, not render order.
    const display = formatChatTimestampForDisplay(10);
    expect(container.querySelector(".chat-group-timestamp")?.textContent?.trim()).toBe(
      display.label,
    );
  });

  it("renders a reading-indicator-only run as one group with no footer", () => {
    const container = document.createElement("div");

    render(renderStreamGroup([{ kind: "reading-indicator", key: "reading" }]), container);

    expect(container.querySelectorAll(".chat-group.assistant")).toHaveLength(1);
    expect(container.querySelectorAll(".chat-avatar.assistant")).toHaveLength(1);
    expect(container.querySelector(".chat-reading-indicator")).not.toBeNull();
    expect(container.querySelector(".chat-group-footer")).toBeNull();
  });

  it("shows an @-mentioned conversation without the excerpt and opens it", () => {
    const label = sessionMentionLabel("旅行计划");
    const key = "agent:main:dashboard:trip";
    const block = sessionMentionBlock({ label, title: "旅行计划", excerpt: "用户：去杭州", key });
    const message = {
      role: "user",
      content: [{ type: "text", text: `${label} 帮我对一下\n\n${block}` }],
      timestamp: 1000,
    };
    const container = document.createElement("div");
    renderGroupedMessage(container, message, "user", {});

    const bubble = expectElement(container, ".chat-bubble", HTMLDivElement);
    expect(bubble.textContent).not.toContain("去杭州");
    expect(bubble.dataset.messageText).toBe(`${label} 帮我对一下`);
    expect(markdownRenderMock).toHaveBeenLastCalledWith(
      `${label} 帮我对一下`,
      expect.objectContaining({ mentions: [{ label, title: "旅行计划", sessionKey: key }] }),
    );

    const chip = document.createElement("button");
    chip.className = "pinkie-mention-ref";
    chip.dataset.sessionKey = key;
    bubble.append(chip);
    const opened: unknown[] = [];
    const listen = (event: Event) => opened.push((event as CustomEvent).detail);
    window.addEventListener("pinkie:open-session-in-mode", listen);
    document.body.append(container);
    chip.click();
    window.removeEventListener("pinkie:open-session-in-mode", listen);
    container.remove();
    expect(opened).toEqual([{ sessionKey: key }]);
  });

  it("renders configured local user names", () => {
    const renderUser = (opts: Partial<RenderMessageGroupOptions>) => {
      const container = document.createElement("div");
      renderGroupedMessage(
        container,
        {
          role: "user",
          content: "hello",
          timestamp: 1000,
        },
        "user",
        opts,
      );
      return container;
    };

    const named = renderUser({ userName: "Buns" });
    const sender = named.querySelector<HTMLElement>(".chat-group.user .chat-sender-name");
    expect(sender?.textContent).toBe("Buns");

    const avatar = named.querySelector<HTMLElement>(".chat-avatar.user");
    expect(avatar?.tagName).toBe("DIV");
  });

  it("uses assistant senderLabel for forwarded assistant-side groups", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "forwarded-group",
      role: "assistant",
      senderLabel: "Forwarded from main",
      messages: [
        {
          key: "forwarded-message",
          message: { role: "assistant", content: "forwarded report", timestamp: 1000 },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    render(
      renderMessageGroup(group, {
        showReasoning: true,
        showToolCalls: true,
        assistantName: "OpenClaw",
        assistantAvatar: null,
      }),
      container,
    );

    const sender = container.querySelector<HTMLElement>(".chat-group.assistant .chat-sender-name");
    expect(sender?.textContent).toBe("Forwarded from main");
  });

  it("collapses consecutive tool results into an activity group", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read_file",
            content: "File one",
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "run_command",
            content: "Command output",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group], {
      isToolMessageExpanded: (id) => (id === "activity:tool-group" ? false : undefined),
    });

    const activity = expectElement(container, ".chat-activity-group__summary", HTMLButtonElement);
    expect(activity.textContent).toContain("Activity: 2 tools");
    expect(activity.querySelector(".chat-activity-group__preview")).toBeNull();
    expect(activity.textContent).not.toContain("read_file");
    expect(activity.textContent).not.toContain("run_command");
    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();
  });

  it("classifies tool rows and shows the kind summary on the activity header", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const group: MessageGroup = {
      kind: "group",
      key: "tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "web_search",
            content: "Search results",
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "read_file",
            content: "File contents",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group], {
      isToolMessageExpanded: (id) => (id === "activity:tool-group" ? true : undefined),
    });

    // Each rendered tool row carries the resolved kind for styling/testing.
    const rows = Array.from(container.querySelectorAll("[data-tool-kind]"));
    expect(rows.map((row) => row.getAttribute("data-tool-kind"))).toEqual(["search", "read"]);

    // Each row also carries a colored kind dot, matched to the same kind.
    const dots = Array.from(container.querySelectorAll(".chat-tool-dot"));
    expect(dots.map((dot) => dot.getAttribute("data-kind"))).toEqual(["search", "read"]);

    // The header keeps its native label and adds the classified summary.
    const summary = expectElement(container, ".chat-activity-group__summary", HTMLButtonElement);
    expect(summary.textContent).toContain("Activity: 2 tools");
    const kindSummary = expectElement(container, ".chat-activity-group__kinds", HTMLElement);
    expect(kindSummary.textContent).toContain("共 2 项工具调用");
    expect(kindSummary.textContent).toContain("搜索 1");
    expect(kindSummary.textContent).toContain("读取 1");
    const footer = expectElement(container, ".chat-tool-stream-footer", HTMLElement);
    expect(footer.textContent?.trim()).toBe("共 2 项工具调用 · 搜索 1 · 读取 1");
    expect(footer.classList.contains("chat-tool-stream-footer--live")).toBe(false);
    expect(footer.parentElement?.lastElementChild).toBe(footer);
  });

  it.each([false, true])("renders live tool rows with legacy stream present: %s", (legacy) => {
    const container = document.createElement("div");
    document.body.append(container);
    const group: MessageGroup = {
      kind: "group",
      key: "live-tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read_file",
            content: "File one",
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "run_command",
            content: "Command output",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: true,
    };

    if (legacy) {
      vi.stubGlobal("__laolaoToolStream", { refresh: vi.fn() });
    }
    try {
      renderMessageGroups(container, [group], {
        isToolMessageExpanded: (id) => (id === "activity:live-tool-group" ? true : undefined),
      });
    } finally {
      if (legacy) {
        vi.unstubAllGlobals();
      }
    }

    const live = Array.from(container.querySelectorAll("[data-tool-live]"));
    expect(live).toHaveLength(1);
    expect(live[0]?.getAttribute("data-tool-kind")).toBe("exec");
    // Only the live row gets the pulsing badge; the dot still marks every row.
    const badges = Array.from(container.querySelectorAll(".chat-tool-live-badge"));
    expect(badges).toHaveLength(legacy ? 0 : 1);
    if (!legacy) {
      expect(live[0]?.querySelector(".chat-tool-live-badge")).not.toBeNull();
    }
    const dots = Array.from(container.querySelectorAll(".chat-tool-dot"));
    expect(dots.map((dot) => dot.getAttribute("data-kind"))).toEqual(
      legacy ? [] : ["read", "exec"],
    );
    // Summary wording switches to the running form.
    const kindSummary = expectElement(container, ".chat-activity-group__kinds", HTMLElement);
    expect(kindSummary.textContent).toContain("工具实时输出");
    const footer = container.querySelector(".chat-tool-stream-footer");
    if (legacy) {
      expect(footer).toBeNull();
    } else {
      expect(footer?.textContent?.trim()).toBe("工具实时输出 · 已完成 2 项 · 读取 1 · 命令 1");
      expect(footer?.classList.contains("chat-tool-stream-footer--live")).toBe(true);
    }
  });

  it("decorates only the last activity group and leaves historical disclosure user-controlled", () => {
    const container = document.createElement("div");
    const makeGroup = (key: string): MessageGroup => ({
      kind: "group",
      key,
      role: "tool",
      messages: ["read_file", "run_command"].map((toolName, i) => ({
        key: `${key}-${i}`,
        message: {
          role: "toolResult",
          toolCallId: `${key}-${i}`,
          toolName,
          content: "Fixture result",
          timestamp: 1000 + i,
        },
      })),
      timestamp: 1000,
      isStreaming: true,
    });
    const groups = [makeGroup("past"), makeGroup("current")];
    const onToggleToolMessageExpanded = vi.fn();
    const opts = {
      latestToolActivityKey: "current",
      isToolMessageExpanded: (id: string) => id === "activity:current",
      onToggleToolMessageExpanded,
    };
    renderMessageGroups(container, groups, opts);
    const [past, latest] = container.querySelectorAll(".chat-activity-group");
    expect(past?.querySelector(".chat-activity-group__body")).toBeNull();
    expect(latest?.querySelector(".chat-tool-stream-footer")?.textContent?.trim()).toBe(
      "工具实时输出 · 已完成 2 项 · 读取 1 · 命令 1",
    );
    expect(onToggleToolMessageExpanded).not.toHaveBeenCalled();

    renderMessageGroups(container, groups, {
      ...opts,
      isToolMessageExpanded: () => true,
    });
    const historical = container.querySelector(".chat-activity-group")!;
    expect(historical.querySelector(".chat-activity-group__body")).not.toBeNull();
    expect(historical.querySelector(".chat-tool-stream-footer")).toBeNull();
    expect(historical.querySelector(".chat-activity-group__kinds")).toBeNull();
    expect(historical.querySelector("[data-tool-live]")).toBeNull();
    expect(onToggleToolMessageExpanded).not.toHaveBeenCalled();
  });

  it("never auto-expands a collapsed tool group and adds no live marker", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const group: MessageGroup = {
      kind: "group",
      key: "collapsed-tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read_file",
            content: "File one",
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "run_command",
            content: "Command output",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: true,
    };

    renderMessageGroups(container, [group], {
      isToolMessageExpanded: (id) => (id === "activity:collapsed-tool-group" ? false : undefined),
    });

    // v2 safety: a collapsed group stays collapsed even while the run is live.
    expect(container.querySelector(".chat-activity-group.is-open")).toBeNull();
    expect(container.querySelector(".chat-activity-group__body")).toBeNull();
    expect(container.querySelector("[data-tool-live]")).toBeNull();
  });

  it("passes the effective default-expanded activity state to the toggle handler", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const onToggleToolMessageExpanded = vi.fn();
    const group: MessageGroup = {
      kind: "group",
      key: "tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read_file",
            isError: true,
            content: JSON.stringify({ error: "Read failed" }),
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "run_command",
            content: "Command output",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group], { onToggleToolMessageExpanded });

    expect(container.querySelector(".chat-activity-group.is-open")).toBeInstanceOf(HTMLElement);
    const activitySummary = expectElement(
      container,
      ".chat-activity-group__summary",
      HTMLButtonElement,
    );
    expect(activitySummary.classList.contains("chat-activity-group__summary--error")).toBe(true);
    expect(activitySummary.getAttribute("aria-label")).toContain("includes errors");
    expect(activitySummary.querySelector(".chat-activity-group__badge")).toBeNull();
    const errorSummary = expectElement(
      container,
      ".chat-tool-msg-summary--error",
      HTMLButtonElement,
    );
    expect(errorSummary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe(
      "Tool error",
    );
    expect(errorSummary.querySelector(".chat-tool-msg-summary__error-badge")).toBeNull();
    selectText(expectElement(activitySummary, ".chat-activity-group__label", HTMLElement));
    pointerClick(activitySummary);
    expect(onToggleToolMessageExpanded).not.toHaveBeenCalled();

    window.getSelection()?.removeAllRanges();
    activitySummary.click();

    expect(onToggleToolMessageExpanded).toHaveBeenCalledWith("activity:tool-group", true);
    container.remove();
  });

  it("keeps succeeded grouped tool activity collapsed without error styling", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "tool-group",
      role: "tool",
      turnSucceeded: true,
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "web_search",
            isError: true,
            content: JSON.stringify({ error: "No matches" }),
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "read_file",
            content: "Fallback context",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group]);

    expect(container.querySelector(".chat-activity-group.is-open")).toBeNull();
    expect(container.querySelector(".chat-activity-group__summary--error")).toBeNull();
    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();
  });

  it("keeps recovered coalesced tool failures neutral in the activity list", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "recovered-tool-group",
      role: "tool",
      turnSucceeded: true,
      messages: [
        {
          key: "recovered-tool-message",
          message: {
            role: "assistant",
            isError: true,
            content: [
              {
                type: "tool_use",
                id: "call-recovered",
                name: "bash",
                input: { command: "run fallback" },
              },
              {
                type: "tool_result",
                id: "call-recovered",
                name: "bash",
                text: "Primary path failed",
                isError: true,
              },
            ],
            timestamp: 1000,
          },
        },
        {
          key: "recovered-followup",
          message: {
            role: "toolResult",
            toolCallId: "call-followup",
            toolName: "read_file",
            content: "Fallback context",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group], {
      isToolMessageExpanded: (id) => id === "activity:recovered-tool-group",
    });

    const summaries = container.querySelectorAll(".chat-tool-msg-summary");
    expect(summaries).toHaveLength(2);
    expect(container.querySelector(".chat-tool-msg-summary--error")).toBeNull();
    expect(summaries[0]?.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("bash");
  });

  it("hides grouped tool activity when tool calls are disabled", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "tool-group",
      role: "tool",
      messages: [
        {
          key: "tool-message-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read_file",
            content: "File one",
            timestamp: 1000,
          },
        },
        {
          key: "tool-message-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "run_command",
            content: "Command output",
            timestamp: 1001,
          },
        },
      ],
      timestamp: 1000,
      isStreaming: false,
    };

    renderMessageGroups(container, [group], { showToolCalls: false });

    expect(container.querySelector(".chat-activity-group")).toBeNull();
  });

  it("keeps inline tool cards collapsed by default and renders expanded state", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-1",
      role: "assistant",
      toolCallId: "call-1",
      content: [
        {
          type: "toolcall",
          id: "call-1",
          name: "browser.open",
          arguments: { url: "https://example.com" },
        },
        {
          type: "toolresult",
          id: "call-1",
          name: "browser.open",
          text: "Opened page",
        },
      ],
      timestamp: Date.now(),
    };
    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => false,
    });

    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();

    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => true,
    });

    const blocks = Array.from(container.querySelectorAll(".chat-tool-card__block"));
    expect(
      blocks.map((block) => block.querySelector(".chat-tool-card__block-label")?.textContent),
    ).toEqual(["Tool input", "Tool output"]);
    expect(blocks.map((block) => block.querySelector("code")?.textContent)).toEqual([
      '{\n  "url": "https://example.com"\n}',
      "Opened page",
    ]);
  });

  it("shows a file change as removed and added lines instead of raw arguments", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-diff",
      role: "assistant",
      toolCallId: "call-diff",
      content: [
        {
          type: "toolcall",
          id: "call-diff",
          name: "code_edit",
          arguments: { path: "src/a.ts", old_text: "keep\nold\n", new_text: "keep\nnew\nmore\n" },
        },
        { type: "toolresult", id: "call-diff", name: "code_edit", text: "已改 src/a.ts" },
      ],
      timestamp: Date.now(),
    };
    renderAssistantMessage(container, message, { isToolMessageExpanded: () => false });
    expect(container.querySelector(".chat-tool-diffstat__add")?.textContent).toBe("+2");
    expect(container.querySelector(".chat-tool-diffstat__del")?.textContent).toBe("−1");

    renderAssistantMessage(container, message, { isToolMessageExpanded: () => true });
    expect(
      Array.from(container.querySelectorAll(".chat-tool-diff__line")).map(
        (line) =>
          `${line.getAttribute("data-kind")}:${line.querySelector(".chat-tool-diff__text")?.textContent}`,
      ),
    ).toEqual(["ctx:keep", "del:old", "add:new", "add:more"]);
    expect(
      Array.from(container.querySelectorAll(".chat-tool-card__block-label")).map(
        (label) => label.textContent,
      ),
    ).toEqual(["Tool output"]);
  });

  it("keeps the raw arguments and no line counts for a failed file change", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-diff-failed",
      role: "assistant",
      toolCallId: "call-diff-failed",
      content: [
        {
          type: "toolcall",
          id: "call-diff-failed",
          name: "edit",
          arguments: { path: "a.ts", edits: [{ oldText: "x", newText: "y" }] },
        },
        {
          type: "toolresult",
          id: "call-diff-failed",
          name: "edit",
          text: "Could not find the text",
          isError: true,
        },
      ],
      timestamp: Date.now(),
    };
    renderAssistantMessage(container, message, { isToolMessageExpanded: () => true });
    expect(container.querySelector(".chat-tool-diff")).toBeNull();
    expect(container.querySelector(".chat-tool-diffstat")).toBeNull();
    expect(container.querySelector(".chat-tool-card__block code")?.textContent).toContain(
      '"edits"',
    );
  });

  it("reads an apply_patch call file by file", () => {
    const container = document.createElement("div");
    const input = [
      "*** Begin Patch",
      "*** Add File: n.txt",
      "+hello",
      "*** Update File: a.txt",
      "@@",
      " ",
      "-old",
      "+new",
      "*** Delete File: gone.txt",
      "*** End Patch",
    ].join("\n");
    renderAssistantMessage(
      container,
      {
        id: "assistant-patch",
        role: "assistant",
        toolCallId: "call-patch",
        content: [
          { type: "toolcall", id: "call-patch", name: "apply_patch", arguments: { input } },
        ],
        timestamp: Date.now(),
      },
      { isToolMessageExpanded: () => true },
    );
    expect(
      Array.from(container.querySelectorAll(".chat-tool-diff__file")).map((file) => [
        file.getAttribute("data-action"),
        file.querySelectorAll(".chat-tool-diff__line").length,
      ]),
    ).toEqual([
      ["create", 1],
      ["edit", 3],
      ["delete", 0],
    ]);
  });

  it("classifies a standalone historical build call without guessing from its output", () => {
    const container = document.createElement("div");
    const message = {
      id: "synthetic-build",
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "build-call",
          name: "exec",
          arguments: { command: "npm run build" },
        },
      ],
      timestamp: 1000,
    };
    renderAssistantMessage(container, message, { isToolMessageExpanded: () => false });
    expect(container.querySelector(".chat-tool-msg-summary")?.getAttribute("data-tool-kind")).toBe(
      "build",
    );
    expect(container.querySelector(".chat-tool-dot")?.getAttribute("data-kind")).toBe("build");
    renderAssistantMessage(
      container,
      { role: "toolResult", toolName: "exec", content: "npm run build", timestamp: 1001 },
      { isToolMessageExpanded: () => false },
    );
    expect(container.querySelector(".chat-tool-msg-summary")?.getAttribute("data-tool-kind")).toBe(
      "exec",
    );
  });

  it("includes structured build classification in the expanded activity summary", () => {
    const container = document.createElement("div");
    const group: MessageGroup = {
      kind: "group",
      key: "build-group",
      role: "tool",
      timestamp: 1000,
      isStreaming: false,
      messages: [
        {
          key: "build-a",
          message: {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                id: "build-a",
                name: "exec",
                arguments: { command: "npm run build" },
              },
            ],
            timestamp: 1000,
          },
        },
        {
          key: "plain-b",
          message: {
            role: "toolResult",
            toolName: "exec",
            content: "npm run build",
            timestamp: 1001,
          },
        },
      ],
    };
    renderMessageGroups(container, [group], { isToolMessageExpanded: () => true });
    expect(container.querySelector(".chat-activity-group__kinds")?.textContent).toContain("构建 1");
    expect(container.querySelector(".chat-activity-group__kinds")?.textContent).toContain("命令 1");
  });

  it("renders expanded standalone tool-call rows", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-4b",
      role: "assistant",
      toolCallId: "call-4b",
      content: [
        {
          type: "toolcall",
          id: "call-4b",
          name: "sessions_spawn",
          arguments: { mode: "session", thread: true },
        },
      ],
      timestamp: Date.now(),
    };
    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => false,
    });

    expectElement(container, ".chat-bubble--tool-shell", HTMLElement);
    const summary = container.querySelector<HTMLElement>(".chat-tool-msg-summary");
    expect(summary?.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Sub-agent");
    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();

    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => true,
    });

    expect(container.querySelector(".chat-tool-card__block-label")?.textContent).toBe("Tool input");
    expect(container.querySelector(".chat-tool-card__block code")?.textContent).toBe(
      '{\n  "mode": "session",\n  "thread": true\n}',
    );
  });

  it("renders assistant tool content as a flat concise tool row without a top-level call id", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-tool-content",
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call-content-only",
          name: "bash",
          input: { command: "bash" },
        },
      ],
      timestamp: Date.now(),
    };

    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => false,
    });

    expectElement(container, ".chat-bubble--tool-shell", HTMLElement);
    const summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("bash");
    expect(summary.querySelector(".chat-tool-msg-summary__names")).toBeNull();
  });

  it("keeps top-level tool-name results collapsed", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        toolName: "bash",
        content: "A long tool result that should stay behind the disclosure.",
        timestamp: Date.now(),
      },
      { isToolMessageExpanded: () => false },
    );

    expectElement(container, ".chat-bubble--tool-shell", HTMLElement);
    expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();
    expect(container.querySelector(".chat-text")).toBeNull();
  });

  it("omits normalized duplicate names from standalone tool results", () => {
    const container = document.createElement("div");
    const message = {
      role: "toolResult",
      toolCallId: "call-heartbeat",
      toolName: "heartbeat_respond",
      content: [
        {
          type: "tool_result",
          name: "heartbeat_respond",
          text: "Acknowledged",
        },
      ],
      timestamp: Date.now(),
    };

    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => false,
    });

    const summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe(
      "heartbeat_respond",
    );
    expect(summary.querySelector(".chat-tool-msg-summary__names")).toBeNull();
  });

  it("cleans collapsed tool connector copy while preserving expanded raw input", () => {
    const container = document.createElement("div");
    const message = {
      id: "assistant-string-tool",
      role: "assistant",
      toolCallId: "call-string-tool",
      content: [
        {
          type: "toolcall",
          id: "call-string-tool",
          name: "presentation_create",
          arguments: "with Example Deck",
        },
      ],
      timestamp: Date.now(),
    };
    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => false,
    });

    expect(container.querySelector(".chat-tool-msg-summary__label")?.textContent?.trim()).toBe(
      "presentation_create",
    );
    expect(container.querySelector(".chat-tool-msg-summary__names")?.textContent?.trim()).toBe(
      "Example Deck",
    );
    expect(container.querySelector(".chat-tool-msg-summary")?.textContent).not.toContain(
      "with Example Deck",
    );

    renderAssistantMessage(container, message, {
      isToolMessageExpanded: () => true,
    });

    expect(container.querySelector(".chat-tool-msg-body")?.textContent).not.toContain(
      "presentation_create",
    );
    expect(container.querySelector(".chat-tool-card__block code")?.textContent).toBe(
      "with Example Deck",
    );
  });

  it("renders expanded tool output rows and their json content", () => {
    const container = document.createElement("div");
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            id: "assistant-5",
            role: "assistant",
            toolCallId: "call-5",
            content: [
              {
                type: "toolcall",
                id: "call-5",
                name: "sessions_spawn",
                arguments: { mode: "session", thread: true },
              },
            ],
            timestamp: Date.now(),
          },
          "assistant",
        ),
        createMessageGroup(
          {
            id: "tool-5",
            role: "tool",
            toolCallId: "call-5",
            toolName: "sessions_spawn",
            content: JSON.stringify(
              {
                status: "error",
                error: "Session mode is unavailable for this target.",
                childSessionKey: "agent:test:subagent:abc123",
              },
              null,
              2,
            ),
            timestamp: Date.now() + 1,
          },
          "tool",
        ),
      ],
      {
        isToolExpanded: () => true,
        isToolMessageExpanded: () => true,
      },
    );

    const blocks = Array.from(container.querySelectorAll(".chat-tool-card__block"));
    expect(
      blocks.map((block) => block.querySelector(".chat-tool-card__block-label")?.textContent),
    ).toEqual(["Tool input", "Tool error"]);
    expect(blocks[0]?.querySelector("code")?.textContent).toBe(
      '{\n  "mode": "session",\n  "thread": true\n}',
    );
    expect(JSON.parse(blocks[1]?.querySelector("code")?.textContent ?? "{}")).toEqual({
      status: "error",
      error: "Session mode is unavailable for this target.",
      childSessionKey: "agent:test:subagent:abc123",
    });
  });

  it("respects explicit success on collapsed standalone tool-result summaries", () => {
    const container = document.createElement("div");
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            id: "tool-error-collapsed",
            role: "toolResult",
            toolCallId: "call-error-collapsed",
            toolName: "web_search",
            isError: false,
            content: JSON.stringify({
              error: "missing_brave_api_key",
              message: "BRAVE_API_KEY is not configured",
            }),
            timestamp: Date.now(),
          },
          "tool",
        ),
      ],
      {
        isToolMessageExpanded: () => false,
      },
    );

    const summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.classList.contains("chat-tool-msg-summary--error")).toBe(false);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Tool output");
    expect(summary.querySelector(".chat-tool-msg-summary__names")?.textContent).toBe("web_search");
    expect(summary.querySelector(".chat-tool-msg-summary__error-badge")).toBeNull();
    expect(container.querySelector(".chat-tool-msg-body")).toBeNull();
  });

  it("respects explicit success on MCP-style standalone tool-result summaries", () => {
    const container = document.createElement("div");
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            id: "tool-error-collapsed-mcp",
            role: "toolResult",
            toolCallId: "call-error-collapsed-mcp",
            toolName: "memory_forget",
            isError: false,
            content: JSON.stringify({
              isError: true,
              content: [{ type: "text", text: "Tool error: boom" }],
            }),
            timestamp: Date.now(),
          },
          "tool",
        ),
      ],
      {
        isToolMessageExpanded: () => false,
      },
    );

    const summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.classList.contains("chat-tool-msg-summary--error")).toBe(false);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Tool output");
    expect(summary.querySelector(".chat-tool-msg-summary__names")?.textContent).toBe(
      "memory_forget",
    );
    expect(summary.querySelector(".chat-tool-msg-summary__error-badge")).toBeNull();
  });

  it("marks status-only standalone tool-result summaries as errors", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const onToggleToolMessageExpanded = vi.fn();
    const groups = [
      createMessageGroup(
        {
          id: "tool-status-error",
          role: "toolResult",
          toolCallId: "call-status-error",
          toolName: "sessions_spawn",
          content: JSON.stringify({ status: "error" }, null, 2),
          timestamp: Date.now(),
        },
        "tool",
      ),
    ];

    renderMessageGroups(container, groups, {
      isToolMessageExpanded: () => false,
      onToggleToolMessageExpanded,
    });

    let summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.classList.contains("chat-tool-msg-summary--error")).toBe(true);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Tool error");
    expect(summary.querySelector(".chat-tool-msg-summary__names")?.textContent).toBe("Sub-agent");
    expect(summary.querySelector(".chat-tool-msg-summary__error-badge")).toBeNull();
    selectText(expectElement(summary, ".chat-tool-msg-summary__label", HTMLElement));
    pointerClick(summary);
    expect(onToggleToolMessageExpanded).not.toHaveBeenCalled();

    window.getSelection()?.removeAllRanges();
    summary.click();
    expect(onToggleToolMessageExpanded).toHaveBeenCalledOnce();

    renderMessageGroups(container, groups, {
      isToolMessageExpanded: () => true,
    });

    summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.classList.contains("chat-tool-msg-summary--error")).toBe(true);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Tool error");
    expect(
      JSON.parse(container.querySelector(".chat-json-content code")?.textContent ?? "{}"),
    ).toEqual({ status: "error" });
    container.remove();
  });

  it("keeps succeeded standalone tool-result summaries collapsed without error styling", () => {
    const container = document.createElement("div");
    const groups = [
      {
        ...createMessageGroup(
          {
            id: "tool-status-error",
            role: "toolResult",
            toolCallId: "call-status-error",
            toolName: "sessions_spawn",
            content: JSON.stringify({ status: "error" }, null, 2),
            timestamp: Date.now(),
          },
          "tool",
        ),
        turnSucceeded: true,
      },
    ];

    renderMessageGroups(container, groups, {
      isToolMessageExpanded: () => false,
    });

    const summary = expectElement(container, ".chat-tool-msg-summary", HTMLButtonElement);
    expect(summary.classList.contains("chat-tool-msg-summary--error")).toBe(false);
    expect(summary.querySelector(".chat-tool-msg-summary__label")?.textContent).toBe("Tool output");
    expect(summary.querySelector(".chat-tool-msg-summary__error-badge")).toBeNull();
  });

  it("collapses an inline tool call while keeping matching tool output visible", () => {
    const container = document.createElement("div");
    const groups = [
      createMessageGroup(
        {
          id: "assistant-tool-messages",
          role: "assistant",
          toolCallId: "call-tool-messages",
          content: [
            {
              type: "toolcall",
              id: "call-tool-messages",
              name: "sessions_spawn",
              arguments: { mode: "session", thread: true },
            },
          ],
          timestamp: Date.now(),
        },
        "assistant",
      ),
      createMessageGroup(
        {
          id: "tool-tool-messages",
          role: "tool",
          toolCallId: "call-tool-messages",
          toolName: "sessions_spawn",
          content: JSON.stringify({ status: "error" }, null, 2),
          timestamp: Date.now() + 1,
        },
        "tool",
      ),
    ];
    renderMessageGroups(container, groups, {
      isToolMessageExpanded: () => true,
    });

    expect(container.querySelector(".chat-tool-card__block-label")?.textContent).toBe("Tool input");
    expect(container.querySelector(".chat-tool-card__block code")?.textContent).toBe(
      '{\n  "mode": "session",\n  "thread": true\n}',
    );
    expect(
      JSON.parse(container.querySelector(".chat-json-content code")?.textContent ?? "{}"),
    ).toEqual({
      status: "error",
    });

    renderMessageGroups(container, groups, {
      isToolMessageExpanded: (messageId) => !messageId.startsWith("toolmsg:assistant:"),
    });

    expect(container.querySelector(".chat-tool-card__block")).toBeNull();
    expect(
      JSON.parse(container.querySelector(".chat-json-content code")?.textContent ?? "{}"),
    ).toEqual({
      status: "error",
    });
  });

  it.each(["user", "assistant"])(
    "opens the %s thumbnail once via the lightbox click path",
    (role) => {
      const container = document.createElement("div");
      const url = "https://example.com/photo.png";
      const content = role === "user" ? [{ type: "image", url }] : `MEDIA:${url}`;
      renderGroupedMessage(container, { role, content, timestamp: 1 }, role);
      const image = expectElement(container, ".chat-message-image", HTMLImageElement);
      expect(image.tabIndex).toBe(0);
      expect(image.getAttribute("role")).toBe("button");
      const clicks = vi.fn((event: Event) => event.stopImmediatePropagation());
      container.addEventListener("click", clicks, true);
      const leaked = vi.fn();
      container.addEventListener("keydown", leaked);
      const press = (key: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        image.dispatchEvent(event);
        return event.defaultPrevented;
      };
      for (const key of ["Enter", " "]) {
        clicks.mockClear();
        expect(press(key)).toBe(true);
        expect(press(key, { repeat: true })).toBe(true);
        expect(clicks).toHaveBeenCalledTimes(1);
        expect(clicks.mock.calls[0]?.[0].target).toBe(image);
        expect(leaked).not.toHaveBeenCalled();
      }
      clicks.mockClear();
      expect(press("Enter", { isComposing: true })).toBe(false);
      expect(press(" ", { ctrlKey: true })).toBe(false);
      expect(press("Tab")).toBe(false);
      expect(clicks).not.toHaveBeenCalled();
    },
  );

  it("renders assistant MEDIA attachments, voice-note badge, and reply pill", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-media-inline",
        role: "assistant",
        content:
          "[[reply_to_current]]Here is the image.\nMEDIA:https://example.com/photo.png\nMEDIA:https://example.com/voice.ogg\n[[audio_as_voice]]",
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );

    expect(container.querySelector(".chat-reply-pill__label")?.textContent?.trim()).toBe(
      "Replying to current message",
    );
    expect(container.querySelector(".chat-text")?.textContent?.trim()).toBe("Here is the image.");
    expect(expectElement(container, ".chat-message-image", HTMLImageElement).src).toBe(
      "https://example.com/photo.png",
    );
    expect(expectElement(container, "audio", HTMLAudioElement).src).toBe(
      "https://example.com/voice.ogg",
    );
    expect(container.querySelector(".chat-assistant-attachment-badge")?.textContent?.trim()).toBe(
      "Voice note",
    );
  });

  it("notifies when assistant audio and video attachment metadata loads", () => {
    const container = document.createElement("div");
    const onAssistantAttachmentLoaded = vi.fn();

    renderAssistantMessage(
      container,
      {
        id: "assistant-media-layout",
        role: "assistant",
        content:
          "Audio and video\nMEDIA:https://example.com/voice.ogg\nMEDIA:https://example.com/clip.mp4",
        timestamp: Date.now(),
      },
      { showToolCalls: false, onAssistantAttachmentLoaded },
    );

    expectElement(container, "audio", HTMLAudioElement).dispatchEvent(
      new Event("loadedmetadata", { bubbles: true }),
    );
    expectElement(container, "video", HTMLVideoElement).dispatchEvent(
      new Event("loadedmetadata", { bubbles: true }),
    );

    expect(onAssistantAttachmentLoaded).toHaveBeenCalledTimes(2);
  });

  it("renders allowed transcript and content image variants", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const mediaUrl = new URL(url, "http://control.test");
      expect(mediaUrl.pathname).toBe("/openclaw/__openclaw__/assistant-media");
      expect([...mediaUrl.searchParams.keys()].toSorted()).toEqual(["meta", "source"]);
      expect(mediaUrl.searchParams.get("meta")).toBe("1");
      expect(mediaUrl.searchParams.get("source")).toMatch(/^\/tmp\/openclaw\/.+\.(png|jpg)$/u);
      const headers = init?.headers as Headers;
      expect(headers.get("Authorization")).toBe("Bearer session-token");
      return {
        ok: true,
        json: async () => mediaTicketPayload("ticket-user"),
      };
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const renderUserMedia = (message: unknown) => {
      const container = document.createElement("div");
      const renderMessage = () =>
        renderGroupedMessage(container, message, "user", {
          showToolCalls: false,
          basePath: "/openclaw",
          assistantAttachmentAuthToken: "session-token",
          localMediaPreviewRoots: ["/tmp/openclaw"],
          onRequestUpdate: renderMessage,
        });
      renderMessage();
      return container;
    };

    let container = renderUserMedia({
      id: "user-history-image",
      role: "user",
      content: "",
      MediaPath: "/tmp/openclaw/user-upload.png",
      timestamp: Date.now(),
    });
    await flushAssistantAttachmentAvailabilityChecks();
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Fuser-upload.png&mediaTicket=ticket-user",
    );

    container = renderUserMedia({
      id: "user-history-image-octet-stream",
      role: "user",
      content: "",
      MediaPath: "/tmp/openclaw/user-upload.png",
      MediaType: "application/octet-stream",
      timestamp: Date.now(),
    });
    await flushAssistantAttachmentAvailabilityChecks();
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Fuser-upload.png&mediaTicket=ticket-user",
    );

    container = renderUserMedia({
      id: "user-history-images",
      role: "user",
      content: "",
      MediaPaths: ["/tmp/openclaw/first.png", "/tmp/openclaw/second.jpg"],
      MediaTypes: ["image/png", "application/octet-stream"],
      timestamp: Date.now(),
    });
    await flushAssistantAttachmentAvailabilityChecks();
    expect(
      [...container.querySelectorAll<HTMLImageElement>(".chat-message-image")].map((image) =>
        image.getAttribute("src"),
      ),
    ).toEqual([
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ffirst.png&mediaTicket=ticket-user",
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Fsecond.jpg&mediaTicket=ticket-user",
    ]);

    const assistantContainer = document.createElement("div");
    renderAssistantMessage(
      assistantContainer,
      {
        role: "assistant",
        content: [{ type: "input_image", image_url: "data:image/png;base64,cG5n" }],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );
    expect(
      assistantContainer
        .querySelector<HTMLImageElement>(".chat-message-image")
        ?.getAttribute("src"),
    ).toBe("data:image/png;base64,cG5n");

    const pairingQrContainer = document.createElement("div");
    renderAssistantMessage(
      pairingQrContainer,
      {
        role: "assistant",
        content: [
          {
            type: "openclaw_pairing_qr",
            image_url: "data:image/png;base64,cXJwbmc=",
            alt: "OpenClaw pairing QR code",
            expiresAtMs: Date.now() + 60_000,
          },
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );
    const pairingQrImage =
      pairingQrContainer.querySelector<HTMLImageElement>(".chat-message-image");
    expect(pairingQrImage?.getAttribute("src")).toBe("data:image/png;base64,cXJwbmc=");
    expect(pairingQrImage?.getAttribute("alt")).toBe("OpenClaw pairing QR code");

    const expiredPairingQrContainer = document.createElement("div");
    renderAssistantMessage(
      expiredPairingQrContainer,
      {
        role: "assistant",
        content: [
          {
            type: "openclaw_pairing_qr",
            image_url: "data:image/png;base64,ZXhwaXJlZA==",
            alt: "OpenClaw pairing QR code",
            expiresAtMs: Date.now() - 1,
          },
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );
    expect(expiredPairingQrContainer.querySelector(".chat-message-image")).toBeNull();
    expect(expiredPairingQrContainer.textContent).toContain("Pairing QR expired");
    expect(expiredPairingQrContainer.textContent).toContain(
      "Run /pair qr again to generate a fresh setup code.",
    );

    resetAssistantAttachmentAvailabilityCacheForTest();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-06-30T05:45:00Z"));
      const refreshPairingQr = vi.fn();
      const expiringPairingQrContainer = document.createElement("div");
      renderAssistantMessage(
        expiringPairingQrContainer,
        {
          role: "assistant",
          content: [
            {
              type: "openclaw_pairing_qr",
              image_url: "data:image/png;base64,cXJwbmc=",
              alt: "OpenClaw pairing QR code",
              expiresAtMs: Date.now() + 1_000,
            },
          ],
          timestamp: Date.now(),
        },
        { showToolCalls: false, onRequestUpdate: refreshPairingQr },
      );
      expect(expiringPairingQrContainer.querySelector(".chat-message-image")).not.toBeNull();

      await vi.advanceTimersByTimeAsync(999);
      expect(refreshPairingQr).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(refreshPairingQr).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      resetAssistantAttachmentAvailabilityCacheForTest();
    }

    container = renderUserMedia({
      id: "user-history-image-blocked",
      role: "user",
      content: "",
      MediaPath: "/Users/test/Documents/private.png",
      MediaType: "image/png",
      timestamp: Date.now(),
    });
    // C.le. (Super Pinkie patch apply-control-ui-file-delivery): a user-home file is never loaded
    // as an image here; it is handed to Pinkie's native delivery card, which verifies it.
    expect(container.querySelector(".chat-message-image")).toBeNull();
    expect(
      container.querySelector<HTMLElement>(".laolao-delivery-card")?.dataset.laolaoMaterialPath,
    ).toBe("/Users/test/Documents/private.png");

    container = renderUserMedia({
      id: "user-history-document",
      role: "user",
      content: "",
      MediaPath: "/__openclaw__/media/user-upload.pdf",
      MediaType: "application/pdf",
      timestamp: Date.now(),
    });
    expect(container.querySelector(".chat-message-image")).toBeNull();
    const documentLink = container.querySelector<HTMLAnchorElement>(
      ".chat-assistant-attachment-card__link",
    );
    expect(documentLink?.textContent?.trim()).toBe("user-upload.pdf");
    expect(documentLink?.getAttribute("href")).toBe("/__openclaw__/media/user-upload.pdf");
    vi.unstubAllGlobals();
  });

  it("renders canonical inbound transcript images through the authenticated media route", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const mediaUrl = new URL(url, "http://control.test");
      expect(mediaUrl.pathname).toBe("/openclaw/__openclaw__/assistant-media");
      expect([...mediaUrl.searchParams.keys()].toSorted()).toEqual(["meta", "source"]);
      expect(mediaUrl.searchParams.get("meta")).toBe("1");
      expect(mediaUrl.searchParams.get("source")).toBe("media://inbound/telegram-photo.png");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-token");
      return {
        ok: true,
        json: async () => mediaTicketPayload("ticket-inbound"),
      };
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const container = document.createElement("div");
    const renderMessage = () =>
      renderGroupedMessage(
        container,
        {
          id: "user-inbound-media-ref",
          role: "user",
          content: "",
          MediaPath: "media://inbound/telegram-photo.png",
          MediaType: "image/png",
          timestamp: Date.now(),
        },
        "user",
        {
          showToolCalls: false,
          basePath: "/openclaw",
          assistantAttachmentAuthToken: "session-token",
          localMediaPreviewRoots: [],
          onRequestUpdate: renderMessage,
        },
      );

    renderMessage();
    await flushAssistantAttachmentAvailabilityChecks();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=media%3A%2F%2Finbound%2Ftelegram-photo.png&mediaTicket=ticket-inbound",
    );
    vi.unstubAllGlobals();
  });

  it.each([
    "media://outbound/photo.png",
    "media://inbound/",
    "media://inbound/nested%2Fphoto.png",
    "media://inbound/%00.png",
    "media://inbound/nested/../photo.png",
    "media://inbound/%2e%2e/photo.png",
    "media://inbound/..",
    "media://inbound/photo.png?raw=1",
    "media://inbound/photo.png#preview",
  ])("does not proxy non-canonical inbound media ref %s", (source) => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const container = document.createElement("div");
    renderGroupedMessage(
      container,
      {
        id: "user-invalid-inbound-media-ref",
        role: "user",
        content: "",
        MediaPath: source,
        MediaType: "image/png",
        timestamp: Date.now(),
      },
      "user",
      {
        showToolCalls: false,
        assistantAttachmentAuthToken: "session-token",
        localMediaPreviewRoots: [],
      },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("fetches managed chat images with auth and renders blob previews", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const managedChatImageUrl =
      "/api/chat/media/outgoing/agent%3Amain%3Amain/00000000-0000-4000-8000-000000000000/full";
    const objectUrl = "blob:managed-image";
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL = vi.fn(() => objectUrl);
        static override revokeObjectURL = vi.fn();
      },
    );
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Headers;
      expect(headers.get("Authorization")).toBe("Bearer session-token");
      expect(headers.get("x-openclaw-requester-session-key")).toBe("agent:main:main");
      return {
        ok: true,
        blob: async () => new Blob(["png"], { type: "image/png" }),
      };
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [
          {
            type: "image",
            url: managedChatImageUrl,
            alt: "Generated image 1",
            width: 1,
            height: 1,
          },
        ],
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        assistantAttachmentAuthToken: "session-token",
      },
    );

    await vi.waitFor(
      () => {
        const image = container.querySelector<HTMLImageElement>(".chat-message-image");
        expect(image?.getAttribute("src")).toBe(objectUrl);
        expect(image?.getAttribute("alt")).toBe("Generated image 1");
      },
      { interval: 1, timeout: 100 },
    );
    expect(fetchMock).toHaveBeenCalled();
    const fetchedUrls = fetchMock.mock.calls.map(([url]) => url);
    expect(
      fetchedUrls.filter((url) => url !== managedChatImageUrl && url !== "/avatar/main?meta=1"),
    ).toEqual([]);
    const [, fetchInit] = requireFetchCallForUrl(fetchMock, managedChatImageUrl);
    expectSameOriginGet(fetchInit);
  });

  it("does not send auth to cross-origin managed-image-looking URLs", () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("cross-origin image URL should not be fetched with Control UI auth");
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [
          {
            type: "image",
            url: "https://evil.example/api/chat/media/outgoing/agent%3Amain%3Amain/00000000-0000-4000-8000-000000000000/full",
            alt: "Untrusted image",
          },
        ],
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        assistantAttachmentAuthToken: "session-token",
      },
    );

    const image = container.querySelector<HTMLImageElement>(".chat-message-image");
    expect(image?.getAttribute("src")).toBe(
      "https://evil.example/api/chat/media/outgoing/agent%3Amain%3Amain/00000000-0000-4000-8000-000000000000/full",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders direct tool-result image data inline", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [
          {
            type: "image",
            data: "cG5n",
            mimeType: "image/png",
          },
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe("data:image/png;base64,cG5n");
  });

  it("passes through pre-encoded data: URLs in direct tool-result image blocks", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [
          {
            type: "image",
            data: "data:image/png;base64,cG5n",
          },
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe("data:image/png;base64,cG5n");
  });

  it("renders canvas-only [embed] shortcodes inside the assistant bubble", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-canvas-only",
        role: "assistant",
        content: [
          {
            type: "text",
            text: '[embed ref="cv_tictactoe" title="Tic-Tac-Toe" /]',
          },
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: false },
    );

    expectElement(container, ".chat-bubble", HTMLElement);
    const iframe = expectElement(container, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("title")).toBe("Tic-Tac-Toe");
    expect(container.querySelector(".chat-tool-card__preview-label")?.textContent?.trim()).toBe(
      "Tic-Tac-Toe",
    );
  });

  it("opens only safe assistant image URLs in a hardened new tab", () => {
    const container = document.createElement("div");
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const renderAssistantImage = (url: string) =>
      renderAssistantMessage(container, {
        role: "assistant",
        content: [{ type: "image_url", image_url: { url } }],
        timestamp: Date.now(),
      });

    try {
      renderAssistantImage("https://example.com/cat.png");
      let image = container.querySelector<HTMLImageElement>(".chat-message-image");
      expect(image).toBeInstanceOf(HTMLImageElement);
      image!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(
        "https://example.com/cat.png",
        "_blank",
        "noopener,noreferrer",
      );

      openSpy.mockClear();
      renderAssistantImage("javascript:alert(1)");
      image = container.querySelector<HTMLImageElement>(".chat-message-image");
      expect(image).toBeInstanceOf(HTMLImageElement);
      image!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(openSpy).not.toHaveBeenCalled();

      renderAssistantImage("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' />");
      image = container.querySelector<HTMLImageElement>(".chat-message-image");
      expect(image).toBeInstanceOf(HTMLImageElement);
      image!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
    }
  });

  it("renders verified local assistant attachments through the Control UI media route", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("meta=1")) {
        const headers = init?.headers as Headers;
        expect(headers.get("Authorization")).toBe("Bearer session-token");
        return {
          ok: true,
          json: async () => mediaTicketPayload("ticket-local"),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const container = document.createElement("div");
    const renderMessage = () =>
      renderAssistantMessage(
        container,
        {
          id: "assistant-local-media-inline",
          role: "assistant",
          content:
            "Local image\nMEDIA:/tmp/openclaw/test image.png\nMEDIA:/tmp/openclaw/test-doc.pdf",
          timestamp: Date.now(),
        },
        {
          showToolCalls: false,
          basePath: "/openclaw",
          assistantAttachmentAuthToken: "session-token",
          localMediaPreviewRoots: ["/tmp/openclaw"],
          onRequestUpdate: renderMessage,
        },
      );

    renderMessage();
    expect(
      Array.from(container.querySelectorAll(".chat-assistant-attachment-badge")).map((badge) =>
        badge.textContent?.trim(),
      ),
    ).toEqual(["Checking...", "Checking..."]);
    await flushAssistantAttachmentAvailabilityChecks();

    const [, fetchInit] = requireFetchCallForUrl(
      fetchMock,
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&meta=1",
    );
    expectSameOriginGet(fetchInit);

    const image = container.querySelector<HTMLImageElement>(".chat-message-image");
    const docLink = container.querySelector<HTMLAnchorElement>(
      ".chat-assistant-attachment-card__link",
    );
    expect(image?.getAttribute("src")).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&mediaTicket=ticket-local",
    );
    expect(docLink?.getAttribute("href")).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest-doc.pdf&mediaTicket=ticket-local",
    );
    expect(image?.getAttribute("alt")).toBe("test image.png");
    expect(container.querySelector(".chat-assistant-attachment-card__title")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("refreshes cached local assistant media tickets before they expire without another render", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-30T00:00:00Z"));
    const fetchMock = vi
      .fn<
        (url: string, init?: RequestInit) => Promise<{ ok: true; json: () => Promise<unknown> }>
      >()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mediaTicketPayload("ticket-old", 31_000),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mediaTicketPayload("ticket-new"),
      });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const container = document.createElement("div");
    const renderMessage = () =>
      renderAssistantMessage(
        container,
        {
          id: "assistant-local-media-ticket-refresh",
          role: "assistant",
          content: "Local image\nMEDIA:/tmp/openclaw/test image.png",
          timestamp: Date.now(),
        },
        {
          showToolCalls: false,
          basePath: "/openclaw",
          assistantAttachmentAuthToken: "session-token",
          localMediaPreviewRoots: ["/tmp/openclaw"],
          onRequestUpdate: renderMessage,
        },
      );

    renderMessage();
    await flushAssistantAttachmentAvailabilityChecks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&mediaTicket=ticket-old",
    );

    vi.advanceTimersByTime(1_001);
    await flushAssistantAttachmentAvailabilityChecks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      container.querySelector<HTMLImageElement>(".chat-message-image")?.getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&mediaTicket=ticket-new",
    );
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rechecks local assistant attachment availability when the auth token changes", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.includes("meta=1")) {
        throw new Error(`Unexpected fetch: ${url}`);
      }
      const headers = init?.headers as Headers;
      const authorized = headers.get("Authorization") === "Bearer fresh-token";
      return {
        ok: true,
        json: async () => (authorized ? mediaTicketPayload("ticket-fresh") : { available: false }),
      };
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const container = document.createElement("div");

    const renderWithToken = (token: string | null) =>
      renderAssistantMessage(
        container,
        {
          id: "assistant-local-media-auth-refresh",
          role: "assistant",
          content: "Local image\nMEDIA:/tmp/openclaw/test image.png",
          timestamp: Date.now(),
        },
        {
          showToolCalls: false,
          basePath: "/openclaw",
          assistantAttachmentAuthToken: token,
          localMediaPreviewRoots: ["/tmp/openclaw"],
          onRequestUpdate: () => renderWithToken(token),
        },
      );

    renderWithToken(null);
    await flushAssistantAttachmentAvailabilityChecks();
    expect(container.querySelector(".chat-assistant-attachment-card--blocked")).toBeNull();
    expect(container.querySelector(".chat-message-image")).toBeNull();

    renderWithToken("fresh-token");
    await flushAssistantAttachmentAvailabilityChecks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstFetchUrl, firstFetchInit] = requireFetchCall(fetchMock, 0);
    expect(firstFetchUrl).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&meta=1",
    );
    expectSameOriginGet(firstFetchInit);
    const [secondFetchUrl, secondFetchInit] = requireFetchCall(fetchMock, 1);
    expect(secondFetchUrl).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&meta=1",
    );
    expectSameOriginGet(secondFetchInit);
    const image = expectElement(container, ".chat-message-image", HTMLImageElement);
    expect(image.getAttribute("src")).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&mediaTicket=ticket-fresh",
    );
    expect(container.querySelector(".chat-assistant-attachment-badge")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("preserves same-origin assistant attachments without local preview rewriting", () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-same-origin-media-inline",
        role: "assistant",
        content:
          "Inline\nMEDIA:/media/inbound/test-image.png\nMEDIA:/__openclaw__/media/test-doc.pdf",
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
      },
    );

    const image = container.querySelector<HTMLImageElement>(".chat-message-image");
    const docLink = container.querySelector<HTMLAnchorElement>(
      ".chat-assistant-attachment-card__link",
    );
    expect(image?.getAttribute("src")).toBe("/media/inbound/test-image.png");
    expect(docLink?.getAttribute("href")).toBe("/__openclaw__/media/test-doc.pdf");
    expect(container.querySelector(".chat-assistant-attachment-badge")).toBeNull();
    expect(container.querySelector(".chat-assistant-attachment-card--blocked")).toBeNull();
  });

  it("suppresses blocked local assistant files instead of rendering dead unavailable cards", () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-blocked-local-media",
        role: "assistant",
        content: "Blocked\nMEDIA:/opt/test/Documents/private.pdf\nDone",
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
      },
    );

    expect(container.querySelector(".chat-assistant-attachment-card__link")).toBeNull();
    expect(container.querySelector(".chat-assistant-attachment-card--blocked")).toBeNull();
    expect(container.querySelector(".chat-assistant-attachments")).toBeNull();
    expect(container.querySelector(".chat-text")?.textContent?.trim()).toBe("Blocked\nDone");
  });

  it("hands mounted external volume deliverables (/Volumes/...) to Pinkie's native delivery card", () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-volume-media",
        role: "assistant",
        content: "Done\nMEDIA:/Volumes/w w w/U盘整理记录-20270101.md",
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
      },
    );

    const card = container.querySelector<HTMLElement>(".laolao-delivery-card");
    expect(card?.getAttribute("data-laolao-material-path")).toBe(
      "/Volumes/w w w/U盘整理记录-20270101.md",
    );
    expect(container.querySelector(".chat-assistant-attachment-card--blocked")).toBeNull();
    expect(container.querySelector(".chat-text")?.textContent?.trim()).toBe("Done");
  });

  it("allows platform-specific local assistant attachments inside preview roots", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.includes("meta=1")) {
        throw new Error(`Unexpected fetch: ${url}`);
      }
      return {
        ok: true,
        json: async () => mediaTicketPayload("ticket-platform"),
      };
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const container = document.createElement("div");

    // C.le. (Super Pinkie patch apply-control-ui-file-delivery): user-home paths are deliverables
    // handed to Pinkie's native card, so they fetch no media ticket (expectedUrl null).
    const renderCase = (params: {
      expectedUrl: string | null;
      message: unknown;
      roots: string[];
    }) => {
      renderAssistantMessage(container, params.message, {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: params.roots,
        onRequestUpdate: () => undefined,
      });
      return params.expectedUrl;
    };

    const cases = [
      renderCase({
        roots: ["C:\\tmp\\openclaw"],
        message: {
          id: "assistant-windows-file-url",
          role: "assistant",
          content: "Windows image\nMEDIA:file:///C:/tmp/openclaw/test%20image.png",
          timestamp: Date.now(),
        },
        expectedUrl:
          "/openclaw/__openclaw__/assistant-media?source=%2FC%3A%2Ftmp%2Fopenclaw%2Ftest%2520image.png&meta=1",
      }),
      renderCase({
        roots: ["c:\\users\\test\\pictures"],
        message: {
          id: "assistant-windows-path-case-differs",
          role: "assistant",
          content: "Windows image\nMEDIA:C:\\Users\\Test\\Pictures\\test image.png",
          timestamp: Date.now(),
        },
        expectedUrl: null,
      }),
      renderCase({
        roots: ["/Users/test/Pictures"],
        message: normalizeMessage({
          id: "assistant-tilde-local-media",
          role: "assistant",
          content: [
            { type: "text", text: "Home image" },
            {
              type: "attachment",
              attachment: {
                url: "~/Pictures/test image.png",
                kind: "image",
                label: "test image.png",
                mimeType: "image/png",
              },
            },
          ],
          timestamp: Date.now(),
        }),
        expectedUrl: null,
      }),
    ];

    await flushAssistantAttachmentAvailabilityChecks();

    const ticketed = cases.filter((url): url is string => url !== null);
    expect(fetchMock).toHaveBeenCalledTimes(ticketed.length);
    for (const [index, expectedUrl] of ticketed.entries()) {
      const [fetchUrl, fetchInit] = requireFetchCall(fetchMock, index);
      expect(fetchUrl).toBe(expectedUrl);
      expectSameOriginGet(fetchInit);
    }
    // The last render (a ~/ home image) is a native delivery card, not a checking badge.
    expect(container.querySelector(".chat-assistant-attachment-badge")).toBeNull();
    expect(container.querySelector(".chat-assistant-attachment-card__reason")).toBeNull();
    const card = container.querySelector<HTMLElement>(".laolao-delivery-card");
    expect(card?.dataset.laolaoMaterialPath).toBe("~/Pictures/test image.png");
    expect(card?.dataset.laolaoMaterialKind).toBe("image");
    vi.unstubAllGlobals();
  });

  it("revalidates cached unavailable local assistant attachments after retry window", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<(url: string) => Promise<{ ok: true; json: () => Promise<{ available: boolean }> }>>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: false }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mediaTicketPayload("ticket-retry"),
      });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    const container = document.createElement("div");

    const renderMessage = () =>
      renderAssistantMessage(
        container,
        {
          id: "assistant-local-media-retry-after-unavailable",
          role: "assistant",
          content: "Local image\nMEDIA:/tmp/openclaw/test image.png",
          timestamp: Date.now(),
        },
        {
          showToolCalls: false,
          basePath: "/openclaw",
          localMediaPreviewRoots: ["/tmp/openclaw"],
          onRequestUpdate: renderMessage,
        },
      );

    renderMessage();
    await flushAssistantAttachmentAvailabilityChecks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".chat-assistant-attachment-card--blocked")).toBeNull();
    expect(container.querySelector(".chat-message-image")).toBeNull();

    vi.advanceTimersByTime(5_001);
    renderMessage();
    await flushAssistantAttachmentAvailabilityChecks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      expectElement(container, ".chat-message-image", HTMLImageElement).getAttribute("src"),
    ).toBe(
      "/openclaw/__openclaw__/assistant-media?source=%2Ftmp%2Fopenclaw%2Ftest+image.png&mediaTicket=ticket-retry",
    );
    expect(container.querySelector(".chat-assistant-attachment-badge")).toBeNull();

    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("routes inline canvas blocks through the scoped canvas host when available", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-scoped-canvas",
        role: "assistant",
        content: [
          { type: "text", text: "Rendered inline." },
          {
            type: "canvas",
            preview: {
              kind: "canvas",
              surface: "assistant_message",
              render: "url",
              viewId: "cv_inline_scoped",
              title: "Scoped preview",
              url: "/__openclaw__/canvas/documents/cv_inline_scoped/index.html",
              preferredHeight: 320,
            },
          },
        ],
        timestamp: Date.now(),
      },
      {
        canvasPluginSurfaceUrl: "http://127.0.0.1:19003/__openclaw__/cap/cap_123",
      },
    );

    const iframe = container.querySelector(".chat-tool-card__preview-frame");
    expect(iframe?.getAttribute("src")).toBe(
      "http://127.0.0.1:19003/__openclaw__/cap/cap_123/__openclaw__/canvas/documents/cv_inline_scoped/index.html",
    );
  });

  it("renders server-history canvas blocks for the live toolResult sequence after history reload", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-final-live-shape",
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", thinkingSignature: "sig-2" },
          { type: "text", text: "This item is ready." },
          {
            type: "canvas",
            preview: {
              kind: "canvas",
              surface: "assistant_message",
              render: "url",
              viewId: "cv_canvas_live_history",
              title: "Live history preview",
              url: "/__openclaw__/canvas/documents/cv_canvas_live_history/index.html",
              preferredHeight: 420,
            },
            rawText: JSON.stringify({
              kind: "canvas",
              view: {
                backend: "canvas",
                id: "cv_canvas_live_history",
                url: "/__openclaw__/canvas/documents/cv_canvas_live_history/index.html",
              },
              presentation: {
                target: "assistant_message",
              },
            }),
          },
        ],
        timestamp: Date.now() + 2,
      },
      { showToolCalls: true },
    );

    const allPreviews = container.querySelectorAll(".chat-tool-card__preview-frame");
    expect(allPreviews).toHaveLength(1);
    const bubble = expectElement(container, ".chat-group.assistant .chat-bubble", HTMLElement);
    const iframe = expectElement(bubble, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("src")).toBe(
      "/__openclaw__/canvas/documents/cv_canvas_live_history/index.html",
    );
    expect(bubble.querySelector(".chat-text")?.textContent?.trim()).toBe("This item is ready.");
    expect(bubble.querySelector(".chat-tool-card__preview-label")?.textContent?.trim()).toBe(
      "Live history preview",
    );
  });

  it("keeps lifted assistant canvas previews beside flat tool rows", () => {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-tool-canvas",
        role: "assistant",
        toolName: "bash",
        content: [
          {
            type: "tool_use",
            id: "call-tool-canvas",
            name: "bash",
            input: { command: "render preview" },
          },
          createAssistantCanvasBlock({ suffix: "tool_canvas" }),
        ],
        timestamp: Date.now(),
      },
      { showToolCalls: true, isToolMessageExpanded: () => true },
    );

    expectElement(container, ".chat-bubble--tool-shell", HTMLElement);
    const iframe = expectElement(container, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("src")).toBe(
      "/__openclaw__/canvas/documents/cv_inline_tool_canvas/index.html",
    );
    expect(container.querySelector(".chat-tool-msg-summary")).not.toBeNull();
  });

  it("keeps assistant message actions outside the bubble", () => {
    const container = document.createElement("div");
    renderAssistantMessage(container, {
      id: "assistant-action-space",
      role: "assistant",
      content: "Copyable assistant text.",
      timestamp: Date.now(),
    });

    const bubble = container.querySelector(".chat-group.assistant .chat-bubble");
    expect(bubble?.classList.contains("chat-bubble--has-actions")).toBe(false);
    expect(bubble?.querySelector(".chat-bubble-actions")).toBeNull();
    expect(
      container.querySelector(".chat-group.assistant .chat-group-footer-actions .chat-copy-btn"),
    ).not.toBeNull();
  });

  it("renders hidden assistant_message canvas results with the configured sandbox", () => {
    const container = document.createElement("div");
    const renderCanvas = (params: { embedSandboxMode?: "trusted"; suffix: string }) =>
      renderMessageGroups(
        container,
        [
          createMessageGroup(
            {
              id: `assistant-canvas-inline-${params.suffix}`,
              role: "assistant",
              content: [
                { type: "text", text: "Inline canvas result." },
                createAssistantCanvasBlock({ suffix: params.suffix }),
              ],
              timestamp: Date.now(),
            },
            "assistant",
          ),
        ],
        {
          embedSandboxMode: params.embedSandboxMode ?? "scripts",
        },
      );

    renderCanvas({ suffix: "default" });

    let iframe = expectElement(container, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("src")).toBe(
      "/__openclaw__/canvas/documents/cv_inline_default/index.html",
    );
    expect(container.querySelector(".chat-text")?.textContent?.trim()).toBe(
      "Inline canvas result.",
    );
    expect(container.querySelector(".chat-tool-card__preview-label")?.textContent?.trim()).toBe(
      "Inline demo",
    );
    expect(container.querySelector(".chat-tool-card__raw-toggle")?.textContent?.trim()).toBe(
      "Raw details",
    );

    renderCanvas({ embedSandboxMode: "trusted", suffix: "trusted" });
    iframe = expectElement(container, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
  });

  it("recreates canvas preview iframes when the sandbox policy changes", () => {
    const container = document.createElement("div");
    const renderCanvas = (embedSandboxMode: "strict" | "scripts") =>
      renderMessageGroups(
        container,
        [
          createMessageGroup(
            {
              id: "assistant-canvas-inline-sandbox-change",
              role: "assistant",
              content: [
                { type: "text", text: "Inline canvas result." },
                createAssistantCanvasBlock({ suffix: "sandbox-change" }),
              ],
              timestamp: Date.now(),
            },
            "assistant",
          ),
        ],
        { embedSandboxMode },
      );

    renderCanvas("strict");
    const strictIframe = expectElement(
      container,
      ".chat-tool-card__preview-frame",
      HTMLIFrameElement,
    );
    expect(strictIframe.getAttribute("sandbox")).toBe("");

    renderCanvas("scripts");
    const scriptsIframe = expectElement(
      container,
      ".chat-tool-card__preview-frame",
      HTMLIFrameElement,
    );
    expect(scriptsIframe).not.toBe(strictIframe);
    expect(scriptsIframe.getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("renders assistant_message canvas results in the assistant bubble even when tool rows are visible", () => {
    const container = document.createElement("div");
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            id: "assistant-canvas-inline-visible",
            role: "assistant",
            content: [
              { type: "text", text: "Inline canvas result." },
              createAssistantCanvasBlock({ suffix: "visible" }),
            ],
            timestamp: Date.now(),
          },
          "assistant",
        ),
        createMessageGroup(
          {
            id: "tool-artifact-inline-visible",
            role: "tool",
            toolCallId: "call-artifact-inline-visible",
            toolName: "canvas_render",
            content: JSON.stringify({
              kind: "canvas",
              view: {
                backend: "canvas",
                id: "cv_inline_visible",
                url: "/__openclaw__/canvas/documents/cv_inline_visible/index.html",
                title: "Inline demo",
                preferred_height: 360,
              },
              presentation: {
                target: "assistant_message",
              },
            }),
            timestamp: Date.now() + 1,
          },
          "tool",
        ),
      ],
      {
        isToolMessageExpanded: () => true,
      },
    );

    const allPreviews = container.querySelectorAll(".chat-tool-card__preview-frame");
    expect(allPreviews).toHaveLength(1);
    const bubble = expectElement(container, ".chat-group.assistant .chat-bubble", HTMLElement);
    const iframe = expectElement(bubble, ".chat-tool-card__preview-frame", HTMLIFrameElement);
    expect(iframe.getAttribute("src")).toBe(
      "/__openclaw__/canvas/documents/cv_inline_visible/index.html",
    );
    expect(bubble.querySelector(".chat-text")?.textContent?.trim()).toBe("Inline canvas result.");
    expect(bubble.querySelector(".chat-tool-card__preview-label")?.textContent?.trim()).toBe(
      "Inline demo",
    );
    expect(
      container.querySelector(".chat-group.tool .chat-tool-msg-summary__label")?.textContent,
    ).toBe("Tool output");
    expect(
      container.querySelector(".chat-group.tool .chat-tool-msg-summary__names")?.textContent,
    ).toBe("canvas_render");
  });

  it("opens generic tool details instead of a canvas preview from tool rows", () => {
    const container = document.createElement("div");
    const onOpenSidebar = vi.fn();
    renderMessageGroups(
      container,
      [
        createMessageGroup(
          {
            id: "assistant-canvas-sidebar",
            role: "assistant",
            content: [{ type: "text", text: "Sidebar canvas result." }],
            timestamp: Date.now(),
          },
          "assistant",
        ),
        createMessageGroup(
          {
            id: "tool-artifact-sidebar",
            role: "tool",
            toolCallId: "call-artifact-sidebar",
            toolName: "canvas_render",
            content: JSON.stringify({
              kind: "canvas",
              view: {
                backend: "canvas",
                id: "cv_sidebar",
                url: "https://example.com/canvas",
                title: "Sidebar demo",
                preferred_height: 420,
              },
              presentation: {
                target: "tool_card",
              },
            }),
            timestamp: Date.now() + 1,
          },
          "tool",
        ),
      ],
      {
        isToolExpanded: () => true,
        isToolMessageExpanded: () => true,
        onOpenSidebar,
      },
    );

    const sidebarButton = container.querySelector<HTMLButtonElement>(".chat-tool-card__action-btn");
    expect(sidebarButton).toBeInstanceOf(HTMLButtonElement);
    sidebarButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(container.querySelector(".chat-tool-card__preview-frame")).toBeNull();
    expect(onOpenSidebar).toHaveBeenCalledTimes(1);
    expect(requireFirstMockArg(onOpenSidebar, "sidebar open").kind).toBe("markdown");
  });

  it("adds a full-message request when opening a truncated assistant message", () => {
    const container = document.createElement("div");
    const onOpenSidebar = vi.fn();
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [{ type: "text", text: "abcde\n...(truncated)..." }],
        __openclaw: { id: "msg-truncated-1", seq: 1 },
      },
      {
        sessionKey: "global",
        agentId: "work",
        onOpenSidebar,
      },
    );

    const expandButton = container.querySelector<HTMLButtonElement>(".chat-expand-btn");
    expect(expandButton).toBeInstanceOf(HTMLButtonElement);
    expandButton!.click();

    const sidebar = requireFirstMockArg(onOpenSidebar, "sidebar open");
    expect(sidebar.kind).toBe("markdown");
    expect(sidebar.fullMessageRequest).toEqual({
      sessionKey: "global",
      agentId: "work",
      messageId: "msg-truncated-1",
      kind: "assistant_message",
    });
  });

  it("does not add a full-message request for non-truncated assistant messages", () => {
    const container = document.createElement("div");
    const onOpenSidebar = vi.fn();
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [{ type: "text", text: "full visible message" }],
        __openclaw: { id: "msg-visible-1", seq: 1 },
      },
      {
        sessionKey: "global",
        agentId: "work",
        onOpenSidebar,
      },
    );

    const expandButton = container.querySelector<HTMLButtonElement>(".chat-expand-btn");
    expect(expandButton).toBeInstanceOf(HTMLButtonElement);
    expandButton!.click();

    const sidebar = requireFirstMockArg(onOpenSidebar, "sidebar open");
    expect(sidebar.kind).toBe("markdown");
    expect(sidebar.fullMessageRequest).toBeUndefined();
  });

  it("does not add a full-message request for mirrored message-tool replies", () => {
    const container = document.createElement("div");
    const onOpenSidebar = vi.fn();
    renderAssistantMessage(
      container,
      {
        role: "assistant",
        content: [{ type: "text", text: "mirrored text\n...(truncated)..." }],
        openclawMessageToolMirror: { toolName: "message", toolCallId: "call-1" },
        __openclaw: { id: "msg-tool-result", seq: 2, truncated: true },
      },
      {
        sessionKey: "global",
        agentId: "work",
        onOpenSidebar,
      },
    );

    const expandButton = container.querySelector<HTMLButtonElement>(".chat-expand-btn");
    expect(expandButton).toBeInstanceOf(HTMLButtonElement);
    expandButton!.click();

    const sidebar = requireFirstMockArg(onOpenSidebar, "sidebar open");
    expect(sidebar.kind).toBe("markdown");
    expect(sidebar.fullMessageRequest).toBeUndefined();
  });
});

describe("formatChatTimestampForDisplay time format", () => {
  const timestamp = Date.UTC(2026, 0, 15, 19, 30);

  afterEach(() => {
    setUiTimeFormatPreference("auto");
  });

  it("renders an AM/PM clock when preference is 12", () => {
    setUiTimeFormatPreference("12");
    const display = formatChatTimestampForDisplay(timestamp);
    expect(display.label).toMatch(/AM|PM/i);
  });

  it("renders a 24-hour clock with no AM/PM when preference is 24", () => {
    setUiTimeFormatPreference("24");
    const display = formatChatTimestampForDisplay(timestamp);
    expect(display.label).not.toMatch(/AM|PM/i);
  });
});

describe("C.le. control ui workspace media", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Since apply-control-ui-file-delivery (#12) a user-home MEDIA attachment is handed to Pinkie's
  // native delivery card before any preview check (as in Pinkie's ui/runtime). The home-path
  // preview check below still guards inline image blocks, so it is exercised through one.
  function renderLocalFile(source: string) {
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: `assistant-home-media-${source}`,
        role: "assistant",
        content: [
          { type: "text", text: "File" },
          { type: "image", url: source },
        ],
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
        onRequestUpdate: () => undefined,
      },
    );
    return {
      image: container.querySelector(".chat-message-image"),
      card: container.querySelector(".laolao-delivery-card"),
    };
  }

  function stubTicketFetch() {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => mediaTicketPayload("ticket-home"),
    }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    return fetchMock;
  }

  it.each([
    "/Users/x/proj/report.pdf",
    "/home/x/proj/report.pdf",
    "C:\\Users\\x\\proj\\report.pdf",
    "file:///Users/x/proj/report%20final.pdf",
    "/Users/x/.openclaw/workspace/report.pdf",
    "/Users/x/.openclaw/workspace-foo/report.pdf",
  ])("lets the gateway check ordinary user-home file %s", async (source) => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = stubTicketFetch();

    const result = renderLocalFile(source);
    await flushAssistantAttachmentAvailabilityChecks();

    expect(result.card).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [fetchUrl, fetchInit] = requireFetchCall(fetchMock);
    expect(fetchUrl).toContain("/openclaw/__openclaw__/assistant-media?source=");
    expect(fetchUrl).toContain("meta=1");
    expectSameOriginGet(fetchInit);
  });

  it.each([
    "/Users/x/.ssh/id_rsa.pdf",
    "C:\\Users\\x\\.ssh\\id_rsa.pdf",
    "/Users/x/Library/Keychains/login.pdf",
    "/Users/x/.openclaw/credentials/token.pdf",
    "/Users/x/.openclaw/openclaw.pdf",
    "/Users/x/.openclaw/workspace_evil/report.pdf",
    "/Users/x/.openclaw",
    "/Users/x",
    "/etc/passwd.pdf",
    "~/.ssh/id_rsa.pdf",
    "~/proj/report.pdf",
  ])("keeps %s outside allowed folders", async (source) => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = stubTicketFetch();

    const result = renderLocalFile(source);
    await flushAssistantAttachmentAvailabilityChecks();

    expect(result.image).toBeNull();
    expect(result.card).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("C.le. control ui file delivery (Super Pinkie patch apply-control-ui-file-delivery)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch() {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => mediaTicketPayload("ticket-delivery"),
    }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
    return fetchMock;
  }

  it("recognises only user-home files as deliverables", () => {
    expect(laolaoDeliveryPath("/Users/ada/Desktop/report.pdf")).toBe(
      "/Users/ada/Desktop/report.pdf",
    );
    expect(laolaoDeliveryPath("  /home/ada/out.zip ")).toBe("/home/ada/out.zip");
    expect(laolaoDeliveryPath("C:\\Users\\Ada\\Desktop\\a.docx")).toBe(
      "C:\\Users\\Ada\\Desktop\\a.docx",
    );
    expect(laolaoDeliveryPath("~/Downloads/x.zip")).toBe("~/Downloads/x.zip");
    expect(laolaoDeliveryPath("file:///Users/ada/Documents/a%20b.docx")).toBe(
      "/Users/ada/Documents/a b.docx",
    );
    expect(laolaoDeliveryPath("file:///C:/Users/ada/a.pdf")).toBe("C:/Users/ada/a.pdf");
    for (const value of [
      "/Users/ada/.openclaw/media/inbound/x.png",
      "C:\\Users\\ada\\.openclaw\\media\\inbound\\x.png",
      "https://example.com/a.pdf",
      "file://server/Users/ada/a.pdf",
      "/tmp/openclaw/a.pdf",
      "/Users/ada",
      "/__openclaw__/media/user-upload.pdf",
      "/Users/ada/a\u0000.pdf",
      42,
      null,
    ]) {
      expect(laolaoDeliveryPath(value), String(value)).toBeNull();
    }
  });

  it("de-duplicates deliverables (case-insensitive on Windows), caps them at 6 and keeps the rest", () => {
    const item = (url: string) => ({
      type: "attachment" as const,
      attachment: { url, kind: "document" as const, label: url },
    });
    const kept = laolaoDeliveryAttachments([
      item("C:\\Users\\Ada\\a.pdf"),
      item("c:/users/ada/A.PDF"),
      item("https://example.com/remote.pdf"),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => item(`/Users/ada/${n}.pdf`)),
      item("/tmp/openclaw/native.pdf"),
    ]).map((entry) => entry.attachment.url);
    expect(kept).toEqual([
      "C:\\Users\\Ada\\a.pdf",
      "https://example.com/remote.pdf",
      "/Users/ada/1.pdf",
      "/Users/ada/2.pdf",
      "/Users/ada/3.pdf",
      "/Users/ada/4.pdf",
      "/Users/ada/5.pdf",
      "/tmp/openclaw/native.pdf",
    ]);
  });

  it("renders a local deliverable as an empty native card after the reply text, without a media ticket", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = stubFetch();
    const loaded = vi.fn();
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-delivery",
        role: "assistant",
        content:
          "报告做好了\nMEDIA:/Users/ada/Desktop/report.pdf\nMEDIA:/Users/ada/Desktop/report.pdf",
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
        onRequestUpdate: () => undefined,
        onAssistantAttachmentLoaded: loaded,
      },
    );
    await flushAssistantAttachmentAvailabilityChecks();

    const cards = container.querySelectorAll<HTMLElement>(".laolao-delivery-card");
    expect(cards).toHaveLength(1);
    const card = cards[0];
    expect(card.classList.contains("chat-assistant-attachment-card")).toBe(true);
    expect(card.dataset.laolaoMaterialPath).toBe("/Users/ada/Desktop/report.pdf");
    expect(card.dataset.laolaoMaterialKind).toBe("document");
    expect(card.dataset.laolaoMaterialName).toBe("report.pdf");
    expect(card.childElementCount).toBe(0);
    expect(container.querySelector(".chat-assistant-attachment-badge")).toBeNull();
    expect(container.querySelector(".chat-assistant-attachment-card__link")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const text = container.querySelector(".chat-text");
    expect(text).not.toBeNull();
    expect(
      text!.compareDocumentPosition(container.querySelector(".chat-assistant-attachments")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    card.dispatchEvent(new CustomEvent("laolao-delivery-ready"));
    expect(loaded).toHaveBeenCalledTimes(1);
  });

  it("keeps native rendering for remote media and preview-root files", async () => {
    resetAssistantAttachmentAvailabilityCacheForTest();
    const fetchMock = stubFetch();
    const container = document.createElement("div");
    renderAssistantMessage(
      container,
      {
        id: "assistant-native-media",
        role: "assistant",
        content: "Files\nMEDIA:/tmp/openclaw/native.pdf\nMEDIA:https://example.com/remote.pdf",
        timestamp: Date.now(),
      },
      {
        showToolCalls: false,
        basePath: "/openclaw",
        localMediaPreviewRoots: ["/tmp/openclaw"],
        onRequestUpdate: () => undefined,
      },
    );
    await flushAssistantAttachmentAvailabilityChecks();

    expect(container.querySelector(".laolao-delivery-card")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(requireFetchCall(fetchMock)[0])).toContain("meta=1");
    expect(
      Array.from(container.querySelectorAll(".chat-assistant-attachment-card__link")).map((link) =>
        link.textContent?.trim(),
      ),
    ).toContain("remote.pdf");
  });
});
