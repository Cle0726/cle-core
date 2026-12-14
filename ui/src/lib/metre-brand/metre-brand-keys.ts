// The About dialog has two actions; either can become unavailable while it is open.
const DIALOG = 'dialog,[role="dialog"],[role="alertdialog"]';

function visible(node: HTMLElement): boolean {
  if (!node.isConnected || node.closest('[hidden],[inert],[aria-hidden="true"]')) {
    return false;
  }
  if (typeof node.checkVisibility === "function") {
    return node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  const win = node.ownerDocument.defaultView;
  if (!win) {
    return true;
  }
  for (let el: HTMLElement | null = node; el; el = el.parentElement) {
    const style = win.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.opacity === "0"
    ) {
      return false;
    }
  }
  return true;
}

function tabStops(page: HTMLElement): HTMLElement[] {
  const nodes = page.querySelectorAll<HTMLElement>(
    "button,a[href],input,select,textarea,summary,[tabindex]",
  );
  return Array.from(nodes)
    .filter(
      (el) =>
        el.tabIndex >= 0 &&
        !el.matches(':disabled,input[type="hidden"],[aria-disabled="true"]') &&
        el.closest(DIALOG) === page &&
        visible(el),
    )
    .toSorted(
      (a, b) => (a.tabIndex || Number.MAX_SAFE_INTEGER) - (b.tabIndex || Number.MAX_SAFE_INTEGER),
    );
}

export function handleBrandKey(
  event: KeyboardEvent,
  page: HTMLElement | null,
  close: () => void,
): void {
  if (!page || (event.key !== "Tab" && event.key !== "Escape")) {
    return;
  }
  // Some IMEs only report 229 while composing.
  // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
    return;
  }
  const { activeElement: active, body } = page.ownerDocument;
  // A removed button can leave focus on body. Never pull it out of another dialog/control.
  if (
    (event.target && event.target !== active) ||
    (active && active !== body && active.closest(DIALOG) !== page) ||
    !visible(page)
  ) {
    return;
  }
  if (event.key === "Escape") {
    event.stopPropagation();
    close();
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  const stops = tabStops(page);
  const index = stops.findIndex((node) => node === active);
  const next = event.shiftKey
    ? stops[index > 0 ? index - 1 : stops.length - 1]
    : (stops[index + 1] ?? stops[0]);
  event.preventDefault();
  if (!next) {
    page.focus({ preventScroll: true });
  } else if (next !== active) {
    // Let native focus scroll a clipped action into view inside the fixed panel.
    next.focus();
  } else {
    // After resize the only stop can already have focus. focus() would do nothing;
    // move just the panel if the action is now clipped.
    const panel = page.getBoundingClientRect();
    const box = next.getBoundingClientRect();
    if (box.top < panel.top || box.bottom > panel.bottom) {
      page.scrollTop += box.top - panel.top - (panel.height - box.height) / 2;
    }
    if (box.left < panel.left || box.right > panel.right) {
      page.scrollLeft += box.left - panel.left - (panel.width - box.width) / 2;
    }
  }
}
