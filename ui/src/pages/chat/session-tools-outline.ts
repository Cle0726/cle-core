/**
 * H3 long-chat outline (laolao-session-tools.js "H3 outline"): the 目录 button
 * in the top bar once a session has 6+ questions, the outline panel listing
 * them, and jumping between questions (Alt+↑ / Alt+↓, wired in the boot).
 */
import { stripMentionRefs } from "../../../../src/shared/chat-mention-refs.js";
import {
  clip,
  INTERNAL,
  pad,
  textOf,
  type ChatMessage,
  type SessionToolsKit,
} from "./session-tools-kit.ts";

const OUTLINE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>';

export const OUTLINE_MIN_QUESTIONS = 6;

export interface SessionOutline {
  userEntries(): ChatMessage[];
  userGroups(): HTMLElement[];
  openOutline(anchor: HTMLElement): void;
  ensureOutlineButton(): void;
  jumpUser(direction: number): void;
}

/** Same-day timestamps show HH:MM, older ones M月D日 HH:MM. */
export function outlineTimeLabel(ms: number | undefined, now = new Date()): string {
  if (!ms) {
    return "";
  }
  const date = new Date(ms);
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.toDateString() === now.toDateString()
    ? hm
    : `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
}

export function createSessionOutline(kit: SessionToolsKit): SessionOutline {
  const { doc, win } = kit;

  const userEntries = (): ChatMessage[] => {
    const messages = kit.pane()?.state?.chatMessages;
    return (Array.isArray(messages) ? messages : []).filter(
      (item) => item?.role === "user" && textOf(item).trim() && !INTERNAL.test(textOf(item)),
    );
  };

  const userGroups = (): HTMLElement[] => {
    const p = kit.pane();
    const thread = p?.querySelector(".chat-thread-inner") ?? p;
    return thread
      ? [...thread.querySelectorAll<HTMLElement>(".chat-group.user")].filter(
          (node) => !node.closest(".pinkie-session-cards"),
        )
      : [];
  };

  const scrollToGroup = (group: HTMLElement | undefined): void => {
    if (!group) {
      return;
    }
    group.scrollIntoView?.({
      block: "start",
      behavior: doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ? "auto" : "smooth",
    });
    group.classList.remove("pinkie-outline-flash");
    void group.offsetWidth;
    group.classList.add("pinkie-outline-flash");
    win.setTimeout(() => group.classList.remove("pinkie-outline-flash"), 1400);
  };

  const openOutline = (anchor: HTMLElement): void => {
    doc.querySelector(".pinkie-outline")?.remove();
    const entries = userEntries();
    const groups = userGroups();
    const panel = kit.el("div", "pinkie-outline");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "会话目录");
    panel.append(kit.el("div", "pinkie-outline__head", `目录 · ${entries.length} 条提问`));
    const list = kit.el("ol", "pinkie-outline__list");
    entries.forEach((item, index) => {
      const row = kit.button(
        `跳到第 ${index + 1} 条提问`,
        "pinkie-outline__item",
        () => {
          panel.remove();
          // DOM user groups line up with visible user messages from the end.
          const offset = groups.length - entries.length;
          scrollToGroup(groups[index + offset] ?? groups[index]);
        },
        "",
      );
      row.append(
        kit.el("span", "pinkie-outline__text", clip(stripMentionRefs(textOf(item)), 30)),
        kit.el("time", "pinkie-outline__time", outlineTimeLabel(item.timestamp)),
      );
      const li = kit.el("li");
      li.append(row);
      list.append(li);
    });
    panel.append(list);
    doc.body.append(panel);
    const rect = anchor.getBoundingClientRect();
    const top = Math.round(rect.bottom + 6);
    let right = Math.max(12, Math.round(win.innerWidth - rect.right));
    // The right edge follows the 目录 button; at narrow widths that runs over the top of the
    // workspace rail (.chat-workspace-rail). Step left of the rail when the two would meet.
    const rail = doc.querySelector(".chat-workspace-rail")?.getBoundingClientRect();
    if (rail && rail.width > 0 && rail.height > 0) {
      const bottom = top + panel.getBoundingClientRect().height;
      if (rail.top < bottom && rail.bottom > top && rail.left - 8 < win.innerWidth - right) {
        right = Math.round(win.innerWidth - rail.left + 8);
      }
    }
    panel.style.top = `${top}px`;
    panel.style.right = `${right}px`;
    const close = (event: Event) => {
      if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") {
        return;
      }
      const target = event.target as Node | null;
      if (event.type === "pointerdown" && (panel.contains(target) || anchor.contains(target))) {
        return;
      }
      panel.remove();
      doc.removeEventListener("pointerdown", close, true);
      doc.removeEventListener("keydown", close, true);
    };
    doc.addEventListener("pointerdown", close, true);
    doc.addEventListener("keydown", close, true);
  };

  const ensureOutlineButton = (): void => {
    const topbar = doc.querySelector(".topnav-shell__actions");
    const existing = topbar?.querySelector(".pinkie-outline-btn");
    const count = kit.currentKey() ? userEntries().length : 0;
    if (!topbar || count < OUTLINE_MIN_QUESTIONS) {
      existing?.remove();
      return;
    }
    if (existing) {
      return;
    }
    const node = kit.button(
      `会话目录（${kit.isMac ? "⌥↑ / ⌥↓" : "Alt+↑ / Alt+↓"} 在提问之间跳）`,
      "pinkie-outline-btn",
      (event) => {
        const open = doc.querySelector(".pinkie-outline");
        if (open) {
          open.remove();
          return;
        }
        openOutline(event.currentTarget as HTMLElement);
      },
      "",
    );
    node.innerHTML = `${OUTLINE_ICON}<span>目录</span>`;
    const menu = topbar.querySelector(".pinkie-chat-session-menu");
    topbar.insertBefore(node, menu);
  };

  const jumpUser = (direction: number): void => {
    const groups = userGroups();
    if (!groups.length) {
      return;
    }
    const scroller = kit.pane()?.querySelector(".chat-thread") ?? doc.scrollingElement;
    const top = scroller?.getBoundingClientRect?.().top || 0;
    const positions = groups.map((group) => group.getBoundingClientRect().top - top);
    let target: HTMLElement | undefined;
    if (direction < 0) {
      target = groups.toReversed().find((_, i) => positions[groups.length - 1 - i] < -8);
    } else {
      target = groups.find((_, i) => positions[i] > 8);
    }
    scrollToGroup(target ?? (direction < 0 ? groups[0] : groups.at(-1)));
  };

  return { userEntries, userGroups, openOutline, ensureOutlineButton, jumpUser };
}
