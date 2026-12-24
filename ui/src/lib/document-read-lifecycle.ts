/**
 * A page can keep running timers after beforeunload and before pagehide (in
 * particular while WebKit waits for a navigation response). A background read
 * started in that window cannot be delivered to the old document. Do not
 * confuse ordinary tab hiding with document teardown, or suppress user RPCs.
 */
type ListenerTarget = {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
};

export function bindDocumentReadLifecycle(
  target: ListenerTarget | null,
  doc: Document,
  hooks: { suspend?: () => void; resume?: () => void } = {},
) {
  let departing = false;
  let pageHidden = false;
  let disposed = false;
  const suspend = () => {
    if (!departing && !disposed) {
      departing = true;
      hooks.suspend?.();
    }
  };
  const hide = () => {
    pageHidden = true;
    suspend();
  };
  const resume = () => {
    if (!disposed && departing) {
      departing = false;
      hooks.resume?.();
    }
  };
  const show = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) {
      pageHidden = false;
      resume();
    }
  };
  // A beforeunload confirmation may be cancelled. Only a genuine foreground
  // gesture in the still-current document can reopen the read scope in that
  // case; a timer, synthetic event or visibility repaint cannot do so.
  const gesture = (event: Event) => {
    if (event.isTrusted && !pageHidden && !doc.hidden) {
      resume();
    }
  };
  const listeners: Array<[string, EventListener]> = [
    ["beforeunload", suspend],
    ["pagehide", hide],
    ["pageshow", show],
    ["pointerdown", gesture],
    ["keydown", gesture],
  ];
  for (const [type, listener] of listeners) {
    target?.addEventListener(type, listener);
  }
  return {
    active: () => !departing && !disposed,
    canRead: () => !departing && !disposed && !doc.hidden,
    dispose() {
      disposed = true;
      for (const [type, listener] of listeners) {
        target?.removeEventListener(type, listener);
      }
    },
  };
}

/** An explicit negative capability reply is not a transient transport error.
 * Repeating the same unsupported housekeeping method until the page closes
 * only creates avoidable requests. The next document can discover it again. */
export function isUnsupportedBackgroundRead(error: unknown, method: string): boolean {
  const message = (error instanceof Error ? error.message : String(error)).trim().toLowerCase();
  const name = method.toLowerCase();
  return message === `unknown method: ${name}` || message === `method not found: ${name}`;
}
