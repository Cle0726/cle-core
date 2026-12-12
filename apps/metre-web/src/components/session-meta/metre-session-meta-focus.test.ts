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
