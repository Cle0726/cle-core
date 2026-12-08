/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import type { ComposerQueueItem } from "../../state/composer-queue-store.ts";
import "./metre-composer-queue.ts";
import {
  QUEUE_ACTION_EVENT,
  type MetreComposerQueue,
  type QueueActionDetail,
} from "./metre-composer-queue.ts";

const ITEMS: readonly ComposerQueueItem[] = [
  { id: "a", sessionKey: "s1", text: "先把测试跑一遍" },
  { id: "b", sessionKey: "s1", text: "然后   看一下\n截图", sendState: "failed" },
  { id: "c", sessionKey: "s1", text: "最后提 PR", kind: "steered" },
];

async function mount(props: Partial<Pick<MetreComposerQueue, "items" | "paused" | "disabled">>) {
  const el = document.createElement("metre-composer-queue");
  Object.assign(el, props);
  document.body.append(el);
  await el.updateComplete;
  const actions: QueueActionDetail[] = [];
  el.addEventListener(QUEUE_ACTION_EVENT, (event) => {
    actions.push((event as CustomEvent<QueueActionDetail>).detail);
  });
  return { el, actions, root: el.shadowRoot! };
}

function rowButton(root: ShadowRoot, id: string, action: string): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(`li[data-id="${id}"] button[data-action="${action}"]`)!;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("<metre-composer-queue>", () => {
  it("renders nothing for an empty queue", async () => {
    const { root } = await mount({ items: [] });
    expect(root.querySelector(".card")).toBeNull();
  });

  it("lists items in order with collapsed text and status tags", async () => {
    const { root } = await mount({ items: ITEMS });
    const rows = [...root.querySelectorAll("li")];
    expect(rows.map((row) => row.dataset.id)).toEqual(["a", "b", "c"]);
    expect(rows.map((row) => row.querySelector(".text")!.textContent)).toEqual([
      "先把测试跑一遍",
      "然后 看一下 截图",
      "最后提 PR",
    ]);
    expect(rows.map((row) => row.querySelector(".tag")?.textContent ?? "")).toEqual([
      "",
      "发送失败",
      "确认追加中",
    ]);
    expect(rows[1]!.querySelector(".tag")!.classList.contains("failed")).toBe(true);
  });

  it("emits metre-queue-action with the item id for each control", async () => {
    const { root, actions } = await mount({ items: ITEMS });
    rowButton(root, "a", "down").click();
    rowButton(root, "b", "up").click();
    rowButton(root, "b", "steer").click();
    rowButton(root, "a", "edit").click();
    rowButton(root, "b", "remove").click();
    expect(actions).toEqual([
      { action: "down", id: "a" },
      { action: "up", id: "b" },
      { action: "steer", id: "b" },
      { action: "edit", id: "a" },
      { action: "remove", id: "b" },
    ]);
  });

  it("disables moves at the edges and every control on an item being steered", async () => {
    const { root } = await mount({ items: ITEMS });
    expect(rowButton(root, "a", "up").disabled).toBe(true);
    expect(rowButton(root, "a", "down").disabled).toBe(false);
    for (const action of ["up", "down", "steer", "edit", "remove"]) {
      expect(rowButton(root, "c", action).disabled).toBe(true);
    }
  });

  it("shows the paused row with a resume control only while paused", async () => {
    const { el, root, actions } = await mount({ items: ITEMS, paused: false });
    expect(root.querySelector(".paused")).toBeNull();
    el.paused = true;
    await el.updateComplete;
    expect(root.querySelector(".paused span")!.textContent).toBe("已暂停");
    root.querySelector<HTMLButtonElement>(".resume")!.click();
    expect(actions).toEqual([{ action: "resume", id: null }]);
  });

  it("disabled turns every control off", async () => {
    const { root } = await mount({ items: ITEMS, paused: true, disabled: true });
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);
  });

  it("events cross the shadow boundary", async () => {
    const { root } = await mount({ items: ITEMS });
    const seen: string[] = [];
    document.body.addEventListener(QUEUE_ACTION_EVENT, (event) => {
      seen.push((event as CustomEvent<QueueActionDetail>).detail.action);
    });
    rowButton(root, "a", "edit").click();
    expect(seen).toEqual(["edit"]);
  });
});
