/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetreComposerBar } from "./metre-composer-bar.ts";
import { MetrePermChips } from "../permissions/metre-perm-chips.ts";
import {
  addAttachments,
  INITIAL_ATTACHMENT_MODEL,
  removeAttachment,
  type AttachmentModel,
} from "../../state/attachment-state.ts";
import type { ComposerQueueItem } from "../../state/composer-queue-store.ts";
import type { SendKeyPreference } from "../settings/settings-store.ts";
import type { MetreQuoteReplyPill } from "../assist/metre-quote-reply-pill.ts";
import { NO_QUOTED_REPLY, type QuoteReplyState } from "../assist/quote-reply-store.ts";
import type { SlashCommand } from "../assist/slash-menu-state.ts";

function keydownEvent(init: {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  keyCode?: number;
}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: init.key,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    repeat: init.repeat ?? false,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, "isComposing", { value: init.isComposing ?? false });
  Object.defineProperty(event, "keyCode", {
    value: init.keyCode ?? (init.key === "Enter" ? 13 : 0),
  });
  return event;
}

const SAMPLE_SLASH_COMMANDS: readonly SlashCommand[] = [
  { id: "clear", label: "清空对话", hint: "清空当前会话" },
  { id: "compact", label: "压缩上下文" },
];

async function mountComposerBar(
  props: Partial<
    Pick<MetreComposerBar, "value" | "streaming" | "disabled" | "queuedCount"> & {
      sendKey: SendKeyPreference;
      queuedItems: readonly ComposerQueueItem[];
      attachments: AttachmentModel;
      quotedReply: QuoteReplyState;
      slashCommands: readonly SlashCommand[];
    }
  > = {},
): Promise<{ container: HTMLDivElement; el: MetreComposerBar }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-composer-bar
      .value=${props.value ?? ""}
      ?streaming=${props.streaming ?? false}
      ?disabled=${props.disabled ?? false}
      .sendKey=${props.sendKey ?? "enter"}
      .queuedCount=${props.queuedCount ?? 0}
      .queuedItems=${props.queuedItems ?? []}
      .attachments=${props.attachments ?? INITIAL_ATTACHMENT_MODEL}
      .quotedReply=${props.quotedReply ?? NO_QUOTED_REPLY}
      .slashCommands=${props.slashCommands ?? []}
    ></metre-composer-bar>`,
    container,
  );
  const el = container.querySelector("metre-composer-bar") as MetreComposerBar;
  await el.updateComplete;
  return { container, el };
}

function textarea(el: MetreComposerBar): HTMLTextAreaElement {
  return el.shadowRoot!.querySelector(".input") as HTMLTextAreaElement;
}

function submitButton(el: MetreComposerBar): HTMLButtonElement {
  return el.shadowRoot!.querySelector(".submit") as HTMLButtonElement;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-composer-bar textarea", () => {
  it("renders an accessible, labeled textarea with the supplied value", async () => {
    const { el } = await mountComposerBar({ value: "你好" });

    const input = textarea(el);
    expect(input).not.toBeNull();
    expect(input.getAttribute("aria-label")).toBe("消息输入框");
    expect(input.value).toBe("你好");
  });

  it("dispatches metre-composer-input with the live value on every keystroke", async () => {
    const { el } = await mountComposerBar();
    const handler = vi.fn();
    el.addEventListener("metre-composer-input", handler);

    const input = textarea(el);
    input.value = "在写";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ value: string }>;
    expect(event.detail.value).toBe("在写");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-composer-bar submit via Enter", () => {
  it("submits on a genuine Enter keydown with a non-empty value", async () => {
    const { el } = await mountComposerBar({ value: "发一下" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ value: string }>;
    expect(event.detail.value).toBe("发一下");
  });

  it("does not submit on Shift+Enter (newline, not send)", async () => {
    const { el } = await mountComposerBar({ value: "第一行" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", shiftKey: true }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not submit while mid-IME-composition (isComposing)", async () => {
    const { el } = await mountComposerBar({ value: "拼音中" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", isComposing: true }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not submit on the IME commit keydown reporting keyCode 229", async () => {
    const { el } = await mountComposerBar({ value: "拼音中" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", keyCode: 229 }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not submit an empty or whitespace-only draft", async () => {
    const { el } = await mountComposerBar({ value: "   " });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not submit while disabled", async () => {
    const { el } = await mountComposerBar({ value: "发一下", disabled: true });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("emits one submit for a plain Enter press followed by its automatic repeats", async () => {
    const { el } = await mountComposerBar({ value: "本地合成草稿" });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    const first = keydownEvent({ key: "Enter" });
    const repeatEnter = keydownEvent({ key: "Enter", repeat: true });
    textarea(el).dispatchEvent(first);
    textarea(el).dispatchEvent(repeatEnter);

    expect(first.defaultPrevented).toBe(true);
    expect(repeatEnter.defaultPrevented).toBe(true);
    expect(submitHandler).toHaveBeenCalledTimes(1);
  });

  it("leaves plain repeating Enter to insert newlines in modifier-enter mode", async () => {
    const { el } = await mountComposerBar({ value: "多行草稿", sendKey: "modifier-enter" });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    const repeatEnter = keydownEvent({ key: "Enter", repeat: true });
    textarea(el).dispatchEvent(repeatEnter);

    expect(repeatEnter.defaultPrevented).toBe(false);
    expect(submitHandler).not.toHaveBeenCalled();
  });

  it.each(["ctrlKey", "metaKey"] as const)(
    "does not replay an accepted %s+Enter send key",
    async (modifier) => {
      const { el } = await mountComposerBar({ value: "本地合成草稿", sendKey: "modifier-enter" });
      const submitHandler = vi.fn();
      el.addEventListener("metre-composer-submit", submitHandler);

      textarea(el).dispatchEvent(keydownEvent({ key: "Enter", [modifier]: true }));
      const repeatEnter = keydownEvent({ key: "Enter", [modifier]: true, repeat: true });
      textarea(el).dispatchEvent(repeatEnter);

      expect(repeatEnter.defaultPrevented).toBe(true);
      expect(submitHandler).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves repeating Shift+Enter and IME commit to the active input", async () => {
    const { el } = await mountComposerBar({ value: "本地合成草稿" });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    const newline = keydownEvent({ key: "Enter", shiftKey: true, repeat: true });
    const ime = keydownEvent({ key: "Enter", keyCode: 229, repeat: true });
    textarea(el).dispatchEvent(newline);
    textarea(el).dispatchEvent(ime);

    expect(newline.defaultPrevented).toBe(false);
    expect(ime.defaultPrevented).toBe(false);
    expect(submitHandler).not.toHaveBeenCalled();
  });

  it("honors sendKey='modifier-enter': plain Enter does not submit, Ctrl+Enter and Cmd+Enter submit", async () => {
    const { el } = await mountComposerBar({ value: "多行内容", sendKey: "modifier-enter" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    const plainEnter = keydownEvent({ key: "Enter" });
    textarea(el).dispatchEvent(plainEnter);
    expect(handler).not.toHaveBeenCalled();
    expect(plainEnter.defaultPrevented).toBe(false);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", ctrlKey: true }));
    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", metaKey: true }));
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("renders the compact queue strip and enqueue button when streaming with draft", async () => {
    const { el } = await mountComposerBar({
      value: "下一条",
      streaming: true,
      queuedItems: [{ id: "q1", text: "排队消息" }],
    });
    expect(el.shadowRoot!.querySelector("metre-queue-strip")).not.toBeNull();
    const enqueueBtn = el.shadowRoot!.querySelector(".enqueue") as HTMLButtonElement;
    expect(enqueueBtn).not.toBeNull();

    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    enqueueBtn.click();
    expect(submitHandler).toHaveBeenCalledTimes(1);
  });

  it("allows submitting attachments without text", async () => {
    const { el } = await mountComposerBar({
      value: "",
      attachments: {
        entries: [
          {
            file: { id: "a1", name: "spec.md", size: 42 },
            kind: "document",
            displayName: "spec.md",
          },
        ],
      },
    });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    expect(submitButton(el).disabled).toBe(false);
    submitButton(el).click();
    expect(submitHandler).toHaveBeenCalledTimes(1);
  });

  it("stops streaming on single Escape and clears draft on double Escape when idle", async () => {
    const { el: streamingEl } = await mountComposerBar({ value: "草稿", streaming: true });
    const abortHandler = vi.fn();
    streamingEl.addEventListener("metre-composer-abort", abortHandler);
    textarea(streamingEl).dispatchEvent(keydownEvent({ key: "Escape", keyCode: 27 }));
    expect(abortHandler).toHaveBeenCalledTimes(1);

    const { el: idleEl } = await mountComposerBar({ value: "清空我", streaming: false });
    const inputHandler = vi.fn();
    idleEl.addEventListener("metre-composer-input", inputHandler);
    textarea(idleEl).dispatchEvent(keydownEvent({ key: "Escape", keyCode: 27 }));
    expect(idleEl.value).toBe("清空我");
    textarea(idleEl).dispatchEvent(keydownEvent({ key: "Escape", keyCode: 27 }));
    expect(idleEl.value).toBe("");
    expect(inputHandler).toHaveBeenCalledTimes(1);
  });
});

describe("metre-composer-bar send/stop toggle button", () => {
  it("shows '发送' and submits a non-empty draft when not streaming", async () => {
    const { el } = await mountComposerBar({ value: "发一下" });
    const handler = vi.fn();
    el.addEventListener("metre-composer-submit", handler);

    const button = submitButton(el);
    expect(button.getAttribute("aria-label")).toBe("发送");
    expect(button.textContent).toContain("发送");
    button.click();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("disables the send button when the draft is empty", async () => {
    const { el } = await mountComposerBar({ value: "" });

    expect(submitButton(el).disabled).toBe(true);
  });

  it("switches to an explicit '停止' with its own aria-label while streaming", async () => {
    const { el } = await mountComposerBar({ value: "", streaming: true });

    const button = submitButton(el);
    expect(button.getAttribute("aria-label")).toBe("停止");
    expect(button.textContent).toContain("停止");
    expect(button.disabled).toBe(false);
  });

  it("dispatches metre-composer-abort (not submit) when clicked while streaming", async () => {
    const { el } = await mountComposerBar({ value: "还没发完", streaming: true });
    const abortHandler = vi.fn();
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-abort", abortHandler);
    el.addEventListener("metre-composer-submit", submitHandler);

    submitButton(el).click();

    expect(abortHandler).toHaveBeenCalledTimes(1);
    expect(submitHandler).not.toHaveBeenCalled();
  });
});

describe("metre-composer-bar queued count badge", () => {
  it("shows the Chinese queue count badge when queuedCount > 0", async () => {
    const { el } = await mountComposerBar({ queuedCount: 3 });

    const badge = el.shadowRoot!.querySelector(".queued-badge");
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute("role")).toBe("status");
    expect(badge!.textContent).toContain("排队 3 条");
  });

  it("hides the badge when queuedCount is 0", async () => {
    const { el } = await mountComposerBar({ queuedCount: 0 });

    expect(el.shadowRoot!.querySelector(".queued-badge")).toBeNull();
  });
});

describe("metre-composer-bar attachments", () => {
  it("rejects a late file selection while disabled and allows a fresh pick after recovery", async () => {
    const { el } = await mountComposerBar();
    const attach = el.shadowRoot!.querySelector<HTMLButtonElement>(".attach")!;
    const picker = el.shadowRoot!.querySelector<HTMLInputElement>(".file-input")!;
    const opened = vi.spyOn(picker, "click");
    const handler = vi.fn();
    el.addEventListener("metre-composer-attach", handler);
    attach.click();
    el.disabled = true;
    // The visible button can still be enabled until Lit updates.
    attach.click();
    Object.defineProperty(picker, "files", { value: [new File(["sample"], "note.txt")] });
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await el.updateComplete;
    expect(handler).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(picker.disabled).toBe(true);

    el.disabled = false;
    await el.updateComplete;
    expect(picker.disabled).toBe(false);
    attach.click();
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("dispatches metre-composer-attach with the picked files", async () => {
    const { el } = await mountComposerBar();
    const handler = vi.fn();
    el.addEventListener("metre-composer-attach", handler);

    const fileInput = el.shadowRoot!.querySelector(".file-input") as HTMLInputElement;
    const file = new File(["content"], "note.txt", { type: "text/plain" });
    Object.defineProperty(fileInput, "files", { value: [file] });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ files: readonly File[] }>;
    expect(event.detail.files).toHaveLength(1);
    expect(event.detail.files[0]!.name).toBe("note.txt");
  });

  it("does not dispatch metre-composer-attach when the file selection is empty", async () => {
    const { el } = await mountComposerBar();
    const handler = vi.fn();
    el.addEventListener("metre-composer-attach", handler);

    const fileInput = el.shadowRoot!.querySelector(".file-input") as HTMLInputElement;
    Object.defineProperty(fileInput, "files", { value: [] });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    expect(handler).not.toHaveBeenCalled();
  });

  it("clicking the attach button opens the hidden file picker", async () => {
    const { el } = await mountComposerBar();
    const fileInput = el.shadowRoot!.querySelector(".file-input") as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, "click");

    (el.shadowRoot!.querySelector(".attach") as HTMLButtonElement).click();

    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("does not render the attachment tray when the model is empty (default)", async () => {
    const { el } = await mountComposerBar();

    expect(el.shadowRoot!.querySelector("metre-attachment-tray")).toBeNull();
  });

  it("renders the attachment tray with the supplied model when non-empty", async () => {
    const model: AttachmentModel = {
      entries: [
        {
          file: { id: "a1", name: "note.txt", size: 10 },
          kind: "document",
          displayName: "note.txt",
        },
      ],
    };
    const { el } = await mountComposerBar({ attachments: model });

    const tray = el.shadowRoot!.querySelector("metre-attachment-tray");
    expect(tray).not.toBeNull();
  });

  async function mountWithFiles(...names: string[]) {
    const { model } = addAttachments(
      INITIAL_ATTACHMENT_MODEL,
      names.map((name) => ({ id: name, name, size: 10 })),
    );
    const { el } = await mountComposerBar({ attachments: model, value: "draft" });
    const tray = el.shadowRoot!.querySelector("metre-attachment-tray")!;
    await tray.updateComplete;
    const buttons = tray.shadowRoot!.querySelectorAll<HTMLButtonElement>(".remove");
    return { el, tray, buttons };
  }

  it("keeps focus on a surviving chip, then returns to the draft after removing the last one", async () => {
    const { el, tray, buttons } = await mountWithFiles("one.txt", "two.txt");
    el.addEventListener("metre-composer-attachment-remove", (event) => {
      const { id } = (event as CustomEvent<{ id: string }>).detail;
      el.attachments = removeAttachment(el.attachments, id);
    });
    const input = textarea(el);
    input.setSelectionRange(2, 2);
    buttons[0]!.focus();
    buttons[0]!.click();
    await el.updateComplete;
    await tray.updateComplete;
    expect(tray.shadowRoot!.activeElement).toBe(buttons[1]);

    buttons[1]!.click();
    await el.updateComplete;
    expect(tray.isConnected).toBe(false);
    expect(el.shadowRoot!.activeElement).toBe(input);
    expect(input.value).toBe("draft");
    expect(input.selectionStart).toBe(2);
  });

  it("respects focus moving away before the last removal is rendered", async () => {
    const { el, buttons } = await mountWithFiles("one.txt");
    const outside = document.createElement("button");
    document.body.append(outside);
    buttons[0]!.focus();
    buttons[0]!.click();
    el.attachments = INITIAL_ATTACHMENT_MODEL;
    outside.focus();
    await el.updateComplete;
    expect(document.activeElement).toBe(outside);
  });

  it("does not carry a declined removal into a later background clear", async () => {
    const { el, tray, buttons } = await mountWithFiles("one.txt");
    buttons[0]!.focus();
    buttons[0]!.click();
    await el.updateComplete;
    expect(tray.shadowRoot!.activeElement).toBe(buttons[0]);
    el.attachments = INITIAL_ATTACHMENT_MODEL;
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).not.toBe(textarea(el));
  });

  it.each(["disabled", "session change"])(
    "does not focus the draft across a composer update: %s",
    async (change) => {
      const { el, buttons } = await mountWithFiles("one.txt");
      const focus = vi.spyOn(textarea(el), "focus");
      buttons[0]!.focus();
      buttons[0]!.click();
      if (change === "disabled") {
        el.disabled = true;
      } else {
        el.queueSessionRevision += 1;
      }
      el.attachments = INITIAL_ATTACHMENT_MODEL;
      await el.updateComplete;
      expect(focus).not.toHaveBeenCalled();
    },
  );

  it("forwards the tray's attachment-removed as metre-composer-attachment-remove", async () => {
    const model: AttachmentModel = {
      entries: [
        {
          file: { id: "a1", name: "note.txt", size: 10 },
          kind: "document",
          displayName: "note.txt",
        },
      ],
    };
    const { el } = await mountComposerBar({ attachments: model });
    const handler = vi.fn();
    el.addEventListener("metre-composer-attachment-remove", handler);

    const tray = el.shadowRoot!.querySelector("metre-attachment-tray")!;
    tray.dispatchEvent(
      new CustomEvent("attachment-removed", { detail: { id: "a1" }, bubbles: true, composed: true }),
    );

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ id: string }>;
    expect(event.detail.id).toBe("a1");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-composer-bar quoted reply pill", () => {
  it("does not render the pill when there is no quoted reply (default)", async () => {
    const { el } = await mountComposerBar();

    expect(el.shadowRoot!.querySelector("metre-quote-reply-pill")).toBeNull();
  });

  it("renders the pill with the supplied quoted message", async () => {
    const { el } = await mountComposerBar({
      quotedReply: { messageId: "m1", excerpt: "之前说的", authorLabel: "Metre" },
    });

    expect(el.shadowRoot!.querySelector("metre-quote-reply-pill")).not.toBeNull();
  });

  it("forwards the pill's quote-dismiss as metre-composer-quote-clear", async () => {
    const { el } = await mountComposerBar({
      quotedReply: { messageId: "m1", excerpt: "之前说的" },
    });
    const handler = vi.fn();
    el.addEventListener("metre-composer-quote-clear", handler);

    const pill = el.shadowRoot!.querySelector("metre-quote-reply-pill")!;
    pill.dispatchEvent(new CustomEvent("quote-dismiss", { bubbles: true, composed: true }));

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<void>;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-composer-bar slash command menu", () => {
  it("keeps the draft unchanged if an open command option is clicked while the textarea is disabled", async () => {
    const { el } = await mountComposerBar({ value: "/co", slashCommands: SAMPLE_SLASH_COMMANDS });
    const view = () => el.shadowRoot!.querySelector("metre-slash-menu-view");
    const option = () => view()?.shadowRoot?.querySelector<HTMLElement>('[role="option"]');
    const edits: string[] = [];
    el.addEventListener("metre-composer-input", (event) => {
      edits.push((event as CustomEvent<{ value: string }>).detail.value);
    });
    const submit = vi.fn();
    el.addEventListener("metre-composer-submit", submit);
    expect(option()?.textContent).toContain("压缩上下文");

    el.disabled = true;
    await el.updateComplete;
    expect(textarea(el).disabled).toBe(true);
    option()?.click(); // Stock leaves this real row reachable despite the lock.
    await el.updateComplete;
    expect([el.value, edits, submit.mock.calls.length]).toEqual(["/co", [], 0]);
    expect(view()).toBeNull();

    el.disabled = false;
    await el.updateComplete;
    expect(option()?.textContent).toContain("压缩上下文");
    option()!.click();
    await el.updateComplete;
    expect([el.value, edits, submit.mock.calls.length]).toEqual(["/compact ", ["/compact "], 0]);
  });

  it("ignores a still-mounted option when the disabled flag changed before the next render", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    textarea(el).dispatchEvent(keydownEvent({ key: "ArrowDown" }));
    await el.updateComplete;
    const row = el.shadowRoot!.querySelector("metre-slash-menu-view")!.shadowRoot!
      .querySelector<HTMLElement>('[role="option"][aria-selected="true"]')!;
    expect(row.textContent).toContain("压缩上下文");
    const edits = vi.fn();
    const submit = vi.fn();
    el.addEventListener("metre-composer-input", edits);
    el.addEventListener("metre-composer-submit", submit);
    el.disabled = true;
    expect(row.isConnected).toBe(true);
    row.click();
    await el.updateComplete;
    expect([el.value, edits.mock.calls.length, submit.mock.calls.length]).toEqual(["/", 0, 0]);
    el.disabled = false;
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")!.shadowRoot!
      .querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("压缩上下文");
  });

  it("still lets an unlocked streaming composer complete a command without queuing or sending it", async () => {
    const { el } = await mountComposerBar({ value: "/co", streaming: true, slashCommands: SAMPLE_SLASH_COMMANDS });
    const submit = vi.fn();
    el.addEventListener("metre-composer-submit", submit);
    expect(textarea(el).disabled).toBe(false);
    el.shadowRoot!.querySelector("metre-slash-menu-view")!.shadowRoot!
      .querySelector<HTMLElement>('[role="option"]')!.click();
    await el.updateComplete;
    expect(el.value).toBe("/compact ");
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not render the slash menu without slashCommands (default)", async () => {
    const { el } = await mountComposerBar({ value: "/" });

    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("does not render the slash menu when the draft doesn't start with '/'", async () => {
    const { el } = await mountComposerBar({ value: "hi", slashCommands: SAMPLE_SLASH_COMMANDS });

    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("opens the slash menu when the draft starts with '/' and commands are supplied", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });

    const menu = el.shadowRoot!.querySelector("metre-slash-menu-view");
    expect(menu).not.toBeNull();
  });

  it("closes the slash menu once the draft no longer starts with '/'", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();

    el.value = "no longer a command";
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("ArrowDown/ArrowUp move the highlighted row without submitting or typing", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "ArrowDown" }));
    await el.updateComplete;

    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.value).toBe("/");
  });

  it("Escape closes the slash menu without submitting", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Escape" }));
    await el.updateComplete;

    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("Enter fills the highlighted command into the draft instead of submitting", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    const inputHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    el.addEventListener("metre-composer-input", inputHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    await el.updateComplete;

    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.value).toBe("/clear ");
    expect(inputHandler).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("selecting via the menu's slash-select event fills the draft and closes the menu", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });

    const menu = el.shadowRoot!.querySelector("metre-slash-menu-view")!;
    menu.dispatchEvent(
      new CustomEvent("slash-select", {
        detail: { command: SAMPLE_SLASH_COMMANDS[1] },
        bubbles: true,
        composed: true,
      }),
    );
    await el.updateComplete;

    expect(el.value).toBe("/compact ");
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();
  });

  it("does not send a completed slash draft on a repeat from the same physical Enter", async () => {
    const { el } = await mountComposerBar({
      value: "/",
      slashCommands: [{ id: "help", label: "查看帮助" }],
    });
    const submitHandler = vi.fn();
    const inputHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    el.addEventListener("metre-composer-input", inputHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    await el.updateComplete;
    expect(el.value).toBe("/help ");
    expect(inputHandler).toHaveBeenCalledTimes(1);
    expect(submitHandler).not.toHaveBeenCalled();

    const repeatEnter = keydownEvent({ key: "Enter", repeat: true });
    textarea(el).dispatchEvent(repeatEnter);
    expect(repeatEnter.defaultPrevented).toBe(true);
    expect(submitHandler).not.toHaveBeenCalled();

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    expect(submitHandler).toHaveBeenCalledTimes(1);
    expect(submitHandler.mock.calls[0]![0].detail.value).toBe("/help ");
  });

  it("Shift+Enter in the open slash menu does not fill or submit", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter", shiftKey: true }));
    await el.updateComplete;

    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.value).toBe("/");
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();
  });

  it("stays closed and submits normally when typing arguments after selecting a slash command", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    await el.updateComplete;
    expect(el.value).toBe("/clear ");
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();

    // User continues typing arguments after the space; menu must stay closed and Enter must submit.
    el.value = "/clear all";
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).toBeNull();

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    expect(submitHandler).toHaveBeenCalledTimes(1);
    const event = submitHandler.mock.calls[0]![0] as CustomEvent<{ value: string }>;
    expect(event.detail.value).toBe("/clear all");
  });

  it("does not swallow Enter when a slash draft matches zero commands", async () => {
    const { el } = await mountComposerBar({
      value: "/nonexistent",
      slashCommands: SAMPLE_SLASH_COMMANDS,
    });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);

    textarea(el).dispatchEvent(keydownEvent({ key: "Enter" }));
    expect(submitHandler).toHaveBeenCalledTimes(1);
    const event = submitHandler.mock.calls[0]![0] as CustomEvent<{ value: string }>;
    expect(event.detail.value).toBe("/nonexistent");
  });

  it("does not hijack Escape in the slash menu during IME composition", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const esc = keydownEvent({ key: "Escape", isComposing: true });
    textarea(el).dispatchEvent(esc);
    await el.updateComplete;

    expect(esc.defaultPrevented).toBe(false);
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();
  });

  it("does not hijack ArrowDown in the slash menu during IME composition", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const arrowDown = keydownEvent({ key: "ArrowDown", isComposing: true });
    textarea(el).dispatchEvent(arrowDown);
    await el.updateComplete;

    expect(arrowDown.defaultPrevented).toBe(false);
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();
  });

  it("does not hijack Enter in the slash menu during IME composition, and does not fill or submit", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    const enter = keydownEvent({ key: "Enter", isComposing: true });
    textarea(el).dispatchEvent(enter);
    await el.updateComplete;

    expect(enter.defaultPrevented).toBe(false);
    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.value).toBe("/");
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();
  });

  it("does not hijack the IME commit keydown (keyCode 229) in the slash menu", async () => {
    const { el } = await mountComposerBar({ value: "/", slashCommands: SAMPLE_SLASH_COMMANDS });
    const submitHandler = vi.fn();
    el.addEventListener("metre-composer-submit", submitHandler);
    const enter229 = keydownEvent({ key: "Enter", keyCode: 229 });
    textarea(el).dispatchEvent(enter229);
    await el.updateComplete;

    expect(enter229.defaultPrevented).toBe(false);
    expect(submitHandler).not.toHaveBeenCalled();
    expect(el.value).toBe("/");
    expect(el.shadowRoot!.querySelector("metre-slash-menu-view")).not.toBeNull();
  });
});

describe("metre-composer-bar slots", () => {
  it("wraps whole toolbar controls without clipping or changing slot order", async () => {
    const styles = MetreComposerBar.styles.cssText;
    const controls = styles.match(/\.control-bar\s*\{([^}]*)\}/)?.[1] ?? "";
    const leading = styles.match(/\.leading\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(controls).toContain("flex-wrap: wrap");
    expect(controls).toContain("gap: 4px 14px");
    expect(controls).toContain("min-height: 32px");
    expect(controls).not.toMatch(/(?:^|\n)\s*height:/);
    expect(leading).toContain("flex-wrap: wrap");
    expect(leading).not.toMatch(/\b(?:overflow(?:-x)?):\s*(?:hidden|clip)/);
    expect(leading).toContain("--metre-perm-chip-wrap: wrap");
    expect(leading).toContain("--metre-perm-label-space: nowrap");
    expect(styles).toMatch(/\.leading slot::slotted\(\.compare-trigger-btn\)\s*\{[^}]*white-space:\s*nowrap;/);
    expect(MetrePermChips.styles.cssText).toContain("flex-wrap: var(--metre-perm-chip-wrap, nowrap)");
    expect(MetrePermChips.styles.cssText).toContain("white-space: var(--metre-perm-label-space, normal)");

    const { el } = await mountComposerBar();
    const compare = document.createElement("button");
    compare.slot = "leading";
    compare.className = "compare-trigger-btn";
    compare.textContent = "并排答";
    const permissions = document.createElement("metre-perm-chips");
    permissions.slot = "leading";
    el.append(compare, permissions);
    const toolbar = el.shadowRoot!.querySelector(".control-bar")!;
    expect(Array.from(toolbar.children, (item) => item.className)).toEqual([
      "mode-switch",
      "leading",
      "tempo",
      "control-bar-trailing",
    ]);
    expect(toolbar.querySelector<HTMLSlotElement>('slot[name="leading"]')!.assignedElements()).toEqual([
      compare,
      permissions,
    ]);
  });

  it("renders named slots for attachments, leading tools, and the tempo chip", async () => {
    const { el } = await mountComposerBar();

    expect(el.shadowRoot!.querySelector('slot[name="attachments"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('slot[name="leading"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('slot[name="tempo"]')).not.toBeNull();
  });
});

describe("metre-composer-bar disabled state", () => {
  it.each([
    ["metre-attachment-tray", "metre-composer-attachment-remove"],
    ["metre-quote-reply-pill", "metre-composer-quote-clear"],
  ])("protects %s while disabled, including before repaint", async (selector, eventName) => {
    const { el } = await mountComposerBar({
      attachments: {
        entries: [{
          file: { id: "a1", name: "note.txt", size: 10 },
          kind: "document",
          displayName: "note.txt",
        }],
      },
      quotedReply: { messageId: "m1", excerpt: "之前说的" },
    });
    const action = vi.fn();
    el.addEventListener(eventName, action);
    const child = el.shadowRoot!.querySelector(selector)!;
    const button = child.shadowRoot!.querySelector("button")!;
    el.disabled = true;
    button.click();
    expect(action).not.toHaveBeenCalled();
    await el.updateComplete;
    expect(button.disabled).toBe(true);
    button.click();
    button.dispatchEvent(keydownEvent({ key: "Escape" }));
    expect(action).not.toHaveBeenCalled();

    el.disabled = false;
    await el.updateComplete;
    expect(button.disabled).toBe(false);
    button.click();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("disables the textarea and the attach button when disabled", async () => {
    const { el } = await mountComposerBar({ disabled: true, value: "" });

    expect(textarea(el).disabled).toBe(true);
    expect((el.shadowRoot!.querySelector(".attach") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("metre-composer-bar brand hygiene", () => {
  it("never emits !important in its stylesheet", () => {
    const styles = String((metreComposerBarCtor()).styles);
    expect(styles).not.toContain("!important");
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountComposerBar({ value: "随便聊聊", queuedCount: 2 });

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});

function metreComposerBarCtor(): { styles: unknown } {
  return customElements.get("metre-composer-bar") as unknown as { styles: unknown };
}

describe("metre-composer-bar connection indicator", () => {
  it("exposes its current meaning without relying on the dot color or adding another live region", async () => {
    const { el } = await mountComposerBar({ value: "未发送", queuedCount: 2 });
    const input = textarea(el);
    input.focus();
    const dot = el.shadowRoot!.querySelector<HTMLElement>(".status-dot")!;

    for (const [state, label] of [
      ["online", "连接状态：在线"],
      ["offline", "连接状态：离线"],
      ["online", "连接状态：在线"],
    ] as const) {
      el.connectionState = state;
      await el.updateComplete;
      expect(dot.dataset.state).toBe(state);
      expect(dot.getAttribute("aria-label")).toBe(label);
      expect(dot.title).toBe(label);
      expect(dot.getAttribute("role")).toBe("img");
      expect(dot.tabIndex).toBe(-1);
      expect(el.shadowRoot!.activeElement).toBe(input);
      expect(input.value).toBe("未发送");
      expect(el.shadowRoot!.querySelector(".queued-badge")?.textContent).toContain("排队 2 条");
    }
  });
});

describe("metre-composer-bar usage ring label", () => {
  it("shows no percentage label while there is no usage reading", async () => {
    const { el } = await mountComposerBar();

    expect(el.shadowRoot!.querySelector(".usage-label")).toBeNull();
    expect(el.shadowRoot!.querySelector(".usage-ring")?.getAttribute("aria-label")).toBe("用量 0%");
  });

  it("renders the rounded percentage next to the ring once usage is wired", async () => {
    const { el } = await mountComposerBar();
    el.usageRatio = 0.131;
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".usage-label")?.textContent).toBe("13%");
    expect(el.shadowRoot!.querySelector(".usage-ring")?.getAttribute("aria-label")).toBe("用量 13%");
  });

  it("clamps an out-of-range ratio before drawing it", async () => {
    const { el } = await mountComposerBar();
    el.usageRatio = 4;
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".usage-label")?.textContent).toBe("100%");
    expect(
      (el.shadowRoot!.querySelector(".usage-ring") as HTMLElement).style.getPropertyValue(
        "--metre-composer-usage-ratio",
      ),
    ).toBe("1");
  });
});

it.each([false, true])("returns quote dismissal focus unless the host moved it (moved=%s)", async (moved) => {
  const { el } = await mountComposerBar({ value: "draft", quotedReply: { messageId: "q", excerpt: "引用" } });
  const pill = el.shadowRoot!.querySelector<MetreQuoteReplyPill>("metre-quote-reply-pill")!;
  await pill.updateComplete;
  const button = pill.shadowRoot!.querySelector("button")!;
  el.addEventListener("metre-composer-quote-clear", () => {
    el.quotedReply = null;
    if (moved) {
      submitButton(el).focus();
    }
  });
  button.focus();
  button.click();
  await el.updateComplete;
  expect(el.shadowRoot!.activeElement).toBe(moved ? submitButton(el) : textarea(el));
  expect(el.value).toBe("draft");
});
