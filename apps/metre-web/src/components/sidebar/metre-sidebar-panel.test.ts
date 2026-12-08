/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-sidebar-panel.ts";
import {
  SIDEBAR_CLOSE_EVENT,
  SIDEBAR_DELETE_EVENT,
  SIDEBAR_NEW_EVENT,
  SIDEBAR_RENAME_EVENT,
  SIDEBAR_SELECT_EVENT,
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
  type MetreSidebarPanel,
  type SidebarRenameEventDetail,
  type SidebarSessionEventDetail,
} from "./metre-sidebar-panel.ts";
import type { SidebarSessionMeta } from "./pin-archive.ts";
import { buildSessionTree, type SessionTreeNode } from "../../state/session-tree-store.ts";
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

function dispatchKeydown(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-sidebar-panel grouping and badges", () => {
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

  it("Escape in the filter input blurs it without throwing or clearing the keyword", async () => {
    const { el } = await mountSidebarPanel();
    filterInput(el).value = "会话";
    filterInput(el).dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    filterInput(el).focus();

    expect(() => dispatchKeydown(filterInput(el), "Escape")).not.toThrow();
    await el.updateComplete;

    expect(filterInput(el).value).toBe("会话");
  });
});

describe("metre-sidebar-panel keyboard navigation", () => {
  it("roves tabindex to the first visible row by default", async () => {
    const { el } = await mountSidebarPanel();

    expect(rowButton(el, ROW_A.key)!.tabIndex).toBe(0);
    expect(rowButton(el, ROW_B.key)!.tabIndex).toBe(-1);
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

    const pinButton = rowButton(el, ROW_B.key)!.parentElement!.querySelector<HTMLButtonElement>(
      '.action-btn[aria-label="置顶"]',
    )!;
    pinButton.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_B.key);
  });

  it("labels the pin action as unpin for an already-pinned session", async () => {
    const { el } = await mountSidebarPanel();

    const pinButton = rowButton(el, ROW_A.key)!.parentElement!.querySelector<HTMLButtonElement>(
      '.action-btn[aria-label="取消置顶"]',
    );
    expect(pinButton).not.toBeNull();
  });

  it("dispatches metre-sidebar-toggle-archive with the row's key from the archive action", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    el.addEventListener(SIDEBAR_TOGGLE_ARCHIVE_EVENT, handler);

    const archiveButton = rowButton(el, ROW_D.key)!.parentElement!.querySelector<HTMLButtonElement>(
      '.action-btn[aria-label="归档"]',
    )!;
    archiveButton.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_D.key);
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

function actionButton(el: MetreSidebarPanel, key: string, label: string): HTMLButtonElement {
  const row = rowButton(el, key)!.closest(".row")!;
  return Array.from(row.querySelectorAll<HTMLButtonElement>(".action-btn")).find(
    (b) => b.getAttribute("aria-label") === label,
  )!;
}

async function startRename(el: MetreSidebarPanel, key: string): Promise<HTMLInputElement> {
  actionButton(el, key, "重命名").click();
  await el.updateComplete;
  return el.shadowRoot!.querySelector(".rename-input") as HTMLInputElement;
}

describe("metre-sidebar-panel rename / delete", () => {
  it("Enter in the inline input emits a rename event with the trimmed label", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    const input = await startRename(el, ROW_D.key);
    expect(input.value).toBe(ROW_D.label);
    input.value = "  新名字  ";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarRenameEventDetail>;
    expect(event.detail).toEqual({ key: ROW_D.key, label: "新名字" });
    expect(el.shadowRoot!.querySelector(".rename-input")).toBeNull();
  });

  it("Escape cancels the rename without emitting", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    const input = await startRename(el, ROW_D.key);
    input.value = "不会提交";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".rename-input")).toBeNull();
  });

  it("an empty or unchanged label does not emit a rename event", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_RENAME_EVENT, handler);

    let input = await startRename(el, ROW_D.key);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;
    input = await startRename(el, ROW_D.key);
    input.value = "   ";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
  });

  it("delete opens an in-app confirm dialog and emits nothing until confirmed", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_DELETE_EVENT, handler);

    actionButton(el, ROW_D.key, "删除").click();
    await el.updateComplete;
    const dialog = el.shadowRoot!.querySelector(".confirm-dialog");
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("role")).toBe("alertdialog");
    expect(handler).not.toHaveBeenCalled();

    el.shadowRoot!.querySelector<HTMLButtonElement>('[data-role="confirm"]')!.click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<SidebarSessionEventDetail>;
    expect(event.detail.key).toBe(ROW_D.key);
    expect(el.shadowRoot!.querySelector(".confirm-dialog")).toBeNull();
  });

  it("cancelling the delete dialog emits nothing and closes it", async () => {
    const { el } = await mountSidebarPanel();
    const handler = vi.fn();
    document.body.addEventListener(SIDEBAR_DELETE_EVENT, handler);

    actionButton(el, ROW_D.key, "删除").click();
    await el.updateComplete;
    el.shadowRoot!.querySelector<HTMLButtonElement>('[data-role="cancel"]')!.click();
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".confirm-dialog")).toBeNull();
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

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountSidebarPanel();

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});
