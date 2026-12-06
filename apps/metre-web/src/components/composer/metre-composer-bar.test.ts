/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-composer-bar.ts";
import type { MetreComposerBar } from "./metre-composer-bar.ts";

function keydownEvent(init: {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: init.key,
    shiftKey: init.shiftKey ?? false,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, "isComposing", { value: init.isComposing ?? false });
  Object.defineProperty(event, "keyCode", {
    value: init.keyCode ?? (init.key === "Enter" ? 13 : 0),
  });
  return event;
}

async function mountComposerBar(
  props: Partial<Pick<MetreComposerBar, "value" | "streaming" | "disabled" | "queuedCount">> = {},
): Promise<{ container: HTMLDivElement; el: MetreComposerBar }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-composer-bar
      .value=${props.value ?? ""}
      ?streaming=${props.streaming ?? false}
      ?disabled=${props.disabled ?? false}
      .queuedCount=${props.queuedCount ?? 0}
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
});

describe("metre-composer-bar slots", () => {
  it("renders named slots for attachments, leading tools, and the tempo chip", async () => {
    const { el } = await mountComposerBar();

    expect(el.shadowRoot!.querySelector('slot[name="attachments"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('slot[name="leading"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('slot[name="tempo"]')).not.toBeNull();
  });
});

describe("metre-composer-bar disabled state", () => {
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
