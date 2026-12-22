/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-sidebar-panel.ts";
import {
  SIDEBAR_CLOSE_EVENT,
  SIDEBAR_DELETE_EVENT,
  SIDEBAR_FILTER_CHANGE_EVENT,
  SIDEBAR_NEW_EVENT,
  SIDEBAR_RENAME_EVENT,
  SIDEBAR_SELECT_EVENT,
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
  type MetreSidebarPanel,
  type SidebarFilterChangeEventDetail,
  type SidebarRenameEventDetail,
  type SidebarSessionEventDetail,
} from "./metre-sidebar-panel.ts";
import type { SidebarSessionMeta } from "./pin-archive.ts";
import { buildSessionTree, type SessionFilter, type SessionTreeNode } from "../../state/session-tree-store.ts";
import type { SessionRow } from "../../transport/rpc-types.ts";

const ROW_A: SessionRow = { key: "agent:a:main", label: "会话 A", updatedAt: 300, hasActiveRun: true };
const ROW_B: SessionRow = { key: "agent:b:main", label: "会话 B 等待", updatedAt: 200 };
const ROW_C: SessionRow = { key: "agent:c:main", label: "会话 C 出错", updatedAt: 100 };
const ROW_D: SessionRow = { key: "agent:d:main", label: "会话 D 未读", updatedAt: 50 };
const ROW_E: SessionRow = {
  key: "agent:e:main",
  label: "会话 E",
  updatedAt: 10,
  modelProvider: "external-engine",
};

function defaultRoots(): readonly SessionTreeNode[] {
  return buildSessionTree([ROW_A, ROW_B, ROW_C, ROW_D, ROW_E]);
}

function defaultMeta(): ReadonlyMap<string, SidebarSessionMeta> {
  return new Map([
    [ROW_A.key, { pinned: true }],
    [ROW_C.key, { archived: true }],
  ]);
}

interface MountOptions {
  readonly roots?: readonly SessionTreeNode[];
  readonly metaByKey?: ReadonlyMap<string, SidebarSessionMeta>;
  readonly pendingSessionKeys?: ReadonlySet<string>;
  readonly selectedKey?: string | null;
  readonly filter?: SessionFilter;
  readonly lastErrorByKey?: ReadonlyMap<string, string>;
}

async function mountSidebarPanel(
  options: MountOptions = {},
): Promise<{ container: HTMLDivElement; el: MetreSidebarPanel }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-sidebar-panel
      .roots=${options.roots ?? defaultRoots()}
      .metaByKey=${options.metaByKey ?? defaultMeta()}
      .pendingSessionKeys=${options.pendingSessionKeys ?? new Set<string>()}
      .selectedKey=${options.selectedKey ?? null}
      .filter=${options.filter ?? "all"}
      .lastErrorByKey=${options.lastErrorByKey ?? new Map<string, string>()}
    ></metre-sidebar-panel>`,
    container,
  );
  const el = container.querySelector("metre-sidebar-panel") as MetreSidebarPanel;
  await el.updateComplete;
  return { container, el };
}

function filterInput(el: MetreSidebarPanel): HTMLInputElement {
  return el.shadowRoot!.querySelector(".filter-input") as HTMLInputElement;
}

function filterSegments(el: MetreSidebarPanel): HTMLButtonElement[] {
  return Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".status-filter-row .filter-seg"));
}

function listEl(el: MetreSidebarPanel): HTMLElement {
  return el.shadowRoot!.querySelector(".list") as HTMLElement;
}

function rowButton(el: MetreSidebarPanel, key: string): HTMLButtonElement | null {
  return el.shadowRoot!.querySelector(`.row-main[data-key="${key}"]`);
}

function rowKeys(el: MetreSidebarPanel): string[] {
  return Array.from(el.shadowRoot!.querySelectorAll(".row-main")).map((node) =>
    (node as HTMLElement).dataset.key ?? "",
  );
}

function moreButton(el: MetreSidebarPanel, key: string): HTMLButtonElement | null {
  return rowButton(el, key)?.parentElement?.querySelector<HTMLButtonElement>(".more-btn") ?? null;
}

/** Opens the row's menu through its … button (unless it is already open for that row) and returns the menu item with this label. */
async function actionButton(el: MetreSidebarPanel, key: string, label: string): Promise<HTMLButtonElement | null> {
  const more = moreButton(el, key);
  if (!more) {
    return null;
  }
  if (more.getAttribute("aria-expanded") !== "true") {
    more.click();
    await el.updateComplete;
  }
  return (
    Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".context-menu-item")).find(
      (item) => item.textContent?.trim() === label,
    ) ?? null
  );
}

/** Expands the 已归档 group (collapsed by default) so archived rows render. */
async function expandArchived(el: MetreSidebarPanel): Promise<void> {
  el.shadowRoot!.querySelector<HTMLButtonElement>(".group-header")!.click();
  await el.updateComplete;
}

function dispatchKeydown(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-sidebar-panel grouping and badges", () => {
  it("keeps row focus in the rendered day-group order when a parent and child were updated on different days", async () => {
    const noon = new Date().setHours(12, 0, 0, 0);
    const earlier = { key: "sample:parent", updatedAt: noon - 3 * 86_400_000 };
    const today = { key: "sample:child", parentSessionKey: earlier.key, updatedAt: noon };
    const pinned = { key: "sample:pinned", updatedAt: noon };
    const archived = { key: "sample:archived", updatedAt: noon };
    const { el } = await mountSidebarPanel({
      roots: buildSessionTree([today, earlier, pinned, archived]),
      metaByKey: new Map([[pinned.key, { pinned: true }], [archived.key, { archived: true }]]),
    });
    expect(rowKeys(el)).toEqual([pinned.key, today.key, earlier.key]);
    const selected = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, selected);
    const first = rowButton(el, pinned.key)!;
    first.focus();
    await el.updateComplete;
    for (const [key, expected] of [
      ["ArrowDown", today.key], ["ArrowDown", earlier.key], ["ArrowDown", pinned.key],
      ["End", earlier.key], ["ArrowUp", today.key], ["Home", pinned.key],
    ] as const) {
      dispatchKeydown(el.shadowRoot!.activeElement as HTMLElement, key);
      await el.updateComplete;
      expect((el.shadowRoot!.activeElement as HTMLElement).dataset.key).toBe(expected);
      expect(el.shadowRoot!.querySelector('[role="option"][tabindex="0"]')).toBe(el.shadowRoot!.activeElement);
    }
    expect(selected).not.toHaveBeenCalled();
  });

  it("orders rows as pinned, then active, with archived collapsed by default", async () => {
    const { el } = await mountSidebarPanel();

    expect(rowKeys(el)).toEqual([ROW_A.key, ROW_B.key, ROW_D.key, ROW_E.key]);
  });

  it("expands the archived group on header click and shows its count", async () => {
    const { el } = await mountSidebarPanel();
    const header = el.shadowRoot!.querySelector(".group-header") as HTMLButtonElement;
    expect(header.textContent).toContain("1");
    expect(header.getAttribute("aria-expanded")).toBe("false");

    header.click();
    await el.updateComplete;

    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(rowKeys(el)).toEqual([ROW_A.key, ROW_B.key, ROW_D.key, ROW_E.key, ROW_C.key]);
  });

  it("shows an empty state when there are no sessions at all", async () => {
    const { el } = await mountSidebarPanel({ roots: [] });

    expect(el.shadowRoot!.querySelector(".empty")!.textContent).toBe("暂无会话");
  });

  it("renders the running badge for a session with an active run", async () => {
    const { el } = await mountSidebarPanel();

    const badge = rowButton(el, ROW_A.key)!.querySelector(".badge.running");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toContain("进行中");
  });

  it("renders the pending badge for a session waiting on the user", async () => {
    const { el } = await mountSidebarPanel();

    const badge = rowButton(el, ROW_B.key)!.querySelector(".badge.pending");
    expect(badge).not.toBeNull();
  });

  it("renders the error badge for an archived session labeled as errored", async () => {
    const { el } = await mountSidebarPanel();
    el.shadowRoot!.querySelector<HTMLButtonElement>(".group-header")!.click();
    await el.updateComplete;

    const badge = rowButton(el, ROW_C.key)!.querySelector(".badge.error");
    expect(badge).not.toBeNull();
  });

  it("renders the unread badge for a session labeled as unread", async () => {
    const { el } = await mountSidebarPanel();

    const badge = rowButton(el, ROW_D.key)!.querySelector(".badge.unread");
    expect(badge).not.toBeNull();
  });

  it("renders the external-engine badge for a session with a modelProvider, and no status badge when idle", async () => {
    const { el } = await mountSidebarPanel();

    const row = rowButton(el, ROW_E.key)!;
    expect(row.querySelector(".badge.external")).not.toBeNull();
    expect(row.querySelector(".badge.running, .badge.pending, .badge.error, .badge.unread")).toBeNull();
  });

  it("classifies a session as pending when it has a pending approval request, overriding idle label text", async () => {
    const { el } = await mountSidebarPanel({
      roots: buildSessionTree([{ key: "agent:f:main", label: "会话 F" }]),
      metaByKey: new Map(),
      pendingSessionKeys: new Set(["agent:f:main"]),
    });

    const badge = rowButton(el, "agent:f:main")!.querySelector(".badge.pending");
    expect(badge).not.toBeNull();
  });
});

describe("metre-sidebar-panel keyword filter", () => {
  it("keeps the initially folded empty filter out of the sequential tab order", async () => {
    const { el } = await mountSidebarPanel();
    const input = filterInput(el);

    expect(input.closest(".filter-row")?.classList.contains("filter-row--expanded")).toBe(false);
    expect(input.tabIndex).toBe(-1);
  });

  it("restores the tab stop and focuses the input when Search opens the filter", async () => {
    const { el } = await mountSidebarPanel();
    const input = filterInput(el);
    const search = el.shadowRoot!.querySelector<HTMLButtonElement>(
      '.top-icons button[aria-label="搜索"]',
    )!;

    search.click();
    await el.updateComplete;

    expect(input.closest(".filter-row")?.classList.contains("filter-row--expanded")).toBe(true);
    expect(input.tabIndex).toBe(0);
    expect(el.shadowRoot!.activeElement).toBe(input);
  });

  it("leaves a non-empty filter visible and tabbable without activating Search", async () => {
    const { el } = await mountSidebarPanel();
    const input = filterInput(el);
    input.value = "等待";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;

    expect(input.closest(".filter-row")?.classList.contains("filter-row--expanded")).toBe(true);
    expect(input.tabIndex).toBe(0);
    expect(rowKeys(el)).toEqual([ROW_B.key]);
  });

  it("filters the visible rows by keyword, matching label text", async () => {
    const { el } = await mountSidebarPanel();

    filterInput(el).value = "出错";
    filterInput(el).dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    el.shadowRoot!.querySelector<HTMLButtonElement>(".group-header")?.click();
    await el.updateComplete;

    expect(rowKeys(el)).toEqual([ROW_C.key]);
  });

  it("shows a no-match empty state when the keyword matches nothing", async () => {
    const { el } = await mountSidebarPanel();

    filterInput(el).value = "不存在的关键字";
    filterInput(el).dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".empty")!.textContent).toBe("没有找到匹配的会话");
  });

  it("shows a clear button only once a keyword has been typed, and clears it on click", async () => {
    const { el } = await mountSidebarPanel();
    expect(el.shadowRoot!.querySelector(".filter-clear")).toBeNull();

    filterInput(el).value = "A";
    filterInput(el).dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".filter-clear")).not.toBeNull();

    el.shadowRoot!.querySelector<HTMLButtonElement>(".filter-clear")!.click();
    await el.updateComplete;

    expect(filterInput(el).value).toBe("");
    expect(el.shadowRoot!.querySelector(".filter-clear")).toBeNull();
  });

  it("ordinary Escape blurs the filter without clearing the keyword or leaking to its host", async () => {
    const { container, el } = await mountSidebarPanel();
    const input = filterInput(el);
    input.value = "会话";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    input.focus();
    expect(el.shadowRoot!.activeElement).toBe(input);
    const onHostKey = vi.fn();
    container.addEventListener("keydown", onHostKey);

    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    input.dispatchEvent(escape);
    await el.updateComplete;

    expect(el.shadowRoot!.activeElement).not.toBe(input);
    expect(input.value).toBe("会话");
    expect(onHostKey).not.toHaveBeenCalled();
    expect(escape.defaultPrevented).toBe(false);
  });

  it.each([
    { label: "active composition", isComposing: true, keyCode: 27 },
    { label: "IME fallback 229", isComposing: false, keyCode: 229 },
  ])("lets $label Escape reach IME without moving filter focus", async ({ isComposing, keyCode }) => {
    const { container, el } = await mountSidebarPanel();
    const input = filterInput(el);
    input.value = "会话";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    input.focus();
    expect(el.shadowRoot!.activeElement).toBe(input);
    const onHostKey = vi.fn();
    container.addEventListener("keydown", onHostKey);
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      isComposing,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    Object.defineProperty(escape, "keyCode", { value: keyCode });

    input.dispatchEvent(escape);
    await el.updateComplete;

    expect(el.shadowRoot!.activeElement).toBe(input);
    expect(input.value).toBe("会话");
    expect(escape.defaultPrevented).toBe(false);
    expect(onHostKey).toHaveBeenCalledExactlyOnceWith(escape);
  });
});

describe("metre-sidebar-panel status filter", () => {
  it("renders all five status options as a segmented control with the controlled value pressed", async () => {
    const { el } = await mountSidebarPanel({ filter: "running" });

    const segments = filterSegments(el);
    expect(segments.map((segment) => segment.dataset.filter)).toEqual([
      "all",
      "running",
      "waiting",
      "unread",
      "error",
    ]);
    expect(segments.map((segment) => segment.textContent?.trim())).toEqual(["全部", "在跑", "等你", "未读", "出错"]);
    expect(
      segments.filter((segment) => segment.getAttribute("aria-pressed") === "true").map((segment) => segment.dataset.filter),
    ).toEqual(["running"]);
    const group = el.shadowRoot!.querySelector(".status-filter-row")!;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe("状态筛选");
    expect(el.shadowRoot!.querySelector("select")).toBeNull();
  });

  it("dispatches a bubbling, composed metre-sidebar-filter-change event with the selected value", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_FILTER_CHANGE_EVENT, handler);

    filterSegments(el)
      .find((segment) => segment.dataset.filter === "unread")!
      .click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarFilterChangeEventDetail>;
    expect(event.detail.filter).toBe("unread");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("clicking the already-pressed segment does not dispatch", async () => {
    const { el } = await mountSidebarPanel({ filter: "running" });
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_FILTER_CHANGE_EVENT, handler);

    filterSegments(el)
      .find((segment) => segment.dataset.filter === "running")!
      .click();

    expect(handler).not.toHaveBeenCalled();
  });

  it("hides rows that do not match a non-all status filter (host is expected to re-apply it via the filter prop)", async () => {
    const { el } = await mountSidebarPanel({ filter: "unread" });

    expect(rowKeys(el)).toEqual([ROW_D.key]);
  });
});

describe("metre-sidebar-panel rename", () => {
  it("enters rename mode on the rename action, pre-filling the current label", async () => {
    const { el } = await mountSidebarPanel();

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;

    const input = el.shadowRoot!.querySelector<HTMLInputElement>(`.rename-input[data-key="${ROW_B.key}"]`);
    expect(input).not.toBeNull();
    expect(input!.value).toBe(ROW_B.label);
    expect(rowButton(el, ROW_B.key)).toBeNull();
  });

  it("commits a trimmed rename on Enter, dispatching metre-sidebar-rename once", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(`.rename-input[data-key="${ROW_B.key}"]`)!;
    input.value = "  新名字  ";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    dispatchKeydown(input, "Enter");
    input.dispatchEvent(new Event("blur"));
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarRenameEventDetail>;
    expect(event.detail).toEqual({ key: ROW_B.key, label: "新名字" });
    expect(el.shadowRoot!.querySelector(".rename-input")).toBeNull();
  });

  it("commits label: null when the rename draft is blank, clearing the custom label", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(`.rename-input[data-key="${ROW_B.key}"]`)!;
    input.value = "   ";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    dispatchKeydown(input, "Enter");
    await el.updateComplete;

    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarRenameEventDetail>;
    expect(event.detail).toEqual({ key: ROW_B.key, label: null });
  });

  it("Escape cancels the rename without dispatching an event", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(`.rename-input[data-key="${ROW_B.key}"]`)!;
    dispatchKeydown(input, "Escape");
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect(rowButton(el, ROW_B.key)).not.toBeNull();
  });

  it("the explicit Cancel button exits rename mode without dispatching an event", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const cancelButton = Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".action-btn")).find(
      (button) => button.textContent?.trim() === "取消",
    )!;
    cancelButton.click();
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect(rowButton(el, ROW_B.key)).not.toBeNull();
  });

  it("a blur following an Enter commit does not dispatch a second event", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(`.rename-input[data-key="${ROW_B.key}"]`)!;
    dispatchKeydown(input, "Enter");
    input.dispatchEvent(new Event("blur"));
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("metre-sidebar-panel delete (archived rows only, two-step confirm)", () => {
  it("does not offer 删除 on an active row", async () => {
    const { el } = await mountSidebarPanel();

    expect(await actionButton(el, ROW_B.key, "删除")).toBeNull();
  });

  it("offers 删除 next to 取消归档 on an archived row", async () => {
    const { el } = await mountSidebarPanel();
    await expandArchived(el);

    expect(await actionButton(el, ROW_C.key, "删除")).not.toBeNull();
    const items = Array.from(el.shadowRoot!.querySelectorAll(".context-menu-item")).map(
      (node) => node.textContent?.trim(),
    );
    expect(items).toEqual(["置顶", "取消归档", "重命名", "删除"]);
  });

  it("first click arms the confirm state without dispatching an event", async () => {
    const { el } = await mountSidebarPanel();
    await expandArchived(el);
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_DELETE_EVENT, handler);

    (await actionButton(el, ROW_C.key, "删除"))!.click();
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect((await actionButton(el, ROW_C.key, "确认删除"))).not.toBeNull();
  });

  it("second click on the armed button dispatches metre-sidebar-delete with the key", async () => {
    const { el } = await mountSidebarPanel();
    await expandArchived(el);
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_DELETE_EVENT, handler);

    (await actionButton(el, ROW_C.key, "删除"))!.click();
    await el.updateComplete;
    (await actionButton(el, ROW_C.key, "确认删除"))!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_C.key);
    expect((await actionButton(el, ROW_C.key, "删除"))).not.toBeNull();
  });

  it("starting a rename on another row disarms a pending delete confirmation", async () => {
    const { el } = await mountSidebarPanel();
    await expandArchived(el);

    (await actionButton(el, ROW_C.key, "删除"))!.click();
    await el.updateComplete;
    expect((await actionButton(el, ROW_C.key, "确认删除"))).not.toBeNull();

    (await actionButton(el, ROW_D.key, "重命名"))!.click();
    await el.updateComplete;

    expect((await actionButton(el, ROW_C.key, "删除"))).not.toBeNull();
  });
});

describe("metre-sidebar-panel pending/disabled state", () => {
  it("disables pin/archive/rename actions for a key in pendingSessionKeys", async () => {
    const { el } = await mountSidebarPanel({ pendingSessionKeys: new Set([ROW_B.key]) });

    for (const label of ["置顶", "归档", "重命名"]) {
      expect((await actionButton(el, ROW_B.key, label))!.disabled).toBe(true);
    }
    expect((await actionButton(el, ROW_D.key, "置顶"))!.disabled).toBe(false);
  });

  it("disables delete on an archived row whose key is pending", async () => {
    const { el } = await mountSidebarPanel({ pendingSessionKeys: new Set([ROW_C.key]) });
    await expandArchived(el);

    expect((await actionButton(el, ROW_C.key, "删除"))!.disabled).toBe(true);
  });
});

describe("metre-sidebar-panel right-click context menu", () => {
  it("opens the context menu at the pointer position on right-click", async () => {
    const { el } = await mountSidebarPanel();

    rowButton(el, ROW_B.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 42, clientY: 84 }),
    );
    await el.updateComplete;

    const menu = el.shadowRoot!.querySelector(".context-menu") as HTMLElement;
    expect(menu).not.toBeNull();
    expect(menu.style.left).toBe("42px");
    expect(menu.style.top).toBe("84px");
  });

  it("labels the pin item according to the target row's current pinned state", async () => {
    const { el } = await mountSidebarPanel();

    rowButton(el, ROW_A.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 1, clientY: 1 }),
    );
    await el.updateComplete;

    const items = Array.from(el.shadowRoot!.querySelectorAll(".context-menu-item")).map(
      (node) => node.textContent?.trim(),
    );
    expect(items).toEqual(["取消置顶", "归档", "重命名"]);
  });

  it("clicking the pin item dispatches metre-sidebar-toggle-pin and closes the menu", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_TOGGLE_PIN_EVENT, handler);

    rowButton(el, ROW_B.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 1, clientY: 1 }),
    );
    await el.updateComplete;
    el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".context-menu-item")[0]!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    expect((handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>).detail.key).toBe(ROW_B.key);
    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
  });

  it("clicking the rename item enters rename mode and closes the menu", async () => {
    const { el } = await mountSidebarPanel();

    rowButton(el, ROW_B.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 1, clientY: 1 }),
    );
    await el.updateComplete;
    el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".context-menu-item")[2]!.click();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
    expect(el.shadowRoot!.querySelector(`.rename-input[data-key="${ROW_B.key}"]`)).not.toBeNull();
  });

  it("a click outside the component closes the menu", async () => {
    const { el } = await mountSidebarPanel();

    rowButton(el, ROW_B.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 1, clientY: 1 }),
    );
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".context-menu")).not.toBeNull();

    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
  });

  it("Escape closes the menu", async () => {
    const { el } = await mountSidebarPanel();

    rowButton(el, ROW_B.key)!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, composed: true, clientX: 1, clientY: 1 }),
    );
    await el.updateComplete;

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
  });
});

describe("metre-sidebar-panel … button", () => {
  it("shows one … button per row instead of inline pin/archive/rename/delete buttons", async () => {
    const { el } = await mountSidebarPanel();

    const actions = rowButton(el, ROW_B.key)!.parentElement!.querySelector(".row-actions")!;
    const buttons = Array.from(actions.querySelectorAll("button"));
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.classList.contains("more-btn")).toBe(true);
    expect(buttons[0]!.textContent?.trim()).toBe("⋯");
    expect(buttons[0]!.getAttribute("aria-label")).toBe("会话操作");
    expect(buttons[0]!.getAttribute("aria-haspopup")).toBe("menu");
    expect(el.shadowRoot!.querySelector(".action-btn")).toBeNull();
  });

  it.each([false, true])("navigates the open menu with arrows, without activating actions (archived=%s)", async (archived) => {
    const { el, container } = await mountSidebarPanel();
    if (archived) {
      await expandArchived(el);
    }
    const key = archived ? ROW_C.key : ROW_B.key;
    const root = el.shadowRoot!;
    const more = moreButton(el, key)!;
    const actions = vi.fn();
    for (const name of [SIDEBAR_SELECT_EVENT, SIDEBAR_TOGGLE_PIN_EVENT, SIDEBAR_TOGGLE_ARCHIVE_EVENT, SIDEBAR_RENAME_EVENT, SIDEBAR_DELETE_EVENT]) {
      el.addEventListener(name, actions);
    }
    more.focus();
    more.click();
    await el.updateComplete;
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.context-menu [role="menuitem"]'));
    expect(buttons.length).toBe(archived ? 4 : 3);
    expect(root.activeElement).toBe(buttons[0]);
    const outerKey = vi.fn();
    container.addEventListener("keydown", outerKey);
    const press = (target: Element, navKey: string, extra: KeyboardEventInit = {}) => {
      const ev = new KeyboardEvent("keydown", { key: navKey, bubbles: true, composed: true, cancelable: true, ...extra });
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    for (const [nav, i] of [["ArrowDown", 1], ["ArrowUp", 0], ["ArrowUp", buttons.length - 1], ["ArrowDown", 0]] as const) {
      const handled = press(root.activeElement!, nav);
      expect(root.activeElement).toBe(buttons[i]);
      expect(handled).toBe(true);
    }
    expect(outerKey).not.toHaveBeenCalled();
    for (const [nav, extra] of [
      ["Tab", {}], ["ArrowDown", { isComposing: true }], ["ArrowUp", { keyCode: 229 }],
      ["ArrowDown", { ctrlKey: true }], ["ArrowUp", { altKey: true }],
    ] as const) {
      expect(press(root.activeElement!, nav, extra)).toBe(false);
      expect(root.activeElement).toBe(buttons[0]);
    }
    expect(outerKey).toHaveBeenCalledTimes(5);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".context-menu-item.armed")).toBeNull();
    expect(root.querySelector(".rename-input")).toBeNull();
    expect(actions).not.toHaveBeenCalled();
    press(root.activeElement!, "Escape");
    await el.updateComplete;
    expect(root.activeElement).toBe(more);
    expect(root.querySelector(".context-menu")).toBeNull();
  });

  it("does not claim navigation from a pending menu with no enabled actions", async () => {
    const { el } = await mountSidebarPanel({ pendingSessionKeys: new Set([ROW_B.key]) });
    const root = el.shadowRoot!;
    const more = moreButton(el, ROW_B.key)!;
    more.focus();
    more.click();
    await el.updateComplete;
    const menu = root.querySelector<HTMLElement>(".context-menu")!;
    expect(menu.querySelectorAll("button:enabled")).toHaveLength(0);
    const key = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true, bubbles: true });
    menu.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    expect(root.activeElement).toBe(more);
  });

  it("opens the same four-item menu as right-click, and a second click closes it", async () => {
    const { el } = await mountSidebarPanel();
    const more = moreButton(el, ROW_B.key)!;

    more.click();
    await el.updateComplete;
    const items = Array.from(el.shadowRoot!.querySelectorAll(".context-menu-item")).map((node) =>
      node.textContent?.trim(),
    );
    expect(items).toEqual(["置顶", "归档", "重命名"]);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.closest(".row")!.classList.contains("menu-open")).toBe(true);

    more.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape closes a menu opened from the … button and returns focus to it", async () => {
    const { el } = await mountSidebarPanel();
    const more = moreButton(el, ROW_B.key)!;

    more.click();
    await el.updateComplete;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(more);
  });

  it("delete confirms inside the menu: the first click arms it and keeps the menu open", async () => {
    const { el } = await mountSidebarPanel();
    await expandArchived(el);
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_DELETE_EVENT, handler);

    (await actionButton(el, ROW_C.key, "删除"))!.click();
    await el.updateComplete;
    expect(handler).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".context-menu")).not.toBeNull();

    (await actionButton(el, ROW_C.key, "确认删除"))!.click();
    await el.updateComplete;
    expect(handler).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector(".context-menu")).toBeNull();
  });
});

describe("metre-sidebar-panel inline error", () => {
  it("renders an inline error message under the row named in lastErrorByKey", async () => {
    const { el } = await mountSidebarPanel({
      lastErrorByKey: new Map([[ROW_B.key, "操作失败，请检查网络"]]),
    });

    const row = rowButton(el, ROW_B.key)!.closest("li")!;
    expect(row.querySelector(".row-error")!.textContent).toBe("操作失败，请检查网络");
  });

  it("renders no error element for a row with no entry in lastErrorByKey", async () => {
    const { el } = await mountSidebarPanel();

    const row = rowButton(el, ROW_B.key)!.closest("li")!;
    expect(row.querySelector(".row-error")).toBeNull();
  });
});

describe("metre-sidebar-panel keyboard navigation", () => {
  it("roves tabindex to the first visible row by default", async () => {
    const { el } = await mountSidebarPanel();

    expect(rowButton(el, ROW_A.key)!.tabIndex).toBe(0);
    expect(rowButton(el, ROW_B.key)!.tabIndex).toBe(-1);
  });

  it.each([
    ["archive-disclosure", "Enter"],
    ["archive-disclosure", " "],
    ["row-actions", "Enter"],
    ["row-actions", " "],
  ] as const)("leaves %j %j to the focused native button", async (control, key) => {
    const { el } = await mountSidebarPanel({ selectedKey: ROW_A.key });
    const selected = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, selected);
    // A row's actions are exposed when that row has focus, even without hover.
    rowButton(el, control === "row-actions" ? ROW_B.key : ROW_A.key)!.focus();
    await el.updateComplete;
    const button = control === "archive-disclosure"
      ? el.shadowRoot!.querySelector<HTMLButtonElement>("button.group-header")!
      : moreButton(el, ROW_B.key)!;
    button.focus();
    expect(el.shadowRoot!.activeElement).toBe(button);
    const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
    button.dispatchEvent(event);
    expect({
      prevented: event.defaultPrevented,
      selectedKeys: selected.mock.calls.map(([e]) => (e as CustomEvent<SidebarSessionEventDetail>).detail.key),
    }).toEqual({ prevented: false, selectedKeys: [] });
    // jsdom does not synthesize keyboard activation of a native button. Check
    // its click separately; the test never invokes an action inside the menu.
    button.click();
    await el.updateComplete;
    expect(button.getAttribute("aria-expanded")).toBe("true");
    if (control === "archive-disclosure") {
      expect(rowButton(el, ROW_C.key)).not.toBeNull();
    } else {
      expect(el.shadowRoot!.querySelector('[role="menu"]')).not.toBeNull();
    }
    expect(selected).not.toHaveBeenCalled();
  });

  it("keeps actual row ArrowDown navigation and Enter activation", async () => {
    const { el } = await mountSidebarPanel({ selectedKey: ROW_A.key });
    const selected = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, selected);
    const first = rowButton(el, ROW_A.key)!;
    first.focus();
    await el.updateComplete;
    dispatchKeydown(first, "ArrowDown");
    await el.updateComplete;
    const second = rowButton(el, ROW_B.key)!;
    expect(el.shadowRoot!.activeElement).toBe(second);
    expect(selected).not.toHaveBeenCalled();
    dispatchKeydown(second, "Enter");
    expect(selected).toHaveBeenCalledTimes(1);
    expect((selected.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>).detail.key).toBe(ROW_B.key);
  });

  it("ArrowDown moves the roving tabindex to the next visible row", async () => {
    const { el } = await mountSidebarPanel();

    dispatchKeydown(listEl(el), "ArrowDown");
    await el.updateComplete;

    expect(rowButton(el, ROW_A.key)!.tabIndex).toBe(-1);
    expect(rowButton(el, ROW_B.key)!.tabIndex).toBe(0);
  });

  it("ArrowUp from the first row wraps to the last visible row", async () => {
    const { el } = await mountSidebarPanel();

    dispatchKeydown(listEl(el), "ArrowUp");
    await el.updateComplete;

    expect(rowButton(el, ROW_E.key)!.tabIndex).toBe(0);
  });

  it("Home jumps the roving tabindex to the first visible row", async () => {
    const { el } = await mountSidebarPanel();
    dispatchKeydown(listEl(el), "ArrowDown");
    await el.updateComplete;

    dispatchKeydown(listEl(el), "Home");
    await el.updateComplete;

    expect(rowButton(el, ROW_A.key)!.tabIndex).toBe(0);
  });

  it("End jumps the roving tabindex to the last visible row", async () => {
    const { el } = await mountSidebarPanel();

    dispatchKeydown(listEl(el), "End");
    await el.updateComplete;

    expect(rowButton(el, ROW_E.key)!.tabIndex).toBe(0);
  });

  it("ArrowDown alone does not dispatch a select event", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, handler);

    dispatchKeydown(listEl(el), "ArrowDown");
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    { key: "Enter", isComposing: true },
    { key: "ArrowDown", keyCode: 229 },
    { key: "Enter", claimed: true },
    { key: "End", claimed: true },
  ])("leaves IME and claimed list keys alone (%o)", async (mode) => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, handler);
    const row = rowButton(el, ROW_A.key)!;
    row.focus();
    const event = new KeyboardEvent("keydown", { ...mode, bubbles: true, cancelable: true });
    const claimed = "claimed" in mode;
    if (claimed) {
      event.preventDefault();
    }
    row.dispatchEvent(event);
    await el.updateComplete;
    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(claimed);
    expect(el.shadowRoot!.activeElement).toBe(row);
    expect(row.tabIndex).toBe(0);
  });

  it("Enter selects the currently roved row", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, handler);
    dispatchKeydown(listEl(el), "ArrowDown");
    await el.updateComplete;

    dispatchKeydown(listEl(el), "Enter");
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_B.key);
  });

  it("a key press with no visible rows does not throw", async () => {
    const { el } = await mountSidebarPanel({ roots: [] });

    expect(() => dispatchKeydown(listEl(el), "ArrowDown")).not.toThrow();
  });
});

describe("metre-sidebar-panel event contract", () => {
  it("dispatches a bubbling, composed metre-sidebar-new event on the new-conversation button", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_NEW_EVENT, handler);

    el.shadowRoot!.querySelector<HTMLButtonElement>(".new-button")!.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<void>;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("dispatches metre-sidebar-select with the clicked session's key", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_SELECT_EVENT, handler);

    rowButton(el, ROW_B.key)!.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_B.key);
  });

  it("dispatches metre-sidebar-toggle-pin with the row's key from the pin action", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_TOGGLE_PIN_EVENT, handler);

    const pinButton = (await actionButton(el, ROW_B.key, "置顶"))!;
    pinButton.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_B.key);
  });

  it("labels the pin action as unpin for an already-pinned session", async () => {
    const { el } = await mountSidebarPanel();

    const pinButton = (await actionButton(el, ROW_A.key, "取消置顶"));
    expect(pinButton).not.toBeNull();
  });

  it("dispatches metre-sidebar-toggle-archive with the row's key from the archive action", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_TOGGLE_ARCHIVE_EVENT, handler);

    const archiveButton = (await actionButton(el, ROW_D.key, "归档"))!;
    archiveButton.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_D.key);
  });

  it("keeps only the visible sidebar collapse control in sequential keyboard navigation", async () => {
    const { el } = await mountSidebarPanel();
    const header = el.shadowRoot!.querySelector<HTMLButtonElement>(
      '.top-icons button[aria-label="收起侧栏"]',
    )!;
    const footer = el.shadowRoot!.querySelector<HTMLButtonElement>(
      '.collapse-button[aria-label="收起侧栏"]',
    )!;
    const onClose = vi.fn();
    el.addEventListener(SIDEBAR_CLOSE_EVENT, onClose);

    expect(header.tabIndex).toBe(0);
    expect(footer.tabIndex).toBe(-1);

    header.click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("dispatches a bubbling, composed metre-sidebar-close event from the collapse button", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_CLOSE_EVENT, handler);

    el.shadowRoot!.querySelector<HTMLButtonElement>(".collapse-button")!.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<void>;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

describe("metre-sidebar-panel footer slot", () => {
  it("exposes a named footer slot for mounting external content", async () => {
    const { el } = await mountSidebarPanel();

    expect(el.shadowRoot!.querySelector('slot[name="footer"]')).not.toBeNull();
  });
});

describe("metre-sidebar-panel brand hygiene", () => {
  it("never emits !important in its stylesheet", () => {
    const ctor = customElements.get("metre-sidebar-panel") as unknown as { styles: unknown };
    expect(String(ctor.styles)).not.toContain("!important");
  });

  it("keeps row actions collapsed until the row is hovered or holds focus", () => {
    const ctor = customElements.get("metre-sidebar-panel") as unknown as { styles: unknown };
    const css = String(ctor.styles).replace(/\s+/g, " ");
    expect(css).toMatch(/\.row-actions \{[^}]*display: none;/);
    expect(css).toMatch(/\.row:hover \.row-actions, \.row:focus-within \.row-actions \{ display: inline-flex; \}/);
  });

  it("keeps the row time visible while the … button shows", () => {
    const ctor = customElements.get("metre-sidebar-panel") as unknown as { styles: unknown };
    const css = String(ctor.styles).replace(/\s+/g, " ");
    expect(css).not.toMatch(/\.row:(hover|focus-within) \.time/);
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountSidebarPanel();

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});

describe("sidebar row menu and focused IME filter", () => {
  const contextMenu = (el: MetreSidebarPanel) => el.shadowRoot!.querySelector(".context-menu");

  async function openRowMenuAndSearch(el: MetreSidebarPanel) {
    const more = moreButton(el, ROW_B.key)!;
    more.focus();
    more.click();
    await el.updateComplete;
    expect(contextMenu(el)).not.toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("true");

    const search = el.shadowRoot!.querySelector<HTMLButtonElement>(
      '.top-icons-group button[aria-label="搜索"]',
    )!;
    search.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    search.click();
    await el.updateComplete;

    const input = filterInput(el);
    expect(el.shadowRoot!.activeElement).toBe(input);
    input.value = "会话 B";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(contextMenu(el)).not.toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(el.shadowRoot!.activeElement).toBe(input);
    return { input, more };
  }

  it.each([
    { label: "active composition", isComposing: true, keyCode: 27 },
    { label: "IME fallback 229", isComposing: false, keyCode: 229 },
  ])("keeps the open row menu from stealing filter focus during $label Escape", async (mode) => {
    const { container, el } = await mountSidebarPanel();
    const { input, more } = await openRowMenuAndSearch(el);
    const seen = vi.fn();
    container.addEventListener("keydown", seen);
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      isComposing: mode.isComposing,
      keyCode: mode.keyCode,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    expect(escape.isComposing || escape.keyCode === 229).toBe(true);
    input.dispatchEvent(escape);
    await el.updateComplete;
    expect(seen).toHaveBeenCalledExactlyOnceWith(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(input.value).toBe("会话 B");
    expect({
      inputFocused: el.shadowRoot!.activeElement === input,
      returnedToRow: el.shadowRoot!.activeElement === more,
      menuVisible: Boolean(contextMenu(el)),
      expanded: more.getAttribute("aria-expanded"),
    }).toStrictEqual({ inputFocused: true, returnedToRow: false, menuVisible: true, expanded: "true" });
  });

  it("ordinary Escape from the row menu closes only that menu and returns focus", async () => {
    const { el } = await mountSidebarPanel();
    const { input, more } = await openRowMenuAndSearch(el);
    const item = contextMenu(el)!.querySelector<HTMLButtonElement>(".context-menu-item:not(:disabled)")!;
    item.focus();
    expect(el.shadowRoot!.activeElement).toBe(item);
    dispatchKeydown(item, "Escape");
    await el.updateComplete;
    expect(contextMenu(el)).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(more);
    expect(input.value).toBe("会话 B");
  });
});

describe("sidebar rename during IME composition", () => {
  it.each([
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: false, keyCode: 229 },
  ])("leaves $key (keyCode $keyCode) to the IME", async (init) => {
    const { el } = await mountSidebarPanel();
    const rename = vi.fn();
    el.addEventListener(SIDEBAR_RENAME_EVENT, rename);
    (await actionButton(el, ROW_B.key, "重命名"))!.click();
    await el.updateComplete;
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(".rename-input")!;
    input.value = "未选词";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, composed: true, cancelable: true });
    input.dispatchEvent(event);
    await el.updateComplete;
    expect(event.defaultPrevented).toBe(false);
    expect(rename).not.toHaveBeenCalled();
    expect(el.shadowRoot!.activeElement).toBe(input);
    expect(input.value).toBe("未选词");
    dispatchKeydown(input, "Enter");
    await el.updateComplete;
    expect(rename).toHaveBeenCalledTimes(1);
  });
});

describe("literal session keys in sidebar focus", () => {
  const row = { ...ROW_B, key: "agent:b:folder\\notes" };

  async function mountRows() {
    const { el } = await mountSidebarPanel({ roots: buildSessionTree([ROW_A, row]), selectedKey: ROW_A.key });
    const root = el.shadowRoot!;
    const more = root.querySelectorAll<HTMLButtonElement>(".more-btn")[1]!;
    return { el, root, more };
  }

  it("moves to the exact next key", async () => {
    const { el, root } = await mountRows();
    dispatchKeydown(listEl(el), "ArrowDown");
    await el.updateComplete;
    expect(root.activeElement).toBe(root.querySelectorAll(".row-main")[1]);
  });

  it("focuses the rename field", async () => {
    const { el, root, more } = await mountRows();
    more.click();
    await el.updateComplete;
    const actions = root.querySelectorAll<HTMLButtonElement>(".context-menu-item");
    [...actions].find((button) => button.textContent?.trim() === "重命名")!.click();
    await el.updateComplete;
    const input = root.querySelector(".rename-input");
    expect(input).not.toBeNull();
    expect(root.activeElement).toBe(input);
  });

  it("returns to the matching menu opener on Escape", async () => {
    const { el, root, more } = await mountRows();
    more.click();
    await el.updateComplete;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;
    expect(root.activeElement).toBe(more);
  });
});

it("requires a separate gesture to confirm archived deletion after Enter", async () => {
  const { el } = await mountSidebarPanel();
  await expandArchived(el);
  const deleted = vi.fn();
  el.addEventListener(SIDEBAR_DELETE_EVENT, deleted);
  const button = (await actionButton(el, ROW_C.key, "删除"))!;
  button.focus();
  button.click();
  await el.updateComplete;
  expect(button.textContent?.trim()).toBe("确认删除");
  // jsdom does not generate the default native click from Enter.
  const press = (repeat: boolean) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
    if (button.dispatchEvent(event)) {
      button.click();
    }
  };
  press(true);
  expect(deleted).not.toHaveBeenCalled();
  press(false);
  expect(deleted).toHaveBeenCalledOnce();
});
