// N4 has a single button and static text. The dialog itself is the scroll
// container, so it only needs a second keyboard stop when the text overflows.
export function shortcutSheetOpener(doc: Document): HTMLElement | null {
  let active = doc.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement && active !== doc.body && active !== doc.documentElement
    ? active
    : null;
}

export function createShortcutSheetFocus(
  box: HTMLElement,
  close: HTMLButtonElement,
  opener: HTMLElement | null,
) {
  const doc = box.ownerDocument;

  function updateStops(): boolean {
    const overflowing = box.clientHeight > 0 && box.scrollHeight > box.clientHeight;
    box.tabIndex = overflowing ? 0 : -1;
    return overflowing;
  }

  function onTab(event: KeyboardEvent): void {
    if (
      event.key !== "Tab" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.target !== doc.activeElement ||
      (event.target !== box && event.target !== close)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // With at most two stops, Tab and Shift+Tab have the same destination.
    // Measure on every pass in case the sheet has reflowed since it opened.
    if (updateStops() && event.target === close) {
      box.focus({ preventScroll: true });
    } else {
      box.scrollTop = 0;
      close.focus({ preventScroll: true });
    }
  }

  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateStops);
  return {
    enter() {
      updateStops();
      observer?.observe(box);
      box.addEventListener("keydown", onTab);
      close.focus({ preventScroll: true });
    },
    beforeClose() {
      observer?.disconnect();
      box.removeEventListener("keydown", onTab);
      // Sample ownership before removal, then restore only after the host has
      // retired this sheet. Never override a focus transfer to another surface.
      const owned = box.contains(doc.activeElement);
      return () => {
        if (
          owned &&
          opener?.isConnected &&
          opener.ownerDocument === doc &&
          doc.activeElement === doc.body
        ) {
          opener.focus({ preventScroll: true });
        }
      };
    },
  };
}
