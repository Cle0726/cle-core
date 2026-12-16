/**
 * Redraw thread-event notices when their host mounts.
 *
 * `Pinkie.threadEvents.renderChatNotices(threadId)` (the native thread-events
 * boot, or the injection it replaces) draws `.pk-thread-notices` into the
 * `[data-pinkie-compaction]` host, but only on replay / updated /
 * session-selected. When Lit mounts the host after those have fired, nothing
 * draws into it. Bound with `ref()` on the host, this asks for one render per
 * mounted host element: the callback is module-level and stable, so Lit calls
 * it only when the element itself changes, not on every chat render. No
 * observer, no timer. A no-op while `Pinkie.threadEvents` is absent.
 */

import { html } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { ref } from "lit/directives/ref.js";

export function renderThreadNoticesHost(sessionKey: string) {
  // A pane is reused between sessions. Remount only this slot on a key change
  // so the stable ref redraws cached notices even if the gateway is offline.
  return keyed(
    sessionKey,
    html`<div
      class="pinkie-chat-compaction"
      data-pinkie-compaction=${sessionKey}
      ${ref(redrawThreadNoticesOnHostMount)}
    ></div>`,
  );
}

type NoticeRenderer = { renderChatNotices?: unknown };

function threadEventsOf(element: HTMLElement): NoticeRenderer | null {
  const win = element.ownerDocument?.defaultView as
    | (Window & { Pinkie?: { threadEvents?: unknown } })
    | null
    | undefined;
  const threadEvents = win?.Pinkie?.threadEvents;
  return threadEvents && typeof threadEvents === "object" ? (threadEvents as NoticeRenderer) : null;
}

export function redrawThreadNoticesOnHostMount(element: Element | undefined): void {
  if (!(element instanceof HTMLElement)) {
    return;
  }
  // Lit commits the ref before it inserts a freshly cloned template, and
  // renderChatNotices looks the host up in the document; wait until it is there.
  queueMicrotask(() => {
    const threadId = element.dataset.pinkieCompaction?.trim() ?? "";
    if (!threadId || !element.isConnected) {
      return;
    }
    const threadEvents = threadEventsOf(element);
    const render = threadEvents?.renderChatNotices;
    if (typeof render !== "function") {
      return;
    }
    try {
      render.call(threadEvents, threadId);
    } catch {
      // A notice redraw must never break the chat render.
    }
  });
}
