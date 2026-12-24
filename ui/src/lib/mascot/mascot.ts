// 干完活点一下：回话和等待都从页面上消失后，在原处笑一下就走。其余状态全由 CSS 画（991-mascot.css）。

const WORKING = ".chat-reading-indicator, .chat-bubble.streaming";
/** 回话分段时等待标记会短暂消失；隔这么久仍没有才算干完。 */
const SETTLE_MS = 700;
const SHOWN_MS = 1400;

export function installMascot(doc: Document): () => void {
  let at: DOMRect | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;

  const smile = (rect: DOMRect) => {
    if (doc.documentElement.getAttribute("data-laolao-mode") === "metre") {
      return;
    }
    const face = doc.createElement("div");
    face.className = "pinkie-mascot-done";
    face.setAttribute("aria-hidden", "true");
    face.style.left = `${rect.left}px`;
    face.style.top = `${Math.max(0, rect.bottom - 40)}px`;
    doc.body.append(face);
    setTimeout(() => face.remove(), SHOWN_MS);
  };

  const look = () => {
    queued = false;
    const working = doc.querySelector(WORKING);
    if (working) {
      clearTimeout(timer);
      timer = undefined;
      at = working.getBoundingClientRect();
    } else if (at && timer === undefined) {
      const last = at;
      timer = setTimeout(() => {
        timer = undefined;
        at = null;
        smile(last);
      }, SETTLE_MS);
    }
  };

  const observer = new MutationObserver(() => {
    if (!queued) {
      queued = true;
      queueMicrotask(look);
    }
  });
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}
