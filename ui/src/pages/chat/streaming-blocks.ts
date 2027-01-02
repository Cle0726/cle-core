// Parks off-screen top-level blocks inside an actively streaming assistant
// bubble with content-visibility:auto and their measured content-box height so
// Chromium skips style recalculation on paragraphs, code blocks, tables and
// math that have already scrolled well above the viewport.
//
// Strictly read-then-write in a single pass to avoid forced-layout thrashing.
const STREAMING_BLOCK_SELECTOR =
  "p,pre,.code-block-wrapper,table,ul,ol,blockquote,h1,h2,h3,h4,h5,h6,hr,.katex-display,.pk-rich";
const MEASURED_ATTR = "data-cle-measured";
const HEIGHT_VAR = "--cle-stream-height";

const rootsWithMeasured = new WeakSet<HTMLElement>();
const parkedPrefix = new WeakMap<Element, { length: number; last: HTMLElement }>();

function clearBlock(block: HTMLElement): void {
  block.removeAttribute(MEASURED_ATTR);
  block.style.removeProperty(HEIGHT_VAR);
}

function measureContentHeight(block: HTMLElement, fallbackHeight: number): number {
  const view = block.ownerDocument.defaultView ?? globalThis;
  const css = view.getComputedStyle(block);
  let height = Number.parseFloat(css.height);
  if (!Number.isFinite(height) || height <= 0) {
    height = fallbackHeight;
  }
  if (css.boxSizing === "border-box") {
    for (const inset of [
      css.paddingTop,
      css.paddingBottom,
      css.borderTopWidth,
      css.borderBottomWidth,
    ]) {
      height -= Number.parseFloat(inset) || 0;
    }
  }
  return height;
}

export function clearStreamingBlockHeights(root: HTMLElement): void {
  if (!rootsWithMeasured.has(root)) {
    return;
  }
  for (const block of root.querySelectorAll<HTMLElement>(`[${MEASURED_ATTR}]`)) {
    clearBlock(block);
  }
  rootsWithMeasured.delete(root);
}

export function measureStreamingBlocks(
  root: HTMLElement,
  viewport: Pick<DOMRect, "top" | "bottom">,
  buffer: number,
): void {
  const streamingTexts = root.querySelectorAll<HTMLElement>(".chat-bubble.streaming .chat-text");
  if (streamingTexts.length === 0) {
    clearStreamingBlockHeights(root);
    return;
  }

  const doc = root.ownerDocument;
  const active = doc.activeElement;
  const selection = doc.getSelection?.();
  const hasSelection = Boolean(selection && !selection.isCollapsed);
  const minTop = viewport.top - buffer;
  const maxBottom = viewport.bottom + buffer;

  const wake: HTMLElement[] = [];
  const pending: [HTMLElement, number][] = [];
  let measuredCount = 0;

  if (rootsWithMeasured.has(root)) {
    for (const stale of root.querySelectorAll<HTMLElement>(
      `.chat-bubble:not(.streaming) .chat-text > [${MEASURED_ATTR}]`,
    )) {
      wake.push(stale);
    }
  }

  for (const text of streamingTexts) {
    const textBox = text.getBoundingClientRect();
    // Fast path: short replies fit completely inside the buffered viewport.
    if (textBox.top >= minTop && textBox.bottom <= maxBottom) {
      parkedPrefix.delete(text);
      if (rootsWithMeasured.has(root)) {
        for (const block of text.querySelectorAll<HTMLElement>(`:scope > [${MEASURED_ATTR}]`)) {
          wake.push(block);
        }
      }
      continue;
    }
    // Finished Markdown blocks are in document order. If the end of the
    // previous prefix is still above the buffer, skip its geometry reads.
    // Never skip when focus or selection may have entered parked content.
    const prefix = parkedPrefix.get(text);
    let start = 0;
    if (
      prefix &&
      !hasSelection &&
      !text.contains(active) &&
      text.children[prefix.length - 1] === prefix.last &&
      prefix.last.hasAttribute(MEASURED_ATTR) &&
      prefix.last.getBoundingClientRect().bottom < minTop
    ) {
      start = prefix.length;
      measuredCount += start;
    }
    let length = start;
    for (let i = start; i < text.children.length; i++) {
      const child = text.children[i];
      if (!(child instanceof HTMLElement) || !child.matches(STREAMING_BLOCK_SELECTOR)) {
        continue;
      }
      const box = child.getBoundingClientRect();
      const measured = child.hasAttribute(MEASURED_ATTR);
      const protectedBlock =
        (box.bottom >= minTop && box.top <= maxBottom) ||
        (active !== null && child.contains(active)) ||
        (hasSelection && selection!.containsNode(child, true));
      if (protectedBlock) {
        if (measured) {
          wake.push(child);
        }
        continue;
      }
      if (measured) {
        measuredCount += 1;
        if (length === i && box.bottom < minTop) {
          length++;
        }
        continue;
      }
      if (box.height <= 0) {
        continue;
      }
      const height = measureContentHeight(child, box.height);
      if (height > 0) {
        pending.push([child, height]);
        measuredCount += 1;
        if (length === i && box.bottom < minTop) {
          length++;
        }
      }
    }
    if (length) {
      parkedPrefix.set(text, { length, last: text.children[length - 1] as HTMLElement });
    } else {
      parkedPrefix.delete(text);
    }
  }

  for (const block of wake) {
    clearBlock(block);
  }
  for (const [block, height] of pending) {
    block.style.setProperty(HEIGHT_VAR, `${height}px`);
    block.setAttribute(MEASURED_ATTR, "");
  }
  if (measuredCount > 0) {
    rootsWithMeasured.add(root);
  } else {
    rootsWithMeasured.delete(root);
  }
}
