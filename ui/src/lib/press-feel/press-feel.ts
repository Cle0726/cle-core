// 按键手感（用户 12-23 选的推荐档，和手机端一致）：按下缩一下、松手弹回；
// 发送、同意这类让电脑去干活的键，再加一个粉色指针在按下处点一下。
// 只用 Web Animations 动 `scale`，不碰元素自己的 transform 和 transition。Metre 不参与。

const PRESSABLE = "button, [role='button'], [role='menuitem'], [role='tab'], [role='switch'], summary";
const COMMIT = [
  ".chat-send-btn:not(.chat-send-btn--stop)",
  ".exec-approval-actions .btn.primary",
  ".laolao-ask__option",
  ".laolao-ask__confirm",
  ".laolao-ask__other-send",
].join(",");
// 过冲一点再回位。
const SPRING =
  "linear(0, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.077, 1.149 24.3%, 1.163, 1.154 29.9%, 1.051 39.6%, 0.991, 0.974 53.8%, 0.997 69.8%, 1.004 83.8%, 1)";
const POINTER =
  '<svg viewBox="-4 -4 69 96" width="22" height="30"><path d="M0 0V74L19 57L33 88L49 81L35 51L61 49Z" fill="#E51D72" stroke="#fff" stroke-width="8" stroke-linejoin="round" paint-order="stroke"/></svg>';

function enabled(doc: Document): boolean {
  if (doc.documentElement.getAttribute("data-laolao-mode") === "metre") {
    return false;
  }
  return !doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function hit(event: Event, selector: string): HTMLElement | null {
  for (const node of event.composedPath()) {
    if (node instanceof Element && node.matches(selector)) {
      return node as HTMLElement;
    }
  }
  return null;
}

function poke(doc: Document, x: number, y: number): void {
  const mark = doc.createElement("div");
  mark.className = "pinkie-poke";
  mark.setAttribute("aria-hidden", "true");
  mark.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:0;height:0;pointer-events:none;z-index:2147483646`;
  const ring = doc.createElement("i");
  ring.style.cssText =
    "position:absolute;left:-20px;top:-20px;width:40px;height:40px;border-radius:50%;border:3px solid #f4478c;box-sizing:border-box";
  const pointer = doc.createElement("span");
  pointer.style.cssText = "position:absolute;left:0;top:0;display:block";
  pointer.innerHTML = POINTER;
  mark.append(ring, pointer);
  doc.body.append(mark);
  ring.animate?.(
    [
      { transform: "scale(0.25)", opacity: 1 },
      { transform: "scale(1.5)", opacity: 0 },
    ],
    { duration: 550, easing: "ease-out", fill: "forwards" },
  );
  pointer.animate?.(
    [
      { transform: "translate(14px, 16px)", opacity: 0, offset: 0 },
      { transform: "translate(0, 0)", opacity: 1, offset: 0.25 },
      { transform: "translate(0, 0)", opacity: 1, offset: 0.7 },
      { transform: "translate(0, 0)", opacity: 0, offset: 1 },
    ],
    { duration: 550, fill: "forwards" },
  );
  doc.defaultView?.setTimeout(() => mark.remove(), 620);
}

/** Installs once per document; returns an uninstall function. */
export function installPressFeel(doc: Document): () => void {
  const release = new Set<() => void>();

  const down = (event: PointerEvent) => {
    if (event.button !== 0 || !enabled(doc)) {
      return;
    }
    const target = hit(event, PRESSABLE);
    if (!target || target.matches(":disabled, [aria-disabled='true']") || !target.animate) {
      return;
    }
    // 宽的行缩得少一点，不然看着像整页在动。
    const scale = target.getBoundingClientRect().width > 220 ? "0.98" : "0.94";
    const pressed = target.animate([{ scale: "1" }, { scale }], {
      duration: 80,
      easing: "ease-out",
      fill: "forwards",
    });
    release.add(() => {
      pressed.cancel();
      target.animate([{ scale }, { scale: "1" }], { duration: 450, easing: SPRING });
    });
  };

  const up = () => {
    for (const let_go of release) {
      let_go();
    }
    release.clear();
  };

  const click = (event: MouseEvent) => {
    const target = enabled(doc) ? hit(event, COMMIT) : null;
    if (!target) {
      return;
    }
    let { clientX, clientY } = event;
    // 键盘触发的点击没有坐标：点在按键中间。
    if (!clientX && !clientY) {
      const box = target.getBoundingClientRect();
      clientX = box.left + box.width / 2;
      clientY = box.top + box.height / 2;
    }
    poke(doc, clientX, clientY);
  };

  doc.addEventListener("pointerdown", down, true);
  doc.addEventListener("pointerup", up, true);
  doc.addEventListener("pointercancel", up, true);
  doc.addEventListener("click", click, true);
  return () => {
    doc.removeEventListener("pointerdown", down, true);
    doc.removeEventListener("pointerup", up, true);
    doc.removeEventListener("pointercancel", up, true);
    doc.removeEventListener("click", click, true);
    release.clear();
  };
}
