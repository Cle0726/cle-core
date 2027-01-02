/**
 * K6 metre-pins: native port of super-pinkie `ui/injections/laolao-metre-pins.js`
 * (Metre 置顶消息). In Metre, every message group footer gets a「置顶」key, and a
 * collapsible「已置顶 N 条」bar sits first in `.chat-thread` (list, jump to the
 * message, unpin).
 *
 * The pin list itself (storage key `pinkie.metre.pins:<session>`, the 140-char
 * preview, the 50-pin cap, the text hash) is the pure module #457 already
 * migrated for apps/metre-web, so pins made under the injection keep working
 * here and in /metre/ alike. This file is only the Control UI DOM half, 1:1
 * with the injection:
 * - a pin id drops the loaded-window sequence from the native
 *   `data-message-id` (`msg:<role>:<ts>:<seq>` → `<role>:<ts>:<text hash>`,
 *   `msg:<id>` → `<id>`), so it survives history paging / compaction;
 * - writes only when a value changed (domWatch also sees attribute changes);
 * - rebuilding the bar hands focus back to the same kind of key at the same
 *   position, or to the message's own「置顶」key once the bar is gone;
 * - textContent only, no HTML strings; no own observer or timer: page changes
 *   arrive through the injected `watch` (window.Pinkie.domWatch.watch).
 */
import {
  hashPinText,
  isPinnableSessionKey,
  loadMessagePins,
  removeMessagePin,
  saveMessagePins,
  toggleMessagePin,
  type MessagePin,
  type MessagePinRole,
  type MessagePinStorage,
} from "../../../../apps/metre-web/src/components/pin-bar/message-pins.ts";

export const PINS_WATCH_SELECTOR = ".chat-thread .chat-group-footer__meta, .chat-thread";
const FLASH = "pk-metre-pin-flash";
const BAR_PREFIX = "pk-metre-pins__";
const NOT_LOADED = "这条不在已经加载的记录里，往上翻能找到。";

export type MetrePinsDeps = {
  doc: Document;
  win: Window;
  /** Read on every call, like the injection (`window.localStorage` may throw). */
  storage: () => MessagePinStorage | null;
  /** Subscribes `paint` to page changes; returns an unsubscribe. */
  watch?: (selector: string, handler: () => void) => (() => void) | undefined;
  now?: () => number;
};

export type MetrePins = {
  stableId: typeof stableId;
  paint: () => void;
  attach: () => void;
  detach: () => void;
};

/** The message's own id, without the position in the loaded window. */
export function stableId(domId: string | null | undefined, text = ""): string {
  const id = domId || "";
  const match = /^msg:([a-z]+):(\d+):\d+$/.exec(id);
  if (match) {
    return `${match[1]}:${match[2]}:${hashPinText(text.replace(/\s+/g, " ").trim())}`;
  }
  return id.startsWith("msg:") && id.length > 4 ? id.slice(4) : "";
}

function unpinLabel(text: string): string {
  const limit = 30;
  // Preserve the UTF-16 limit, but omit a pair that straddles the cut.
  const end = (text.codePointAt(limit - 1) ?? 0) > 0xffff ? limit - 1 : limit;
  return `取消置顶：${text.slice(0, end)}`;
}

export function createMetrePins(deps: MetrePinsDeps): MetrePins {
  const { doc, win } = deps;
  const now = deps.now ?? (() => Date.now());
  let open = false;
  // The pin just removed from the list: when the whole bar goes, focus returns to its「置顶」key.
  let unpinned = "";
  let attached = false;
  let stopWatch: (() => void) | undefined;

  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  const sessionKey = (): string => {
    try {
      const key = new URL(win.location.href).searchParams.get("session") || "";
      return isPinnableSessionKey(key) ? key : "";
    } catch {
      return "";
    }
  };
  // Like the injection: storage that throws on access reads as no storage.
  const storage = () => {
    try {
      return deps.storage();
    } catch {
      return null;
    }
  };
  const load = (key: string) => loadMessagePins(storage(), key);
  const save = (key: string, pins: readonly MessagePin[]) => saveMessagePins(storage(), key, pins);

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
    const el = doc.createElement(tag);
    el.className = cls;
    if (text !== undefined) {
      el.textContent = text;
    }
    return el;
  }
  function button(cls: string, text?: string) {
    const el = node("button", cls, text);
    el.type = "button";
    return el;
  }
  const groupId = (group: Element) => {
    const bubble = group.querySelector<HTMLElement>(".chat-bubble[data-message-id]");
    return stableId(
      bubble?.dataset.messageId,
      bubble?.querySelector(".chat-text")?.textContent || "",
    );
  };
  const groupRole = (group: Element): MessagePinRole =>
    group.classList.contains("user") ? "user" : "assistant";
  const groupText = (group: Element) =>
    [...group.querySelectorAll(".chat-bubble .chat-text")]
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean)
      .join(" ");
  const groups = () =>
    [...doc.querySelectorAll<HTMLElement>(".chat-thread .chat-group")].filter(
      (group) => !group.closest(".pinkie-session-cards"),
    );
  const focus = (el: Element | null | undefined) =>
    (el as HTMLElement | null | undefined)?.focus({ preventScroll: true });

  function toggle(group: Element) {
    const key = sessionKey();
    const id = groupId(group);
    if (!key || !id) {
      return;
    }
    save(
      key,
      toggleMessagePin(load(key), { id, role: groupRole(group), text: groupText(group) }, now()),
    );
    paint();
  }

  function jump(id: string, status: HTMLElement) {
    const group = groups().find((candidate) => groupId(candidate) === id);
    if (!group) {
      status.textContent = NOT_LOADED;
      return;
    }
    status.textContent = "";
    // Instant, not smooth: halfway through a smooth scroll the perf injection's
    // IntersectionObserver writes scrollTop back to its anchor (mac2 task 32).
    group.scrollIntoView({ block: "center" });
    group.classList.remove(FLASH);
    // Reflow so the flash animation restarts when the same message is jumped to again.
    group.getBoundingClientRect();
    group.classList.add(FLASH);
    group.addEventListener("animationend", () => group.classList.remove(FLASH), { once: true });
  }

  function paintButtons(key: string, pinned: ReadonlySet<string>) {
    for (const group of groups()) {
      const meta = group.querySelector(
        ":scope > .chat-group-messages > .chat-group-footer > .chat-group-footer__meta",
      );
      const id = groupId(group);
      let btn = meta?.querySelector<HTMLButtonElement>(":scope > .pk-metre-pin") ?? null;
      if (!meta || !id || !key || group.querySelector(".chat-bubble.streaming")) {
        btn?.remove();
        continue;
      }
      if (!btn) {
        btn = button("pk-metre-pin");
        btn.addEventListener("click", () => toggle(group));
        meta.append(btn);
      }
      // Write only on change: domWatch sees attribute writes too, an identical one would repaint again.
      const on = pinned.has(id);
      const label = on ? "已置顶" : "置顶";
      if (btn.textContent !== label) {
        btn.textContent = label;
      }
      if (btn.getAttribute("aria-pressed") !== String(on)) {
        btn.setAttribute("aria-pressed", String(on));
      }
      const aria = on ? "取消置顶这条" : "置顶这条";
      if (btn.getAttribute("aria-label") !== aria) {
        btn.setAttribute("aria-label", aria);
      }
    }
  }

  function paintBar(key: string, pins: readonly MessagePin[]) {
    // First child of the conversation flow, in normal flow: it pushes the first
    // message down instead of covering it and scrolls away with the thread (not sticky).
    const host = doc.querySelector(".chat-thread");
    let bar = doc.querySelector<HTMLElement>(".pk-metre-pins");
    // mac1 task 63: rebuilding removes the key that was just pressed and focus
    // falls to body. Remember which kind of key (and which one) had focus.
    const active = doc.activeElement;
    const had = (() => {
      if (!bar || !active || !bar.contains(active)) {
        return null;
      }
      const cls = [...active.classList].find((name) => name.startsWith(BAR_PREFIX));
      return cls ? { cls, at: [...bar.querySelectorAll(`.${cls}`)].indexOf(active) } : null;
    })();
    if (!key || pins.length === 0 || !host) {
      bar?.remove();
      // The last pin was removed from the list: focus goes back to that message's own key.
      if (had) {
        focus(
          groups()
            .find((group) => groupId(group) === unpinned)
            ?.querySelector(".pk-metre-pin"),
        );
      }
      return;
    }
    const sig = JSON.stringify([key, open, pins.map((pin) => pin.id)]);
    if (bar && bar.dataset.sig === sig && host.firstElementChild === bar) {
      return;
    }
    bar?.remove();
    bar = node("section", "pk-metre-pins");
    bar.dataset.sig = sig;
    bar.setAttribute("aria-label", "置顶的消息");
    const head = button(`${BAR_PREFIX}toggle`, `已置顶 ${pins.length} 条`);
    head.setAttribute("aria-expanded", String(open));
    head.addEventListener("click", () => {
      open = !open;
      paint();
    });
    bar.append(head);
    if (open) {
      const list = node("ul", `${BAR_PREFIX}list`);
      const status = node("p", `${BAR_PREFIX}status`);
      status.setAttribute("role", "status");
      for (const pin of pins) {
        const item = node("li", `${BAR_PREFIX}item`);
        const go = button(`${BAR_PREFIX}go`);
        go.append(
          node("span", `${BAR_PREFIX}role`, pin.role === "user" ? "你" : "Metre"),
          node("span", `${BAR_PREFIX}text`, pin.text || "（没有文字）"),
        );
        go.addEventListener("click", () => jump(pin.id, status));
        const remove = button(`${BAR_PREFIX}x`, "取消置顶");
        remove.setAttribute("aria-label", unpinLabel(pin.text || ""));
        remove.addEventListener("click", () => {
          unpinned = pin.id;
          save(key, removeMessagePin(load(key), pin.id));
          paint();
          unpinned = "";
        });
        item.append(go, remove);
        list.append(item);
      }
      bar.append(list, status);
    }
    host.prepend(bar);
    // Same kind of key at the same position (after an unpin: the next row's, or the
    // previous one's when the last row went); none left → the collapse key.
    if (had) {
      const same = bar.querySelectorAll(`.${had.cls}`);
      focus(same[Math.min(had.at, same.length - 1)] ?? head);
    }
  }

  let hadPainted = false;

  function paint() {
    const metre = isMetre();
    if (!metre && !hadPainted) {
      return;
    }
    hadPainted = metre;
    const key = metre ? sessionKey() : "";
    const pins = key ? load(key) : [];
    paintButtons(key, new Set(pins.map((pin) => pin.id)));
    paintBar(key, pins);
  }

  const onEvent = () => paint();

  function attach() {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("laolao:modechange", onEvent);
    win.addEventListener("popstate", onEvent);
    stopWatch = deps.watch?.(PINS_WATCH_SELECTOR, onEvent);
    paint();
  }

  function detach() {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("laolao:modechange", onEvent);
    win.removeEventListener("popstate", onEvent);
    stopWatch?.();
    stopWatch = undefined;
  }

  return { stableId, paint, attach, detach };
}
