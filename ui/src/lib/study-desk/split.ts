/**
 * Native Study Desk chat-card split toggle controller
 * (migrated from `laolao-study-desk-split.js`).
 *
 * Manages the left-rail toggle button and ⌘J keyboard shortcut for opening and
 * closing the study desk's floating/split chat card, with explicit lifecycle
 * mount/destroy and zero `window.__*` globals.
 */
import type { StudyDeskHostBridge } from "./types.ts";

export interface DeskSplitControllerOptions {
  desk: () => StudyDeskHostBridge | null | undefined;
  document?: Document;
  window?: Window;
  rootId?: string;
  chatSelector?: string;
}

export interface DeskSplitController {
  isOpen: () => boolean;
  toggle: (force?: boolean) => void;
  open: () => void;
  close: () => void;
  focusChat: () => void;
  addButton: () => void;
  apply: () => void;
  destroy: () => void;
}

export function createDeskSplitController(
  options: DeskSplitControllerOptions,
): DeskSplitController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const rootId = options.rootId ?? "pinkie-study-desk";
  const chatSelector = options.chatSelector ?? "#pinkie-desk-chat textarea";

  const getRoot = (): HTMLElement | null => doc.getElementById(rootId);
  const isOpen = (): boolean => Boolean(options.desk()?.hasChat?.());

  function apply(): void {
    const button = getRoot()?.querySelector("[data-desk-split]");
    const on = isOpen();
    if (button) {
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("on", on);
    }
  }

  function focusChat(): void {
    const textarea = doc.querySelector<HTMLTextAreaElement>(chatSelector);
    textarea?.focus();
  }

  function toggle(force?: boolean): void {
    const root = getRoot();
    if (!root) {
      return;
    }
    const wasOpen = isOpen();
    const next = typeof force === "boolean" ? force : !wasOpen;
    const before = doc.activeElement;
    const card = wasOpen && !next ? before?.closest<HTMLElement>("#pinkie-desk-chat") : null;
    if (options.desk()?.toggleChat?.(next) === false) {
      return;
    }
    apply();
    if (isOpen()) {
      focusChat();
      return;
    }
    // Hiding the card can leave its old control active until the next layout.
    const active = doc.activeElement;
    const hiddenFocus = card?.hidden && active === before && card.contains(active);
    if (card && (!active || active === doc.body || hiddenFocus)) {
      root
        .querySelector<HTMLButtonElement>(".rail-foot [data-desk-split]")
        ?.focus({ preventScroll: true });
    }
  }

  function addButton(): void {
    const foot = getRoot()?.querySelector(".rail-foot");
    if (!foot || foot.querySelector("[data-desk-split]")) {
      return;
    }
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.dataset.deskSplit = "";
    btn.setAttribute("aria-label", "开合聊天卡片（⌘J）");
    const icon = options.desk()?.icon?.("message-square", { size: "md" });
    if (icon) {
      btn.append(icon);
    }
    const tip = doc.createElement("span");
    tip.className = "nav-tip";
    tip.textContent = "聊天卡片 ⌘J";
    btn.append(tip);
    btn.addEventListener("click", () => toggle());
    foot.prepend(btn);
    apply();
  }

  const onMounted = (): void => addButton();
  const onSync = (): void => {
    addButton();
    apply();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      !getRoot() ||
      !event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.code !== "KeyJ" ||
      event.repeat
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    toggle();
  };

  win.addEventListener("pinkie:study-desk-mounted", onMounted);
  win.addEventListener("pinkie:study-desk-view", onSync);
  win.addEventListener("pinkie:desk-split-changed", onSync);
  doc.addEventListener("keydown", onKeyDown, { capture: true });

  if (getRoot()) {
    addButton();
  }

  function destroy(): void {
    win.removeEventListener("pinkie:study-desk-mounted", onMounted);
    win.removeEventListener("pinkie:study-desk-view", onSync);
    win.removeEventListener("pinkie:desk-split-changed", onSync);
    doc.removeEventListener("keydown", onKeyDown, { capture: true });
  }

  return {
    isOpen,
    toggle,
    open: () => toggle(true),
    close: () => toggle(false),
    focusChat,
    addButton,
    apply,
    destroy,
  };
}
