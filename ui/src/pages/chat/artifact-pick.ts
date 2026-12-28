// C.le.: 在网页作品的预览里点一处，让碧琪改那里。
// 点选时预览框换成 allow-same-origin、不给 allow-scripts：页面里的代码一行都跑不了，
// 应用这边能读它的 DOM。鼠标事件由盖在框上的一层接，所以页面本身不会被点到、也不会被改动。
// 点中的那处写进输入框，由用户补一句要改成什么再发。

export interface PickedElement {
  selector: string;
  text: string;
}

export const COMPOSER = ".chat-main .agent-chat__composer-combobox > textarea";

function step(node: Element): string {
  const tag = node.tagName.toLowerCase();
  if (node.id) {
    return `${tag}#${node.id}`;
  }
  const names = [...node.classList]
    .slice(0, 2)
    .map((name) => `.${name}`)
    .join("");
  const same = node.parentElement
    ? [...node.parentElement.children].filter((other) => other.tagName === node.tagName)
    : [];
  return tag + names + (same.length > 1 ? `:nth-of-type(${same.indexOf(node) + 1})` : "");
}

export function describeElement(node: Element): PickedElement {
  const parts: string[] = [];
  const root = node.ownerDocument;
  for (
    let at: Element | null = node;
    at && at !== root.body && at !== root.documentElement && parts.length < 6;
    at = at.parentElement
  ) {
    parts.unshift(step(at));
    if (at.id) {
      break;
    }
  }
  // Never serialize arbitrary attributes, form values, hidden markup or link targets.
  const interactive = node.closest("input, textarea, select, [contenteditable]");
  const visible = node as HTMLElement;
  return {
    selector: parts.join(" > ") || node.tagName.toLowerCase(),
    text:
      interactive || !node.getClientRects().length || node.querySelector("textarea, select, [contenteditable]")
        ? ""
        : (visible.innerText ?? "").slice(0, 400),
  };
}

const oneLine = (value: string, limit: number) => {
  const flat = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
};

/** 写进输入框的那段话。页面里来的字压成单行、截短。 */
export function describePick(picked: PickedElement, title: string, file: string): string {
  const text = oneLine(picked.text, 80);
  return [
    `请改网页预览《${oneLine(title, 60)}》里我点的这一处（文件 ${oneLine(file, 300)}）：`,
    `- 位置：${oneLine(picked.selector, 300)}`,
    ...(text ? [`- 上面的字：「${text}」`] : []),
    "改成：",
  ].join("\n");
}

/** 接在输入框已有内容后面，并把光标放到最后。 */
export function prefillComposer(doc: Document, addition: string): boolean {
  const box = doc.querySelector<HTMLTextAreaElement>(COMPOSER);
  const view = doc.defaultView;
  if (!box || !view || box.disabled || box.readOnly) {
    return false;
  }
  const value = box.value.trim() ? `${box.value.replace(/\s+$/, "")}\n\n${addition}` : addition;
  const setter = Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(box, value);
  box.dispatchEvent(new view.Event("input", { bubbles: true }));
  box.focus();
  box.setSelectionRange(value.length, value.length);
  return true;
}

// 页面里自己能滚的那一块；没有就滚整页。
function scrollerAt(node: Element | null): Element | null {
  for (let at = node; at && at !== at.ownerDocument.body; at = at.parentElement) {
    const view = at.ownerDocument.defaultView;
    if (
      view &&
      at.scrollHeight > at.clientHeight &&
      /auto|scroll/.test(view.getComputedStyle(at).overflowY)
    ) {
      return at;
    }
  }
  return null;
}

/** 在这个预览框上开始点选。返回停止函数；停止后由调用方重画预览。 */
export function startPick(
  frame: HTMLIFrameElement,
  { onPick }: { onPick: (picked: PickedElement) => void },
): () => void {
  const doc = frame.ownerDocument;
  const view = doc.defaultView;
  const host = frame.parentElement;
  const layer = doc.createElement("div");
  layer.className = "pinkie-art-pick-layer";
  const mark = doc.createElement("div");
  mark.className = "pinkie-art-pick-mark";
  mark.hidden = true;
  // 提示盖在预览底部，不另占一行，预览不会跟着跳一下。
  const hint = doc.createElement("div");
  hint.className = "pinkie-art-pick-hint";
  hint.setAttribute("role", "status");
  hint.textContent = "点一下想改的地方；再按一次按钮取消";
  layer.append(mark, hint);
  let page: Document | null = null;

  const place = () => {
    layer.style.cssText = `top:${frame.offsetTop}px;left:${frame.offsetLeft}px;width:${frame.offsetWidth}px;height:${frame.offsetHeight}px`;
  };
  const targetAt = (event: MouseEvent): Element | null => {
    const rect = layer.getBoundingClientRect();
    return page?.elementFromPoint(event.clientX - rect.left, event.clientY - rect.top) ?? null;
  };
  const outline = (node: Element | null) => {
    mark.hidden = !node;
    if (node) {
      const rect = node.getBoundingClientRect();
      mark.style.cssText = `top:${rect.top}px;left:${rect.left}px;width:${rect.width}px;height:${rect.height}px`;
    }
  };
  layer.addEventListener("pointermove", (event) => outline(targetAt(event)));
  layer.addEventListener("pointerleave", () => outline(null));
  layer.addEventListener("click", (event) => {
    event.preventDefault();
    const node = targetAt(event);
    if (node) {
      onPick(describeElement(node));
    }
  });
  layer.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      (scrollerAt(targetAt(event)) ?? frame.contentWindow)?.scrollBy(event.deltaX, event.deltaY);
      outline(targetAt(event));
    },
    { passive: false },
  );

  const onLoad = () => {
    // 换沙盒之前那次加载读不到 DOM，等新的这次。
    if (!frame.contentDocument?.body) {
      return;
    }
    page = frame.contentDocument;
    frame.removeEventListener("load", onLoad);
    host?.classList.add("is-picking");
    host?.append(layer);
    place();
    view?.addEventListener("resize", place);
  };
  frame.addEventListener("load", onLoad);
  frame.setAttribute("sandbox", "allow-same-origin");
  const html = frame.srcdoc;
  frame.srcdoc = html;

  return () => {
    frame.removeEventListener("load", onLoad);
    view?.removeEventListener("resize", place);
    host?.classList.remove("is-picking");
    layer.remove();
  };
}
