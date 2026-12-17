/* @vitest-environment jsdom */
// Component-level coverage for metre-topbar.ts: rendering + all button event
// dispatches + lock-state gating. topbar-state.test.ts already covers the
// pure view-model branches exhaustively, so this file focuses on wiring.

import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-topbar.ts";
import { ClassicSwitchEvent } from "../../state/classic-switch.ts";
import {
  MetreTopbar,
  TopbarLockEvent,
  TopbarNotificationsEvent,
  TopbarPaneSelectEvent,
  TopbarSettingsEvent,
  TopbarShortcutsHelpEvent,
  TopbarSidebarToggleEvent,
  TopbarThemeToggleEvent,
} from "./metre-topbar.ts";

async function mountTopbar(props: Partial<MetreTopbar> = {}): Promise<{
  container: HTMLDivElement;
  el: MetreTopbar;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-topbar
      .sessionLabel=${props.sessionLabel}
      .runningCount=${props.runningCount ?? 0}
      .activePaneMode=${props.activePaneMode ?? null}
      .locked=${props.locked ?? false}
      .theme=${props.theme ?? "light"}
      .sidebarExpanded=${props.sidebarExpanded ?? true}
      .unreadCount=${props.unreadCount ?? 0}
    ></metre-topbar>`,
    container,
  );
  const el = container.querySelector("metre-topbar") as MetreTopbar;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-topbar", () => {
  it("renders the hamburger button with the #834 contract: type=button, aria-expanded, aria-label", async () => {
    const { el } = await mountTopbar({ sidebarExpanded: true });
    const hamburger = el.shadowRoot!.querySelector(".topbar-nav-toggle") as HTMLButtonElement;
    expect(hamburger.getAttribute("type")).toBe("button");
    expect(hamburger.getAttribute("aria-expanded")).toBe("true");
    expect(hamburger.getAttribute("aria-label")).toBe("切换侧边栏");
  });

  it("reflects a collapsed sidebar via aria-expanded=false", async () => {
    const { el } = await mountTopbar({ sidebarExpanded: false });
    const hamburger = el.shadowRoot!.querySelector(".topbar-nav-toggle") as HTMLButtonElement;
    expect(hamburger.getAttribute("aria-expanded")).toBe("false");
  });

  it("dispatches TopbarSidebarToggleEvent when the hamburger is clicked", async () => {
    const { el } = await mountTopbar();
    let fired = 0;
    el.addEventListener(TopbarSidebarToggleEvent.type, () => {
      fired += 1;
    });
    (el.shadowRoot!.querySelector(".topbar-nav-toggle") as HTMLButtonElement).click();
    expect(fired).toBe(1);
  });

  it("shows the session title, falling back to 新会话 when empty", async () => {
    const { el: withLabel } = await mountTopbar({ sessionLabel: "修 bug" });
    expect(withLabel.shadowRoot!.querySelector(".title")!.textContent!.trim()).toBe("修 bug");

    const { el: withoutLabel } = await mountTopbar({ sessionLabel: undefined });
    expect(withoutLabel.shadowRoot!.querySelector(".title")!.textContent!.trim()).toBe("新会话");
  });

  it("hides the running pill when runningCount is 0", async () => {
    const { el } = await mountTopbar({ runningCount: 0 });
    expect(el.shadowRoot!.querySelector(".running-pill")).toBeNull();
  });

  it("shows a 在跑 N running pill and dispatches a score pane-select on click", async () => {
    const { el } = await mountTopbar({ runningCount: 2 });
    const pill = el.shadowRoot!.querySelector(".running-pill") as HTMLButtonElement;
    expect(pill.textContent!.trim()).toBe("在跑 2");

    let detail: { mode: string } | null = null;
    el.addEventListener(TopbarPaneSelectEvent.type, (event) => {
      detail = (event as TopbarPaneSelectEvent).detail;
    });
    pill.click();
    expect(detail).toStrictEqual({ mode: "score" });
  });

  it("renders the 总谱/差异/工作台 pane buttons and marks only the active one aria-pressed", async () => {
    const { el } = await mountTopbar({ activePaneMode: "diff" });
    const buttons = Array.from(el.shadowRoot!.querySelectorAll(".pane-button")) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent!.trim())).toStrictEqual(["总谱", "差异", "工作台"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toStrictEqual(["false", "true", "false"]);
  });

  it("dispatches TopbarPaneSelectEvent with the clicked mode", async () => {
    const { el } = await mountTopbar();
    const buttons = Array.from(el.shadowRoot!.querySelectorAll(".pane-button")) as HTMLButtonElement[];
    const detail: Array<{ mode: string }> = [];
    el.addEventListener(TopbarPaneSelectEvent.type, (event) => {
      detail.push((event as TopbarPaneSelectEvent).detail);
    });
    buttons[2]!.click();
    expect(detail).toStrictEqual([{ mode: "workbench" }]);
  });

  it("dispatches the notification, theme, lock, settings, classic and help events", async () => {
    const { el } = await mountTopbar();
    const seen: string[] = [];
    el.addEventListener(TopbarNotificationsEvent.type, () => seen.push("notifications"));
    el.addEventListener(TopbarThemeToggleEvent.type, () => seen.push("theme"));
    el.addEventListener(TopbarLockEvent.type, () => seen.push("lock"));
    el.addEventListener(TopbarSettingsEvent.type, () => seen.push("settings"));
    el.addEventListener(ClassicSwitchEvent.eventType, () => seen.push("classic"));
    el.addEventListener(TopbarShortcutsHelpEvent.type, () => seen.push("help"));

    const actionButtons = Array.from(el.shadowRoot!.querySelectorAll(".actions button")) as HTMLButtonElement[];
    expect(actionButtons).toHaveLength(6);
    for (const button of actionButtons) {
      button.click();
    }
    expect(seen).toStrictEqual(["notifications", "theme", "lock", "settings", "classic", "help"]);
  });

  it("keeps a named classic switch for compact layouts and sends one composed navigation request", async () => {
    const { el, container } = await mountTopbar();
    const seen: ClassicSwitchEvent[] = [];
    container.addEventListener(ClassicSwitchEvent.eventType, (event) => seen.push(event as ClassicSwitchEvent));
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="topbar-classic-switch"]')!;
    expect(button.getAttribute("aria-label")).toBe("切回经典版");
    expect(button.title).toBe("切回经典版");
    expect(button.textContent?.trim()).toBe("切回经典版");
    button.click();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.detail.mode).toBe("metre");
    expect(seen[0]?.composed).toBe(true);
    el.locked = true;
    button.click(); // A queued click can arrive before the next render.
    await el.updateComplete;
    expect(button.disabled).toBe(true);
    button.click();
    expect(seen).toHaveLength(1);
  });

  it("hides the unread badge at zero and shows a capped count above 99 (W12 notification-center wiring)", async () => {
    const { el: zero } = await mountTopbar({ unreadCount: 0 });
    expect(zero.shadowRoot!.querySelector(".unread-badge")).toBeNull();

    const { el: some } = await mountTopbar({ unreadCount: 3 });
    expect(some.shadowRoot!.querySelector(".unread-badge")?.textContent).toBe("3");

    const { el: many } = await mountTopbar({ unreadCount: 150 });
    expect(many.shadowRoot!.querySelector(".unread-badge")?.textContent).toBe("99+");
  });

  it("shows a sun glyph for dark theme and a moon glyph for light theme", async () => {
    const { el: light } = await mountTopbar({ theme: "light" });
    const { el: dark } = await mountTopbar({ theme: "dark" });
    const lightGlyph = (
      light.shadowRoot!.querySelector('[aria-label="切换日/夜主题"]') as HTMLButtonElement
    ).textContent!.trim();
    const darkGlyph = (
      dark.shadowRoot!.querySelector('[aria-label="切换日/夜主题"]') as HTMLButtonElement
    ).textContent!.trim();
    expect(lightGlyph).not.toBe(darkGlyph);
  });

  describe("locked state", () => {
    it("replaces the session title with the locked placeholder, never leaking the real title", async () => {
      const { el } = await mountTopbar({ sessionLabel: "敏感会话标题", locked: true });
      const title = el.shadowRoot!.querySelector(".title")!.textContent!.trim();
      expect(title).toBe("Metre 已锁定");
      expect(title).not.toContain("敏感会话标题");
      expect(el.shadowRoot!.innerHTML).not.toContain("敏感会话标题");
    });

    it("disables the running pill while locked", async () => {
      const { el } = await mountTopbar({ runningCount: 1, locked: true });
      const pill = el.shadowRoot!.querySelector(".running-pill") as HTMLButtonElement;
      expect(pill.disabled).toBe(true);
    });

    it("disables all three pane buttons while locked", async () => {
      const { el } = await mountTopbar({ locked: true });
      const buttons = Array.from(el.shadowRoot!.querySelectorAll(".pane-button")) as HTMLButtonElement[];
      expect(buttons.every((b) => b.disabled)).toBe(true);
    });

    it("keeps notifications, theme, lock, and shortcuts-help buttons enabled while locked (they carry no session data)", async () => {
      const { el } = await mountTopbar({ locked: true });
      const actionButtons = Array.from(
        el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".actions button:not(.classic-switch)"),
      );
      expect(actionButtons).toHaveLength(5);
      expect(actionButtons.every((b) => !b.disabled)).toBe(true);
    });
  });
});
