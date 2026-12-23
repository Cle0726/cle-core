/* @vitest-environment jsdom */
import { html, render } from "lit";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkbenchTab } from "./workbench-tabs-store.ts";
import { MetreWorkbenchPane } from "./metre-workbench-pane.ts";

function makeTab(overrides: Partial<WorkbenchTab> = {}): WorkbenchTab {
  return {
    id: "t1",
    kind: "file",
    label: "app.ts",
    path: "src/app.ts",
    dirty: false,
    lastActivatedAt: 0,
    ...overrides,
  };
}

async function mountPane(
  tabs: readonly WorkbenchTab[],
  activeTabId: string | null,
): Promise<{ container: HTMLDivElement; el: MetreWorkbenchPane }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-workbench-pane .tabs=${tabs} active-tab-id=${activeTabId ?? ""}>
      <div class="pane-content">content</div>
    </metre-workbench-pane>`,
    container,
  );
  const el = container.querySelector("metre-workbench-pane") as MetreWorkbenchPane;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("metre-workbench-pane", () => {
  it("exposes the data-testid=metre-board / class=metre-board root required by the PR-5 shots suite", async () => {
    const { el } = await mountPane([], null);
    const board = el.shadowRoot!.querySelector('[data-testid="metre-board"]');
    expect(board).not.toBeNull();
    expect(board!.classList.contains("metre-board")).toBe(true);
  });

  it("renders the empty-state panel and no tab bar when there are no tabs", async () => {
    const { el } = await mountPane([], null);
    expect(el.shadowRoot!.querySelector(".tab-bar")).toBeNull();
    expect(el.shadowRoot!.querySelector(".empty-state")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".content")).toBeNull();
  });

  it("renders a tab per open tab plus a back-to-chat control, and the content slot", async () => {
    const tabs = [makeTab({ id: "t1", label: "app.ts" }), makeTab({ id: "t2", label: "term", kind: "terminal" })];
    const { el } = await mountPane(tabs, "t1");
    const tabEls = el.shadowRoot!.querySelectorAll(".tab");
    expect(tabEls).toHaveLength(2);
    expect(el.shadowRoot!.querySelector(".back-to-chat")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".content")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".empty-state")).toBeNull();
  });

  it("marks the active tab aria-selected=true and others false", async () => {
    const tabs = [makeTab({ id: "t1" }), makeTab({ id: "t2", label: "other.ts", path: "src/other.ts" })];
    const { el } = await mountPane(tabs, "t2");
    const tabEls = el.shadowRoot!.querySelectorAll(".tab");
    expect(tabEls[0]!.getAttribute("aria-selected")).toBe("false");
    expect(tabEls[1]!.getAttribute("aria-selected")).toBe("true");
  });

  it("associates only the selected tab with the visible, named content panel", async () => {
    const tabs = [makeTab(), makeTab({ id: "t2", label: "other.ts", path: "src/other.ts" })];
    const { el } = await mountPane(tabs, "t1");
    const root = el.shadowRoot!;
    const content = root.querySelector(".content")!;
    const slot = content.querySelector("slot")!;
    const visible = el.querySelector(".pane-content")!;
    for (const tab of tabs) {
      el.activeTabId = tab.id;
      visible.textContent = `Contents of ${tab.label}`;
      await el.updateComplete;
      const selected = root.querySelector('[role="tab"][aria-selected="true"]')!;
      const panel = root.querySelector('[role="tabpanel"]');
      expect(panel).toBe(content);
      expect(root.getElementById(selected.getAttribute("aria-controls") ?? "")).toBe(content);
      expect(root.querySelectorAll('[role="tab"][aria-controls]')).toHaveLength(1);
      const label = root.getElementById(content.getAttribute("aria-labelledby") ?? "");
      expect(label).toBe(selected.querySelector(".tab-label"));
      expect(label?.textContent).toBe(tab.label);
      expect(slot.assignedElements()).toContain(visible);
    }
    el.activeTabId = "unknown";
    await el.updateComplete;
    expect(root.querySelector('[role="tabpanel"], [aria-controls], [aria-labelledby]')).toBeNull();
    expect(root.querySelector(".content")).toBe(content);
    el.tabs = [];
    await el.updateComplete;
    expect(root.querySelector('[role="tabpanel"], [aria-controls], .content')).toBeNull();
    expect(root.querySelector(".empty-state")).not.toBeNull();
  });

  it("shows a dirty dot only for dirty tabs", async () => {
    const tabs = [makeTab({ id: "t1", dirty: true }), makeTab({ id: "t2", label: "clean.ts", path: "src/clean.ts" })];
    const { el } = await mountPane(tabs, "t1");
    const tabEls = el.shadowRoot!.querySelectorAll(".tab");
    expect(tabEls[0]!.querySelector(".dirty-dot")).not.toBeNull();
    expect(tabEls[1]!.querySelector(".dirty-dot")).toBeNull();
  });

  it("dispatches workbench-tab-select with the clicked tab's id, bubbling and composed", async () => {
    const tabs = [makeTab({ id: "t1" }), makeTab({ id: "t2", label: "other.ts", path: "src/other.ts" })];
    const { el } = await mountPane(tabs, "t1");
    const handler = vi.fn();
    el.addEventListener("workbench-tab-select", handler);
    const secondTab = el.shadowRoot!.querySelectorAll(".tab")[1] as HTMLElement;
    secondTab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ tabId: string }>;
    expect(event.detail.tabId).toBe("t2");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("dispatches workbench-tab-close from the per-tab close button without also firing tab-select", async () => {
    const tabs = [makeTab({ id: "t1" })];
    const { el } = await mountPane(tabs, "t1");
    const selectHandler = vi.fn();
    const closeHandler = vi.fn();
    el.addEventListener("workbench-tab-select", selectHandler);
    el.addEventListener("workbench-tab-close", closeHandler);
    const closeButton = el.shadowRoot!.querySelector(".tab-close") as HTMLElement;
    closeButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(closeHandler).toHaveBeenCalledTimes(1);
    const event = closeHandler.mock.calls[0]![0] as CustomEvent<{ tabId: string }>;
    expect(event.detail.tabId).toBe("t1");
    expect(selectHandler).not.toHaveBeenCalled();
  });

  it("dispatches workbench-close from the back-to-chat button", async () => {
    const tabs = [makeTab({ id: "t1" })];
    const { el } = await mountPane(tabs, "t1");
    const handler = vi.fn();
    el.addEventListener("workbench-close", handler);
    const backButton = el.shadowRoot!.querySelector(".back-to-chat") as HTMLElement;
    backButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each(["restore", "move-then-blur", "sibling-move-then-blur", "pointer-keeps-focus"] as const)(
    "closes the real narrow Workbench drawer from its empty state: %s",
    async (focusCase) => {
      await import("../metre-app.js");
      vi.stubGlobal("innerWidth", 390);
      const matchMedia = vi.fn((query: string) =>
        Object.assign(new EventTarget(), { matches: query === "(max-width: 919px)" }),
      );
      vi.stubGlobal("matchMedia", matchMedia);
      const app = document.createElement("metre-app");
      app.model = { connection: "connected", selectedKey: null, sessions: [] };
      document.body.append(app);
      const draft = "keep draft";
      app.setComposerDraft(draft);
      await app.updateComplete;

      const layout = app.shadowRoot!.querySelector("metre-live-layout")!;
      const topbar = app.shadowRoot!.querySelector("metre-topbar")!;
      const composer = app.shadowRoot!.querySelector("metre-composer-bar")!;
      await Promise.all([layout.updateComplete, topbar.updateComplete, composer.updateComplete]);
      const input = composer.shadowRoot!.querySelector("textarea")!;
      const openButton = [...topbar.shadowRoot!.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "工作台",
      )!;
      openButton.focus();
      openButton.click();
      await app.updateComplete;
      await layout.updateComplete;

      const pane = app.shadowRoot!.querySelector("metre-workbench-pane")!;
      await pane.updateComplete;
      expect(matchMedia).toHaveBeenCalledWith("(max-width: 919px)");
      expect(layout.splitMode).toBe("overlay");
      expect(layout.workbenchOpen).toBe(true);
      expect(deepActiveElement(document) === openButton).toBe(true);
      expect(layout.shadowRoot!.querySelector(".workbench-grip")).toBeNull();
      expect(pane.shadowRoot!.querySelector(".empty-state")).not.toBeNull();
      const back = pane.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="返回对话"]')!;
      expect(back).not.toBeNull();
      const other = document.createElement("button");
      document.body.append(other);
      if (focusCase === "pointer-keeps-focus") {
        // Model a pointer activation that does not move button focus.
        other.focus();
      } else {
        back.focus();
        expect(deepActiveElement(document) === back).toBe(true);
      }
      const siblingPulses: string[] = [];
      const captureSibling = new AbortController();
      if (focusCase === "sibling-move-then-blur") {
        const captureOptions = { capture: true, signal: captureSibling.signal };
        for (const [boundary, label] of [[app.shadowRoot!, "app-root"], [document, "document"]] as const) {
          boundary.addEventListener(
            "focusin",
            (event) => {
              if (event.composedPath()[0] === input) {
                siblingPulses.push(label);
              }
            },
            captureOptions,
          );
        }
        app.addEventListener(
          "workbench-close",
          () => {
            input.focus();
            expect(deepActiveElement(document) === input).toBe(true);
            input.blur();
            expect(deepActiveElement(document) === document.body).toBe(true);
          },
          { once: true },
        );
      }
      if (focusCase === "move-then-blur") {
        app.addEventListener(
          "workbench-close",
          () => {
            other.focus();
            other.blur();
          },
          { once: true },
        );
      }
      try {
        back.click();
      } finally {
        captureSibling.abort();
      }
      if (focusCase === "sibling-move-then-blur") {
        expect(siblingPulses).toEqual(["app-root"]);
      }
      await app.updateComplete;
      await layout.updateComplete;

      expect(layout.workbenchOpen).toBe(false);
      expect(app.shadowRoot!.querySelector("metre-workbench-pane")).toBeNull();
      expect(openButton.getAttribute("aria-pressed")).toBe("false");
      expect(composer.shadowRoot!.querySelector("textarea") === input).toBe(true);
      expect(input.value).toBe(draft);
      const focused = deepActiveElement(document);
      if (focusCase === "restore") {
        expect(focused === openButton).toBe(true);
        openButton.click();
        await app.updateComplete;
        await layout.updateComplete;
        expect(layout.workbenchOpen).toBe(true);
        openButton.click();
        await app.updateComplete;
        await layout.updateComplete;
        expect(layout.workbenchOpen).toBe(false);
        expect(deepActiveElement(document) === openButton).toBe(true);
      } else if (focusCase === "move-then-blur" || focusCase === "sibling-move-then-blur") {
        expect(focused === null || focused === document.body || focused === document.documentElement).toBe(true);
      } else {
        expect(focused === other).toBe(true);
      }
    },
  );

  it("never writes host state itself -- changing tabs/activeTabId only happens via property updates", async () => {
    const tabs = [makeTab({ id: "t1" })];
    const { el } = await mountPane(tabs, "t1");
    const handler = vi.fn();
    el.addEventListener("workbench-tab-select", handler);
    const firstTab = el.shadowRoot!.querySelectorAll(".tab")[0] as HTMLElement;
    firstTab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Clicking does not mutate the element's own tabs/activeTabId properties;
    // the host is expected to react to the event and pass new properties down.
    expect(el.activeTabId).toBe("t1");
    expect(el.tabs).toBe(tabs);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keeps the focused close button on its file when an earlier tab disappears", async () => {
    const tabs = ["a", "b", "c"].map((id) => makeTab({ id, label: `${id}.ts`, path: `${id}.ts` }));
    const { el } = await mountPane(tabs, "c");
    const root = el.shadowRoot!;
    const close = root.querySelector<HTMLButtonElement>('button[aria-label="关闭b.ts"]')!;
    const closed = vi.fn();
    const selected = vi.fn();
    el.addEventListener("workbench-tab-close", closed);
    el.addEventListener("workbench-tab-select", selected);
    close.focus();

    el.tabs = tabs.slice(1);
    await el.updateComplete;

    expect(root.activeElement?.getAttribute("aria-label")).toBe("关闭b.ts");
    expect(root.activeElement).toBe(close);
    close.click();
    expect(closed).toHaveBeenCalledTimes(1);
    expect((closed.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tabId: "b" });
    expect(selected).not.toHaveBeenCalled();
    expect(root.querySelector('[role="tab"][aria-selected="true"] .tab-label')?.textContent).toBe("c.ts");
  });

  it.each(["Enter", " ", "ArrowLeft", "ArrowRight"])(
    "leaves %j on an inactive tab's native close button to that button",
    async (key) => {
      const tabs = [makeTab(), makeTab({ id: "other", label: "other.ts", path: "other.ts" })];
      const { el } = await mountPane(tabs, "t1");
      const close = el.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="关闭other.ts"]')!;
      const selected = vi.fn();
      const closed = vi.fn();
      el.addEventListener("workbench-tab-select", selected);
      el.addEventListener("workbench-tab-close", closed);
      close.focus();
      const keydown = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true });
      close.dispatchEvent(keydown);
      expect(selected).not.toHaveBeenCalled();
      expect(keydown.defaultPrevented).toBe(false);
      expect(el.shadowRoot!.activeElement).toBe(close);
      expect(closed).not.toHaveBeenCalled();
      // jsdom does not synthesize a trusted button click from dispatched key events.
      // Verify separately that the native button's activation path closes only its tab.
      close.click();
      expect(closed).toHaveBeenCalledTimes(1);
      expect((closed.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tabId: "other" });
      expect(selected).not.toHaveBeenCalled();
    },
  );

  it.each(["Enter", " "])("still selects an inactive tab when the tab itself handles %j", async (key) => {
    const { el } = await mountPane(
      [makeTab(), makeTab({ id: "other", label: "other.ts", path: "other.ts" })],
      "t1",
    );
    const tab = el.shadowRoot!.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')!;
    const selected = vi.fn();
    el.addEventListener("workbench-tab-select", selected);
    tab.focus();
    const keydown = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    tab.dispatchEvent(keydown);
    expect(keydown.defaultPrevented).toBe(true);
    expect(selected).toHaveBeenCalledTimes(1);
    expect((selected.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tabId: "other" });
  });

  it("moves focus with ArrowRight/ArrowLeft across tabs, wrapping at the ends", async () => {
    const tabs = [makeTab({ id: "t1" }), makeTab({ id: "t2", label: "other.ts", path: "src/other.ts" })];
    const { el } = await mountPane(tabs, "t1");
    const tabEls = el.shadowRoot!.querySelectorAll<HTMLElement>(".tab");
    tabEls[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(el.shadowRoot!.activeElement).toBe(tabEls[1]);
    tabEls[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(el.shadowRoot!.activeElement).toBe(tabEls[0]);
  });
});

it.each(["Enter", " "])("activates the rendered tab on %s while a reorder is pending", async (key) => {
  const first = makeTab();
  const second = makeTab({ id: "second", label: "second.ts" });
  const { el } = await mountPane([first, second], first.id);
  const tab = el.shadowRoot!.querySelectorAll<HTMLElement>(".tab")[1]!;
  const selected = vi.fn();
  el.addEventListener("workbench-tab-select", selected);
  tab.focus();
  el.tabs = [second, first];
  tab.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  expect(selected).toHaveBeenCalledOnce();
  expect((selected.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tabId: second.id });
});

it("ignores stale tab and close clicks after removal before the next render", async () => {
  const { el } = await mountPane([makeTab()], "t1");
  const tab = el.shadowRoot!.querySelector<HTMLElement>(".tab")!;
  const action = vi.fn();
  el.addEventListener("workbench-tab-select", action);
  el.addEventListener("workbench-tab-close", action);
  el.tabs = [];
  tab.querySelector<HTMLButtonElement>(".tab-close")!.click();
  tab.click();
  expect(action).not.toHaveBeenCalled();
});

it("returns focus to the selected tab, then to chat navigation when the last tab closes", async () => {
  const other = makeTab({ id: "other", label: "other.ts", path: "other.ts" });
  const { el } = await mountPane([makeTab(), other], "t1");
  const root = el.shadowRoot!;
  root.querySelector<HTMLButtonElement>(".tab-close")!.focus();
  el.tabs = [other];
  el.activeTabId = other.id;
  await el.updateComplete;
  expect(root.activeElement).toBe(root.querySelector(".tab"));
  el.tabs = [];
  el.activeTabId = null;
  await el.updateComplete;
  expect(root.activeElement).toBe(root.querySelector(".back-to-chat"));
});

it("does not take focus from outside the pane when a tab disappears", async () => {
  const { el } = await mountPane([makeTab()], "t1");
  const outside = document.createElement("button");
  document.body.append(outside);
  outside.focus();
  el.tabs = [];
  await el.updateComplete;
  expect(document.activeElement).toBe(outside);
});
