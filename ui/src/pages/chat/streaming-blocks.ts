// 实验开关。只处理当前回复中已排过版的块。先读完再写，避免交替触发排版。
export function measureStreamingBlocks(
  root: HTMLElement,
  viewport: Pick<DOMRect, "top" | "bottom">,
  buffer: number,
): void {
  const doc = root.ownerDocument;
  if (!doc.documentElement.hasAttribute("data-cle-stream-viewport")) {
    return;
  }
  const pending: [HTMLElement, number][] = [];
  const wake: HTMLElement[] = [];
  for (const text of root.querySelectorAll(".chat-bubble.streaming .chat-text")) {
    for (const block of text.children) {
      if (!(block instanceof HTMLElement) || !block.matches("p,pre,.code-block-wrapper,table")) {
        continue;
      }
      const box = block.getBoundingClientRect();
      const measured = block.hasAttribute("data-cle-measured");
      if (
        (box.bottom >= viewport.top - buffer && box.top <= viewport.bottom + buffer) ||
        block.contains(doc.activeElement)
      ) {
        if (measured) wake.push(block);
        continue;
      }
      if (measured || !box.height) continue;
      const css = getComputedStyle(block);
      let height = Number.parseFloat(css.height);
      if (css.boxSizing === "border-box") {
        for (const inset of [
          css.paddingTop,
          css.paddingBottom,
          css.borderTopWidth,
          css.borderBottomWidth,
        ]) {
          height -= Number.parseFloat(inset);
        }
      }
      if (height > 0) {
        pending.push([block, height]);
      }
    }
  }
  for (const block of wake) {
    block.removeAttribute("data-cle-measured");
    block.style.removeProperty("--cle-stream-height");
  }
  for (const [block, height] of pending) {
    block.style.setProperty("--cle-stream-height", `${height}px`);
    block.setAttribute("data-cle-measured", "");
  }
}
