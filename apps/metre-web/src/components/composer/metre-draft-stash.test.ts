/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-draft-stash.ts";
import {
  DRAFT_STASH_CHANGE_EVENT,
  STASH_FULL_TEXT,
  STASH_UNAVAILABLE_TEXT,
  type DraftStashChangeDetail,
  type MetreDraftStash,
} from "./metre-draft-stash.ts";
import { DRAFT_STASH_STORAGE_PREFIX, MAX_DRAFT_STASH, type DraftStashStorage } from "./draft-stash.ts";

const SESSION = "agent:metre:s1";
const KEY = `${DRAFT_STASH_STORAGE_PREFIX}${SESSION}`;
const NOW = 1_700_000_000_000;

function memoryStorage(initial: Record<string, string> = {}): DraftStashStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

interface Mounted {
  el: MetreDraftStash;
  changes: string[];
}

async function mount(storage: DraftStashStorage | null, draft = "", sessionKey = SESSION): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-draft-stash
      .draft=${draft}
      .sessionKey=${sessionKey}
      .storage=${storage}
      .now=${() => NOW}
    ></metre-draft-stash>`,
    container,
  );
  const el = container.querySelector("metre-draft-stash") as MetreDraftStash;
  const changes: string[] = [];
  el.addEventListener(DRAFT_STASH_CHANGE_EVENT, (event) => {
    const value = (event as CustomEvent<DraftStashChangeDetail>).detail.value;
    changes.push(value);
    el.draft = value; // the host writes the draft back
  });
  await el.updateComplete;
  return { el, changes };
}

const q = <T extends Element = HTMLElement>(el: MetreDraftStash, sel: string): T | null =>
  el.shadowRoot!.querySelector<T>(sel);
const qa = (el: MetreDraftStash, sel: string): HTMLElement[] => [...el.shadowRoot!.querySelectorAll<HTMLElement>(sel)];

async function click(el: MetreDraftStash, sel: string, index = 0): Promise<void> {
  qa(el, sel)[index]!.click();
  await el.updateComplete;
  await el.updateComplete;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("<metre-draft-stash>", () => {
  it("renders nothing without a session", async () => {
    const { el } = await mount(memoryStorage(), "hi", "");
    expect(el.hidden).toBe(true);
    expect(q(el, ".rest")).toBeNull();
  });

  it("shows Rest aria-disabled while the draft is blank and hides the count", async () => {
    const { el, changes } = await mount(memoryStorage(), "   ");
    expect(q(el, ".rest")?.textContent).toBe("Rest");
    expect(q(el, ".rest")?.getAttribute("aria-label")).toBe("暂存：把输入框里写的先收起来");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
    await click(el, ".rest");
    expect(changes).toEqual([]);
  });

  it("stashes the draft, clears the composer and shows the count", async () => {
    const storage = memoryStorage();
    const { el, changes } = await mount(storage, "写到一半的话");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("false");
    await click(el, ".rest");
    expect(changes).toEqual([""]);
    const stored = JSON.parse(storage.data.get(KEY)!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ text: "写到一半的话", at: NOW });
    const count = q<HTMLButtonElement>(el, ".count")!;
    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe("1");
    expect(count.getAttribute("aria-label")).toBe("查看暂存的 1 条草稿");
    expect(count.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("opens the dialog listing each stash; 取回 only when the composer is empty", async () => {
    const storage = memoryStorage({
      [KEY]: JSON.stringify([
        { id: "a", text: "第一条草稿", at: NOW - 5 * 60_000 },
        { id: "b", text: "第二条", at: NOW - 10_000 },
      ]),
    });
    const { el } = await mount(storage, "正在写");
    await click(el, ".count");
    const dialog = q(el, ".menu")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("暂存的草稿");
    expect(q(el, ".menu-head")?.textContent?.trim()).toBe("暂存 2 · 输入框为空时可取回");
    expect(qa(el, ".menu-text").map((n) => n.textContent)).toEqual(["第一条草稿", "第二条"]);
    expect(qa(el, ".menu-when").map((n) => n.textContent)).toEqual(["5 分钟前", "刚才"]);
    expect(q(el, ".count")?.getAttribute("aria-expanded")).toBe("true");
    expect(qa(el, ".take").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    // 取回 is disabled while the composer has text, so focus lands on the first enabled button (×).
    expect(el.shadowRoot!.activeElement).toBe(qa(el, ".drop")[0]);
    el.draft = "";
    await el.updateComplete;
    expect(qa(el, ".take").some((b) => (b as HTMLButtonElement).disabled)).toBe(false);
  });

  it("restores into an empty composer, removes it from the stash and closes", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "回来吧", at: NOW }]) });
    const { el, changes } = await mount(storage, "");
    await click(el, ".count");
    expect(q(el, ".take")?.getAttribute("aria-label")).toBe("取回到输入框：回来吧");
    await click(el, ".take");
    expect(changes).toEqual(["回来吧"]);
    expect(storage.data.has(KEY)).toBe(false);
    expect(q(el, ".menu")).toBeNull();
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
  });

  it("deletes one stash and keeps the dialog open while others remain", async () => {
    const storage = memoryStorage({
      [KEY]: JSON.stringify([
        { id: "a", text: "x", at: NOW },
        { id: "b", text: "y", at: NOW },
      ]),
    });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    await click(el, ".drop");
    expect(JSON.parse(storage.data.get(KEY)!).map((x: { id: string }) => x.id)).toEqual(["b"]);
    expect(q(el, ".menu")).not.toBeNull();
    await click(el, ".drop");
    expect(storage.data.has(KEY)).toBe(false);
    expect(q(el, ".menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(q(el, ".rest"));
  });

  it("closes on Escape (focus back to the badge) and on an outside click", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "x", at: NOW }]) });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(q(el, ".count"));
    await click(el, ".count");
    document.body.click();
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
  });

  it("keeps the draft when the stash is full", async () => {
    const full = Array.from({ length: MAX_DRAFT_STASH }, (_, i) => ({ id: `i${i}`, text: `t${i}`, at: NOW }));
    const storage = memoryStorage({ [KEY]: JSON.stringify(full) });
    const { el, changes } = await mount(storage, "还想存");
    expect(q(el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q(el, ".rest")?.getAttribute("title")).toBe(STASH_FULL_TEXT);
    expect(q(el, ".notice")?.textContent).toBe(STASH_FULL_TEXT);
    await click(el, ".rest");
    expect(changes).toEqual([]);
  });

  it("keeps the draft and says so when storage is unusable", async () => {
    const broken: DraftStashStorage = {
      getItem: () => "[]",
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const { el, changes } = await mount(broken, "别丢");
    await click(el, ".rest");
    expect(changes).toEqual([]);
    expect(q(el, ".notice")?.textContent).toBe(STASH_UNAVAILABLE_TEXT);
    const corrupt = await mount(memoryStorage({ [KEY]: "{bad" }), "x");
    expect(q(corrupt.el, ".action")?.getAttribute("aria-disabled")).toBe("true");
    expect(q(corrupt.el, ".notice")?.textContent).toBe(STASH_UNAVAILABLE_TEXT);
  });

  it("loads each session's own stash and closes the dialog on a session switch", async () => {
    const storage = memoryStorage({ [KEY]: JSON.stringify([{ id: "a", text: "x", at: NOW }]) });
    const { el } = await mount(storage, "");
    await click(el, ".count");
    el.sessionKey = "agent:metre:s2";
    await el.updateComplete;
    await el.updateComplete;
    expect(q(el, ".menu")).toBeNull();
    expect(q<HTMLButtonElement>(el, ".count")?.hidden).toBe(true);
  });
});
