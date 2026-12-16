/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import {
  MetreSessionMeta,
  SESSION_META_RENAME_EVENT,
  type SessionMetaRenameDetail,
} from "./metre-session-meta.ts";

afterEach(() => document.body.replaceChildren());

async function startTitleEdit() {
  const el = document.createElement("metre-session-meta") as MetreSessionMeta;
  const nextButton = document.createElement("button");
  const nextInput = document.createElement("input");
  nextButton.textContent = "下一个控件";
  el.model = { title: "旧标题", pinnedSummary: "", locked: false };
  document.body.append(el, nextButton, nextInput);
  await el.updateComplete;
  const root = el.shadowRoot!;
  const seen: string[] = [];
  el.addEventListener(SESSION_META_RENAME_EVENT, (e) => {
    seen.push((e as CustomEvent<SessionMetaRenameDetail>).detail.title);
  });
  root.querySelector<HTMLElement>(".title-text")!.click();
  await el.updateComplete;
  const edit = root.querySelector<HTMLInputElement>("input.title-input")!;
  expect(root.activeElement).toBe(edit);
  function changeTitle() {
    edit.value = "新标题";
    edit.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }
  return { el, root, edit, nextButton, nextInput, seen, changeTitle };
}

describe("inline session title navigation", () => {
  it.each(["button", "input"] as const)("keeps the destination %s focused after a dirty blur", async (target) => {
    const { el, root, nextButton, nextInput, seen, changeTitle } = await startTitleEdit();
    changeTitle();
    const destination = target === "button" ? nextButton : nextInput;
    destination.focus();
    await el.updateComplete;
    expect(seen).toEqual(["新标题"]);
    expect(root.querySelector(".title-input")).toBeNull();
    expect(document.activeElement).toBe(destination);
  });

  it("keeps deliberate focus movement and emits nothing after a clean blur", async () => {
    const { el, nextButton, seen } = await startTitleEdit();
    nextButton.focus();
    await el.updateComplete;
    expect(document.activeElement).toBe(nextButton);
    expect(seen).toEqual([]);
  });

  it.each(["Enter", "Escape"] as const)("returns to the title on an explicit %s", async (key) => {
    const { el, root, edit, seen, changeTitle } = await startTitleEdit();
    changeTitle();
    edit.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await el.updateComplete;
    expect(root.activeElement).toBe(root.querySelector(".title-text"));
    expect(seen).toEqual(key === "Enter" ? ["新标题"] : []);
  });
});

describe("held Enter in the inline session title", () => {
  async function mountKeyboardTitle() {
    const el = document.createElement("metre-session-meta") as MetreSessionMeta;
    el.model = { title: "合成标题", locked: false, pinnedSummary: "" };
    const seen: string[] = [];
    el.addEventListener(SESSION_META_RENAME_EVENT, (event) => {
      event.stopImmediatePropagation();
      seen.push((event as CustomEvent<SessionMetaRenameDetail>).detail.title);
    }, true);
    document.body.append(el);
    await el.updateComplete;
    const root = el.shadowRoot!;
    root.querySelector<HTMLElement>(".title-text")!.focus();
    const press = async (key: string, repeat = false, isComposing = false) => {
      const event = new KeyboardEvent("keydown", {
        key, repeat, isComposing, bubbles: true, composed: true, cancelable: true,
      });
      root.activeElement!.dispatchEvent(event);
      await el.updateComplete;
      return event;
    };
    return { root, seen, press };
  }

  it("keeps the same editor focused while the opening Enter repeats, and still allows Escape", async () => {
    const { root, seen, press } = await mountKeyboardTitle();
    await press("Enter");
    const editor = root.querySelector<HTMLInputElement>(".title-input")!;
    expect(root.activeElement).toBe(editor);
    expect((await press("Enter", true, true)).defaultPrevented).toBe(false);
    expect(root.activeElement).toBe(editor);
    await press("Enter", true);
    expect(root.activeElement).toBe(editor);
    expect(editor.value).toBe("合成标题");
    await press("Enter", true);
    expect(root.querySelector(".title-input")).toBe(editor);
    await press("Escape");
    expect(root.activeElement).toBe(root.querySelector(".title-text"));
    expect(seen).toEqual([]);
  });

  it("does not reopen the title after its finishing Enter repeats on the returned trigger", async () => {
    const { root, seen, press } = await mountKeyboardTitle();
    await press(" ");
    expect(root.activeElement).toBe(root.querySelector(".title-input"));
    await press("Enter");
    const trigger = root.querySelector<HTMLElement>(".title-text")!;
    expect(root.activeElement).toBe(trigger);
    await press("Enter", true);
    expect(root.activeElement).toBe(trigger);
    expect(root.querySelector(".title-input")).toBeNull();
    await press("Enter");
    expect(root.activeElement).toBe(root.querySelector(".title-input"));
    await press("Escape");
    expect(seen).toEqual([]);
  });
});

it("keeps focus on the host's chosen destination after Enter commits a rename", async () => {
  const { el, edit, nextButton, seen, changeTitle } = await startTitleEdit();
  el.addEventListener(SESSION_META_RENAME_EVENT, () => nextButton.focus());
  changeTitle();
  edit.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await el.updateComplete;
  expect(seen).toEqual(["新标题"]);
  expect(document.activeElement).toBe(nextButton);
});
