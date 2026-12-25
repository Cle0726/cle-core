/* @vitest-environment jsdom */
// K6: native 「回到这一轮之前」 button + confirm box (was laolao-checkpoint.js).
import { nothing, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { installDialogPolyfill, nextFrame } from "../../../test-helpers/modal-dialog.ts";
import { normalizeCheckpointPlan } from "../checkpoint-helpers.ts";
import type { CheckpointButtonView, CheckpointDialogView } from "../checkpoint-native.ts";
import { renderMessageGroup } from "./chat-message.ts";
import {
  checkpointHitFor,
  renderCheckpointButton,
  renderCheckpointDialog,
} from "./checkpoint-view.ts";

const buttonView = (busy = false, open = vi.fn()): CheckpointButtonView => ({
  targets: new Map([
    ["a2", 1],
    ["b1", 2],
  ]),
  busy,
  open,
});

function assistantGroup(ids: string[], isStreaming = false): MessageGroup {
  return {
    kind: "group",
    key: "group",
    role: "assistant",
    timestamp: 1,
    isStreaming,
    messages: ids.map((id, index) => ({
      key: `msg:assistant:1:${index}`,
      message: { role: "assistant", content: `reply ${id}`, timestamp: 1, __openclaw: { id } },
    })),
  };
}

describe("checkpointHitFor", () => {
  it("picks the last entry id of the group that owns a turn", () => {
    expect(checkpointHitFor(buttonView(), ["a1", "a2"])).toEqual({ entryId: "a2", turn: 1 });
    expect(checkpointHitFor(buttonView(), ["b1", "zz"])).toEqual({ entryId: "b1", turn: 2 });
    expect(checkpointHitFor(buttonView(), ["a1"])).toBeNull();
    expect(checkpointHitFor(null, ["a2"])).toBeNull();
  });
});

describe("renderCheckpointButton", () => {
  it("renders the legacy markup and opens the clicked turn", () => {
    const host = document.createElement("div");
    const open = vi.fn();
    render(renderCheckpointButton(buttonView(false, open), { entryId: "b1", turn: 2 }), host);
    const box = host.querySelector<HTMLElement>(".pinkie-ckpt");
    expect(box?.dataset.entryId).toBe("b1");
    expect(box?.dataset.turn).toBe("2");
    expect(box?.dataset.busy).toBeUndefined();
    const button = host.querySelector<HTMLButtonElement>(".pinkie-ckpt__btn");
    expect(button?.textContent?.trim()).toBe("回到这一轮之前");
    expect(button?.hasAttribute("aria-disabled")).toBe(false);
    expect(host.querySelector(".pinkie-ckpt__hint")?.textContent).toBe("先停下再回退");
    button?.click();
    expect(open).toHaveBeenCalledWith("b1");
  });

  it("is aria-disabled, out of the tab order and inert while busy", () => {
    const host = document.createElement("div");
    const open = vi.fn();
    render(renderCheckpointButton(buttonView(true, open), { entryId: "b1", turn: 2 }), host);
    const button = host.querySelector<HTMLButtonElement>(".pinkie-ckpt__btn");
    expect(host.querySelector<HTMLElement>(".pinkie-ckpt")?.dataset.busy).toBe("1");
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    expect(button?.getAttribute("tabindex")).toBe("-1");
    button?.click();
    expect(open).not.toHaveBeenCalled();
  });
});

describe("message group footer", () => {
  it("puts the button last in the assistant footer actions of the turn's last entry", () => {
    const host = document.createElement("div");
    render(
      renderMessageGroup(assistantGroup(["a1", "a2"]), {
        showReasoning: false,
        sessionKey: "agent:main:main",
        checkpoint: buttonView(),
      }),
      host,
    );
    const actions = host.querySelector(".chat-group.assistant .chat-group-footer-actions");
    expect(actions?.lastElementChild?.classList.contains("pinkie-ckpt")).toBe(true);
    expect(host.querySelectorAll(".pinkie-ckpt")).toHaveLength(1);
    expect(host.querySelector<HTMLElement>(".pinkie-ckpt")?.dataset.entryId).toBe("a2");
  });

  it("draws nothing for streaming groups, unlisted turns or when the native layer stands down", () => {
    for (const [group, checkpoint] of [
      [assistantGroup(["a2"], true), buttonView()],
      [assistantGroup(["a1"]), buttonView()],
      [assistantGroup(["a2"]), null],
    ] as const) {
      const host = document.createElement("div");
      render(
        renderMessageGroup(group, { showReasoning: false, sessionKey: "k", checkpoint }),
        host,
      );
      expect(host.querySelector(".pinkie-ckpt")).toBeNull();
    }
  });
});

describe("renderCheckpointDialog", () => {
  const hosts: HTMLElement[] = [];
  const createHost = () => {
    const host = document.createElement("div");
    hosts.push(host);
    return host;
  };
  afterEach(() => {
    for (const host of hosts.splice(0)) {
      render(nothing, host);
      host.remove();
    }
  });

  const plan = normalizeCheckpointPlan({
    turn: 2,
    restore: [{ path: "src/a.ts", action: "modify" }],
    conflicts: [{ path: "src/b.ts", action: "recreate" }],
    unrecoverable: [{ path: "big.bin", reason: "too-large" }],
    auditIncomplete: [2, 3],
  });
  const dialogView = (patch: Partial<CheckpointDialogView> = {}): CheckpointDialogView => ({
    plan,
    busy: false,
    error: "",
    confirm: vi.fn(),
    cancel: vi.fn(),
    ...patch,
  });

  it("renders nothing without an open preview", () => {
    const host = createHost();
    render(renderCheckpointDialog(null), host);
    expect(document.body.querySelector(".pinkie-ckpt-modal")).toBeNull();
  });

  it("shows the legacy copy, file groups and audit note", () => {
    const host = createHost();
    render(renderCheckpointDialog(dialogView()), host);
    const box = document.body.querySelector(".laolao-modal.pinkie-ckpt-modal");
    expect(box?.querySelector(".laolao-modal__title")?.textContent).toBe("回到第 2 轮之前");
    const explanation = "第 2 轮和之后的对话会撤掉；这几轮里改过的文件会还原。";
    expect(box?.querySelector(".laolao-modal__body")?.textContent).toBe(explanation);
    expect(box?.getAttribute("aria-describedby")).toBe("pinkie-ckpt-description");
    expect(document.body.querySelector("#pinkie-ckpt-description")?.textContent).toBe(explanation);
    expect(document.body.querySelector(".pinkie-ckpt-mask")?.parentElement).toBe(document.body);
    expect(
      [...document.body.querySelectorAll(".pinkie-ckpt-group__title")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["会还原", "之后被别处改过（勾上才覆盖）", "还原不了"]);
    expect(
      [...document.body.querySelectorAll(".pinkie-ckpt-file__note")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["改回原样", "重新放回（这几轮删掉的）", "太大没存"]);
    expect(document.body.querySelector(".pinkie-ckpt-note")?.textContent?.trim()).toBe(
      "第 2、3 轮用命令改过的文件可能没有全列出来",
    );
    expect(
      [...document.body.querySelector(".pinkie-ckpt-note")!.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent),
    ).toEqual(["第 2、3 轮用命令改过的文件可能没有全列出来"]);
    expect(document.body.querySelector('input[type="checkbox"]')?.getAttribute("aria-label")).toBe(
      "覆盖 src/b.ts",
    );
    expect(document.body.querySelector<HTMLElement>(".laolao-modal__error")?.hidden).toBe(true);
  });

  it("opens with safe cancel focus before any conflict checkbox or destructive action", async () => {
    const host = createHost();
    const restore = installDialogPolyfill();
    document.body.append(host);
    try {
      const view = dialogView();
      render(renderCheckpointDialog(view), host);
      const dialog = document.body.querySelector(".pinkie-ckpt-modal")!;
      expect(dialog.getAttribute("role")).toBe("alertdialog");
      const cancel = document.body.querySelector<HTMLButtonElement>(".laolao-modal__btn");
      expect(document.activeElement).toBe(cancel);
      expect(cancel?.textContent?.trim()).toBe("算了");
      expect(document.body.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
        false,
      );
      expect(view.confirm).not.toHaveBeenCalled();
    } finally {
      render(nothing, host);
      host.remove();
      restore();
    }
  });

  it("Escape from the initial cancel closes the preview and restores its opener without rollback", async () => {
    const host = createHost();
    const restore = installDialogPolyfill();
    const opener = document.createElement("button");
    document.body.append(opener, host);
    try {
      opener.focus();
      const view = dialogView({ cancel: vi.fn(() => render(nothing, host)) });
      render(renderCheckpointDialog(view), host);
      await nextFrame();
      const cancel = document.body.querySelector<HTMLButtonElement>(".laolao-modal__btn")!;
      expect(document.activeElement).toBe(cancel);
      cancel.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
      await nextFrame();
      expect(view.cancel).toHaveBeenCalledExactlyOnceWith();
      expect(view.confirm).not.toHaveBeenCalled();
      expect(document.body.querySelector(".pinkie-ckpt-mask")).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      render(nothing, host);
      host.remove();
      opener.remove();
      restore();
    }
  });

  it("cycles Tab within the body mask, rejects background clicks while busy, and cleans up", () => {
    const host = createHost();
    document.body.append(host);
    const view = dialogView();
    render(renderCheckpointDialog(view), host);
    const mask = document.body.querySelector<HTMLElement>(".pinkie-ckpt-mask")!;
    const buttons = mask.querySelectorAll<HTMLButtonElement>("button");
    const pick = mask.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(buttons[0]);
    const tab = (shiftKey = false) =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true }),
      );
    tab();
    expect(document.activeElement).toBe(buttons[1]);
    tab();
    expect(document.activeElement).toBe(pick);
    tab(true);
    expect(document.activeElement).toBe(buttons[1]);
    render(renderCheckpointDialog({ ...view, busy: true }), host);
    expect(document.body.querySelectorAll(".pinkie-ckpt-mask")).toHaveLength(1);
    mask.dispatchEvent(new Event("pointerdown"));
    expect(view.cancel).not.toHaveBeenCalled();
    render(nothing, host);
    expect(document.body.querySelector(".pinkie-ckpt-mask")).toBeNull();
    expect(tab()).toBe(true);
  });

  it("confirms with the checked conflicts and cancels on 算了 / Escape", () => {
    const host = createHost();
    document.body.append(host);
    const view = dialogView();
    render(renderCheckpointDialog(view), host);
    const buttons = document.body.querySelectorAll<HTMLButtonElement>(".laolao-modal__btn");
    buttons[1]?.click();
    expect(view.confirm).toHaveBeenLastCalledWith([]);
    document.body.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
    buttons[1]?.click();
    expect(view.confirm).toHaveBeenLastCalledWith(["src/b.ts"]);
    buttons[0]?.click();
    expect(view.cancel).toHaveBeenCalledTimes(1);
    document.body
      .querySelector(".pinkie-ckpt-mask")
      ?.dispatchEvent(new CustomEvent("modal-cancel", { bubbles: true }));
    expect(view.cancel).toHaveBeenCalledTimes(2);
    host.remove();
  });

  it("locks both buttons while restoring and shows a restore error", () => {
    const host = createHost();
    const view = dialogView({ busy: true, error: "文件被占用" });
    render(renderCheckpointDialog(view), host);
    const buttons = document.body.querySelectorAll<HTMLButtonElement>(".laolao-modal__btn");
    expect([...buttons].every((button) => button.disabled)).toBe(true);
    expect(buttons[1]?.textContent?.trim()).toBe("正在回退…");
    const error = document.body.querySelector<HTMLElement>(".laolao-modal__error");
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe("文件被占用");
    document.body
      .querySelector(".pinkie-ckpt-mask")
      ?.dispatchEvent(new CustomEvent("modal-cancel", { bubbles: true }));
    expect(view.cancel).not.toHaveBeenCalled();
  });
});
